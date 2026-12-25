/**
 * useFindReplace — headless Excel-style Find & Replace.
 *
 * Holds the panel state (open, mode, query, replacement, options), computes
 * the matching cells with `findMatches` from core, walks them with wrapping
 * next/previous, and turns Replace / Replace all into value changes that went
 * through each column's `valueParser`. It renders nothing and moves nothing:
 * `onNavigate` is where you make the match the active cell and scroll to it,
 * and `onCellEdit` is where you apply the changes (one call per replace, so a
 * replace all is a single undo step if you batch it).
 *
 * Example:
 *
 *   const find = useFindReplace({
 *     rows, columns, getRowId: (r) => r.id,
 *     activeCell: range.activeCell,
 *     onNavigate: (m) => range.setCurrentCell({ row: m.rowIndex, col: m.columnIndex }),
 *     onCellEdit: (events) => setRows((prev) => applyEvents(prev, events)),
 *   });
 *
 *   // Ctrl+F on your grid container: find.open('find'); Ctrl+H: find.open('replace')
 *   // <input value={find.query} onChange={(e) => find.setQuery(e.target.value)} />
 *   // <span aria-live="polite">{find.statusText}</span>
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_FIND_OPTIONS,
  findMatches,
  findNextMatchIndex,
  formatFindStatus,
  planReplace,
} from '@alaarab/ogrid-core';
import type {
  IFindOptions,
  IFindMatch,
  IFindSearch,
  IFindSource,
  IFindFormulaEdit,
  ICellValueChangedEvent,
  ISelectionRange,
  RowId,
} from '@alaarab/ogrid-core';
import type { IColumnDef } from '../types';
import { useLatestRef } from './useLatestRef';

export type FindReplaceMode = 'find' | 'replace';

export interface UseFindReplaceParams<T> {
  /** Every searchable row in display order (all pages, not just the visible one). Holes are skipped. */
  rows: readonly (T | undefined)[];
  /** Visible columns in display order. */
  columns: readonly IColumnDef<T>[];
  getRowId: (item: T) => RowId;
  /**
   * Applies a replace. Called once per Replace / Replace all with every
   * accepted value change (already parsed by the column's `valueParser`), plus
   * formula writes when `getFormula` is set. Return a committed count (or a
   * promise of it) when writes can be rejected; void accepts the whole plan.
   * Omit to make the hook find-only.
   */
  // biome-ignore lint/suspicious/noConfusingVoidType: void handlers accept the complete plan; counts can settle after validation
  onCellEdit?: (events: ICellValueChangedEvent<T>[], formulaEdits: IFindFormulaEdit<T>[]) => number | Promise<number> | void;
  /** Called when a match becomes the current one: make it the active cell and scroll it into view. */
  onNavigate?: (match: IFindMatch) => void;
  /** Where the search starts (row/column indexes into `rows`/`columns`), usually the active cell. */
  activeCell?: { rowIndex: number; columnIndex: number } | null;
  /**
   * The current selection (indexes into `rows`/`columns`). It is captured when
   * the panel opens and searched when `options.scope` is `'selection'`. A
   * single-cell selection searches the whole grid, as in Excel.
   */
  selection?: ISelectionRange | null;
  /** Set to false to disable replacing (read-only grid). Default true. */
  editable?: boolean;
  /** Cell formula accessor (see `IFindSource.getFormula`). Enables formula search and formula writes. */
  getFormula?: IFindSource<T>['getFormula'];
  /** Computed value of a formula cell, searched with `lookIn: 'values'`. */
  getFormulaValue?: IFindSource<T>['getFormulaValue'];
  /** True for cells hidden under a merged cell. */
  isCoveredCell?: IFindSource<T>['isCoveredCell'];
  /** Initial options. */
  defaultOptions?: IFindOptions;
}

/** Outcome of a Replace / Replace all. */
export interface FindReplaceResult {
  replaced: number;
  skipped: number;
  skippedReadOnly: number;
  skippedInvalid: number;
  skippedFormula: number;
}

export interface UseFindReplaceResult {
  isOpen: boolean;
  mode: FindReplaceMode;
  /** Open the panel (Ctrl+F: 'find', Ctrl+H: 'replace'). Captures the current selection. */
  open: (mode?: FindReplaceMode) => void;
  close: () => void;
  setMode: (mode: FindReplaceMode) => void;
  query: string;
  setQuery: (query: string) => void;
  replacement: string;
  setReplacement: (replacement: string) => void;
  options: Required<IFindOptions>;
  setOptions: (options: Partial<IFindOptions>) => void;
  /** Matching cells in visit order. */
  matches: IFindMatch[];
  /** Index of the current match in `matches`, or -1. */
  activeIndex: number;
  activeMatch: IFindMatch | null;
  /** Go to the next match (wraps). */
  next: () => void;
  /** Go to the previous match (wraps). */
  prev: () => void;
  /** False when the grid is read-only or there is no `onCellEdit`. */
  canReplace: boolean;
  /** Replace the current match and go to the next one. With no current match, goes to the next match. */
  replace: () => FindReplaceResult;
  /** Replace every match in one `onCellEdit` call. */
  replaceAll: () => FindReplaceResult;
  /** Result of the last replace, cleared when the search changes. */
  lastResult: FindReplaceResult | null;
  /** "3 of 12", "No results", or the last replace's outcome. */
  statusText: string;
  /** True when the cell is a match (for highlighting). */
  isMatch: (rowId: RowId, columnId: string) => boolean;
}

const EMPTY_RESULT: FindReplaceResult = { replaced: 0, skipped: 0, skippedReadOnly: 0, skippedInvalid: 0, skippedFormula: 0 };

/** From this many cells on, a search waits for a pause in typing. */
const LARGE_GRID = 50_000;
const SEARCH_PAUSE_MS = 150;
const NO_MATCHES: IFindMatch[] = [];

/** What to search. */
interface Search<T> {
  source: IFindSource<T>;
  query: string;
  options: Required<IFindOptions>;
  scopeRange: ISelectionRange | null;
}

type Cell = Pick<IFindMatch, 'rowId' | 'columnId'>;

function indexOfCell(matches: readonly IFindMatch[], cell: Cell | null): number {
  return cell ? matches.findIndex((match) => match.rowId === cell.rowId && match.columnId === cell.columnId) : -1;
}

function isMultiCell(range: ISelectionRange | null | undefined): range is ISelectionRange {
  return range != null && (range.startRow !== range.endRow || range.startCol !== range.endCol);
}

/** Text of a replace outcome, e.g. "Replaced 5 cells, 2 skipped". */
export function formatReplaceStatus(result: FindReplaceResult): string {
  const cells = result.replaced === 1 ? '1 cell' : `${result.replaced} cells`;
  return result.skipped > 0 ? `Replaced ${cells}, ${result.skipped} skipped` : `Replaced ${cells}`;
}

/** Headless Excel-style Find & Replace over grid rows. */
export function useFindReplace<T>(params: UseFindReplaceParams<T>): UseFindReplaceResult {
  const {
    rows, columns, getRowId, onCellEdit, editable = true,
    getFormula, getFormulaValue, isCoveredCell, defaultOptions,
  } = params;
  const onNavigateRef = useLatestRef(params.onNavigate);
  const onCellEditRef = useLatestRef(onCellEdit);
  const activeCellRef = useLatestRef(params.activeCell);
  const selectionRef = useLatestRef(params.selection);

  const [isOpen, setIsOpen] = useState(false);
  const [mode, setModeState] = useState<FindReplaceMode>('find');
  const [query, setQueryState] = useState('');
  const [replacement, setReplacement] = useState('');
  const [options, setOptionsState] = useState<Required<IFindOptions>>(() => ({ ...DEFAULT_FIND_OPTIONS, ...defaultOptions }));
  const [scopeRange, setScopeRange] = useState<ISelectionRange | null>(null);
  const [currentCell, setCurrentCell] = useState<Cell | null>(null);
  const [lastResult, setLastResult] = useState<FindReplaceResult | null>(null);
  const [replacing, setReplacing] = useState(false);
  /** Last visited cell; next/prev continue from here when the current match is gone. */
  const anchorRef = useRef<{ rowIndex: number; columnIndex: number } | null>(null);
  /** Set by a search change; the next render's matches jump to the first match at/after the active cell. */
  const pendingJumpRef = useRef(false);

  const canReplace = editable && onCellEdit != null;

  const source = useMemo<IFindSource<T>>(
    () => ({ items: rows, columns, getRowId, getFormula, getFormulaValue, isCoveredCell }),
    [rows, columns, getRowId, getFormula, getFormulaValue, isCoveredCell]
  );

  const wanted = useMemo<Search<T>>(() => ({ source, query, options, scopeRange }), [source, query, options, scopeRange]);
  const wantedRef = useLatestRef(wanted);
  const [searched, setSearched] = useState(wanted);
  const waits = isOpen && query !== '' && rows.length * columns.length > LARGE_GRID;
  const search = waits ? searched : wanted;
  const isPending = search !== wanted;
  const isNewSearch = search.query !== query || search.options !== options || search.scopeRange !== scopeRange;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another letter puts the search off; a change of data doesn't, or live data would put it off forever
  useEffect(() => {
    if (!isPending) return;
    const id = setTimeout(() => setSearched(wantedRef.current), SEARCH_PAUSE_MS);
    return () => clearTimeout(id);
  }, [isPending, query, options, scopeRange, wantedRef]);

  // The last few searches: the next one starts from their matches.
  const pastRef = useRef<(IFindSearch<T> & Pick<Search<T>, 'options' | 'scopeRange'>)[]>([]);
  const run = useCallback(({ source, query, options, scopeRange }: Search<T>): IFindMatch[] => {
    // A single-cell (or no) selection searches the whole grid, as in Excel.
    const range = options.scope === 'selection' && isMultiCell(scopeRange) ? scopeRange : null;
    const past = pastRef.current.filter((one) => one.options === options && one.scopeRange === scopeRange);
    const previous = past.find((one) => one.query === query) ?? past[0];
    const matches = findMatches(source, query, range ? options : { ...options, scope: 'grid' }, range, previous);
    pastRef.current = [{ source, query, options, scopeRange, matches }, ...past.filter((one) => one !== previous || one.query !== query)].slice(0, 3);
    return matches;
  }, []);

  const effectiveMatches = useMemo(() => {
    if (isOpen) return run(search);
    pastRef.current = [];
    return NO_MATCHES;
  }, [isOpen, search, run]);

  /** The matches of what is in the box now, without the pause. */
  const matchesNow = useCallback((): IFindMatch[] => {
    if (!isPending) return effectiveMatches;
    setSearched(wanted);
    return run(wanted);
  }, [isPending, effectiveMatches, wanted, run]);

  const activeIndex = useMemo(() => indexOfCell(effectiveMatches, currentCell), [effectiveMatches, currentCell]);
  const activeMatch = activeIndex >= 0 ? (effectiveMatches[activeIndex] ?? null) : null;

  const goTo = useCallback((match: IFindMatch | undefined) => {
    if (!match) {
      setCurrentCell(null);
      return;
    }
    anchorRef.current = { rowIndex: match.rowIndex, columnIndex: match.columnIndex };
    setCurrentCell({ rowId: match.rowId, columnId: match.columnId });
    onNavigateRef.current?.(match);
  }, [onNavigateRef]);

  // After a search change, jump to the first match at or after the active cell.
  useEffect(() => {
    if (!pendingJumpRef.current || isNewSearch) return;
    pendingJumpRef.current = false;
    const i = findNextMatchIndex(effectiveMatches, activeCellRef.current, 1, options.searchOrder, true);
    goTo(i >= 0 ? effectiveMatches[i] : undefined);
  }, [effectiveMatches, isNewSearch, options.searchOrder, activeCellRef, goTo]);

  const searchChanged = useCallback(() => {
    pendingJumpRef.current = true;
    setLastResult(null);
  }, []);

  const setQuery = useCallback((q: string) => {
    setQueryState(q);
    // Or the next search would show the matches of the last one until it starts.
    if (q === '') setSearched({ ...wantedRef.current, query: '' });
    searchChanged();
  }, [searchChanged, wantedRef]);

  const setOptions = useCallback((partial: Partial<IFindOptions>) => {
    setOptionsState((prev) => ({ ...prev, ...partial }));
    searchChanged();
  }, [searchChanged]);

  const open = useCallback((nextMode: FindReplaceMode = 'find') => {
    setModeState(nextMode === 'replace' && canReplace ? 'replace' : 'find');
    setScopeRange(selectionRef.current ?? null);
    setSearched(wantedRef.current);
    setIsOpen(true);
    setLastResult(null);
  }, [canReplace, selectionRef, wantedRef]);

  const close = useCallback(() => {
    setIsOpen(false);
    setCurrentCell(null);
    setLastResult(null);
  }, []);

  const setMode = useCallback((m: FindReplaceMode) => {
    setModeState(m === 'replace' && canReplace ? 'replace' : 'find');
  }, [canReplace]);

  const step = useCallback((direction: 1 | -1) => {
    const matches = matchesNow();
    const n = matches.length;
    if (n === 0) return;
    setLastResult(null);
    // Enter before the search started: go to its first match, as a pause would.
    if (isNewSearch) pendingJumpRef.current = false;
    const from = isNewSearch ? null : anchorRef.current;
    const at = isNewSearch ? -1 : indexOfCell(matches, currentCell);
    const i = at >= 0
      ? (at + direction + n) % n
      : findNextMatchIndex(matches, from ?? activeCellRef.current, direction, options.searchOrder, from == null);
    goTo(matches[i]);
  }, [matchesNow, isNewSearch, currentCell, options.searchOrder, activeCellRef, goTo]);

  const next = useCallback(() => step(1), [step]);
  const prev = useCallback(() => step(-1), [step]);

  const apply = useCallback((targets: IFindMatch[]): FindReplaceResult => {
    const edit = onCellEditRef.current;
    if (!canReplace || !edit || targets.length === 0) return EMPTY_RESULT;
    const plan = planReplace({ source, matches: targets, query, replacement, options, allowFormulas: getFormula != null });
    const { replaced, skipped, skippedReadOnly, skippedInvalid, skippedFormula } = plan;
    const outcome = (committed: number): FindReplaceResult => ({ replaced: committed, skipped: skipped + replaced - committed, skippedReadOnly, skippedInvalid: skippedInvalid + replaced - committed, skippedFormula });
    const committed = plan.replaced > 0 ? edit(plan.events, plan.formulaEdits) : 0;
    if (committed instanceof Promise) {
      setReplacing(true); setLastResult(null);
      void committed.then(count => { setReplacing(false); setLastResult(outcome(count)); });
      return EMPTY_RESULT;
    }
    const result = outcome(committed ?? replaced);
    setLastResult(result);
    return result;
  }, [canReplace, onCellEditRef, source, query, replacement, options, getFormula]);

  const replace = useCallback((): FindReplaceResult => {
    const matches = isNewSearch ? NO_MATCHES : matchesNow();
    const at = indexOfCell(matches, currentCell);
    const match = matches[at];
    if (!match) {
      step(1);
      return EMPTY_RESULT;
    }
    const result = apply([match]);
    // Move on to the next match; the replaced cell may still match (e.g. "a" -> "aa").
    if (matches.length > 1) goTo(matches[(at + 1) % matches.length]);
    return result;
  }, [currentCell, isNewSearch, matchesNow, apply, goTo, step]);

  const replaceAll = useCallback((): FindReplaceResult => {
    setCurrentCell(null);
    return apply(matchesNow());
  }, [apply, matchesNow]);

  const isMatch = useMemo(() => {
    let columnsOf: Map<RowId, Set<string>> | undefined;
    return (rowId: RowId, columnId: string) => {
      if (!columnsOf) {
        columnsOf = new Map();
        for (const match of effectiveMatches) {
          const columns = columnsOf.get(match.rowId);
          if (columns) columns.add(match.columnId);
          else columnsOf.set(match.rowId, new Set([match.columnId]));
        }
      }
      return columnsOf.get(rowId)?.has(columnId) ?? false;
    };
  }, [effectiveMatches]);

  const statusText = replacing ? 'Waiting for validation…' : lastResult
    ? formatReplaceStatus(lastResult)
    : query === '' ? '' : formatFindStatus(activeIndex, effectiveMatches.length);

  return {
    isOpen, mode, open, close, setMode,
    query, setQuery, replacement, setReplacement,
    options, setOptions,
    matches: effectiveMatches, activeIndex, activeMatch,
    next, prev,
    canReplace, replace, replaceAll, lastResult,
    statusText, isMatch,
  };
}
