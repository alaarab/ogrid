import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { captureCutSource, copyCells, resolveCutClear, resolveCutMoves, resolveCutSources, tilePastedRows, formatTsvAsHtmlTable } from '@alaarab/ogrid-core';
import type { ICutSource, IMovedCell } from '@alaarab/ogrid-core';
import { formatSelectionAsTsv, parseTsvClipboard, applyPastedValues } from '../utils';
import { normalizeSelectionRange } from '../types';
import type { ISelectionRange, IActiveCell, ICellValueChangedEvent, IColumnDef, IPasteOverflowEvent, RowId } from '../types';
import { useLatestRef } from './useLatestRef';
import type { DataValidationState } from './useDataValidation';
import { clipboardOwnerToken, copyOf, getPastedText, lastCopiedText, rememberCopy, useClipboardMarks } from './useClipboardMarks';

/** A cell by its place on screen, and the one it was copied from by its place in the sheet. */
export interface ICopiedPlace { from: { col: number; row: number }; toRow: number; toCol: number }

export interface UseClipboardParams<T> {
  loadedRowIndexes?: readonly number[];
  currentPage?: number;
  items: T[];
  visibleCols: IColumnDef<T>[];
  colOffset: number;
  selectionRange: ISelectionRange | null;
  activeCell: IActiveCell | null;
  editable?: boolean;
  // biome-ignore lint/suspicious/noConfusingVoidType: Existing void handlers remain compatible; false signals a rejected mutation.
  onCellValueChanged: ((event: ICellValueChangedEvent<T>, onAccepted?: () => void) => boolean | void) | undefined;
  beginBatch?: () => void;
  /** Run after deferred validation decisions and destination writes. */
  afterBatch?: (action: () => void) => void;
  /** Internal source erasure is part of the move, not new user input. A cell that isn't on screen has row index -1, and comes with its row in the sheet. */
  onCutClear?: (event: ICellValueChangedEvent<T>, sheetRow?: number) => void;
  /** All rows of the sheet, in which a cut finds its cells once they are not on screen. */
  getSheetItems?: (() => readonly (T | undefined)[]) | undefined;
  /** See `IOGridDataGridProps.getRowsBelow`. */
  getRowsBelow?: ((count: number) => (T | undefined)[]) | undefined;
  /** The sheet row of an item that isn't on screen, or -1. */
  rowInSheet?: (item: T) => number;
  /** Read a cut formula after its source has left the page. */
  getSheetFormula?: ((col: number, sheetRow: number) => string | undefined) | undefined;
  /** `setFormula` by sheet row, for cells that aren't on screen: their `displayRow` is -1. */
  setSheetFormula?: ((col: number, sheetRow: number, formula: string | null, displayRow: number, onAccepted?: () => void) => boolean) | undefined;
  /**
   * Cells that a cut and paste moved, for the references of formulas to follow. In the same batch as the paste.
   * `fromRow` counts on into the rows of the sheet after those on screen, and `fromCol` into `flatColumns`.
   */
  onCellsMoved?: (cells: IMovedCell[]) => void;
  /** Cells that got what others have. In the same batch as the paste. */
  onCellsCopied?: (cells: ICopiedPlace[], sheet?: string) => void;
  /** See `IOGridDataGridProps.copyOwner`. */
  copyOwner?: object | undefined;
  /** Asked for more rows and columns before cells are pasted past the end. */
  onPasteOverflow?: ((event: IPasteOverflowEvent) => void | Promise<void>) | undefined;
  /** The name of the sheet that the items are of. */
  sheetName?: string | undefined;
  /** Prospective source erasure for validation; actual clearing follows accepted writes. */
  previewCutClears?: DataValidationState<T>['previewClears'];
  endBatch?: () => void;
  /** When true, enables formula-aware copy/paste. */
  formulas?: boolean;
  /** Row identity used to keep a pending cut pointing at the same rows after a sort/page change. Falls back to row object identity. */
  getRowId?: (item: T) => RowId;
  /** Called when reading the system clipboard fails (e.g. permission denied). The paste is abandoned. */
  onClipboardError?: (error: unknown) => void;
  /** Flat (unfiltered) column list used to map visible col to flat col index. */
  flatColumns?: IColumnDef<T>[];
  /** Returns the formula string for a flat column + row, or undefined if none. */
  getFormula?: (col: number, row: number) => string | undefined;
  /** Returns true if a flat column + row has a formula. */
  hasFormula?: (col: number, row: number) => boolean;
  /** Sets or clears a formula for a flat column + row. */
  // biome-ignore lint/suspicious/noConfusingVoidType: Existing void handlers remain compatible; false signals a rejected mutation.
  setFormula?: (col: number, row: number, formula: string | null, onAccepted?: () => void) => boolean | void;
  /** Cells covered by a merged cell (not its anchor): copied as empty, skipped on paste. */
  isCoveredCell?: (row: number, col: number) => boolean;
  /** Merge coverage on another page, in display order. */
  isCoveredOffPage?: (item: T, col: number) => boolean;
  /** Computed value of a formula cell (flat column + row), for "paste values only" and the HTML copy. */
  getFormulaValue?: (col: number, row: number) => unknown;
  /** Sheet row of a displayed row, so pasted formulas shift by sheet distance. Defaults to the display row. */
  formulaRow?: (rowIndex: number) => number;
  /** The sheet that the items are of. A cut ends with the sheet. */
  sheetKey?: string;
  /** Defined names, in capitals, which formulas can have where others have a cell. */
  formulaNames?: ReadonlySet<string>;
}

/** The parts of a native or React `ClipboardEvent` the paste handler reads. */
export type ClipboardPasteEventLike = {
  clipboardData: (Pick<DataTransfer, 'getData'> & Partial<Pick<DataTransfer, 'types' | 'items' | 'files'>>) | null;
  preventDefault: () => void;
};

/** The parts of a native or React `ClipboardEvent` the copy and cut handlers use. */
export type ClipboardCopyEventLike = {
  clipboardData: Pick<DataTransfer, 'setData'> | null;
  preventDefault: () => void;
};

export interface UseClipboardResult {
  /**
   * Programmatic copy (context menu): writes the TSV with
   * `navigator.clipboard.writeText`, which needs a secure context.
   */
  handleCopy: () => void;
  /** Programmatic cut (context menu); see `handleCopy`. */
  handleCut: () => void;
  /**
   * Copy from a native `copy` event (Ctrl/Cmd+C). Puts the TSV on
   * `event.clipboardData` (works on plain http, no permission) and calls
   * `preventDefault()`. Same state changes as `handleCopy`.
   */
  handleCopyEvent: (event: ClipboardCopyEventLike) => void;
  /** Cut from a native `cut` event (Ctrl/Cmd+X); see `handleCopyEvent`. */
  handleCutEvent: (event: ClipboardCopyEventLike) => void;
  /**
   * Programmatic paste (context menu): reads the system clipboard with
   * `navigator.clipboard.readText`, which needs a secure context and, in
   * Firefox/Safari, a permission the user is often not asked for.
   */
  handlePaste: () => Promise<void>;
  /**
   * Paste from a native `paste` event (Ctrl/Cmd+V, Shift+Insert). Takes the
   * text from `event.clipboardData` without any permission prompt, calls
   * `preventDefault()` and applies the same TSV paste as `handlePaste`. The
   * keyboard shortcut must not call `handlePaste` as well, or it pastes twice.
   */
  handlePasteEvent: (event: ClipboardPasteEventLike) => void;
  /**
   * Programmatic "paste values only" (context menu): like `handlePaste`, but
   * formulas copied from this grid paste as their computed values and pasted
   * text starting with "=" is stored as text, not as a formula.
   */
  handlePasteValues: () => Promise<void>;
  /**
   * Make the next native `paste` event (within a second) paste values only.
   * Ctrl/Cmd+Shift+V calls this on keydown and leaves the paste event to follow.
   */
  armPasteValues: () => void;
  /** Current cut range for UI (marching ants). Null when no cut or after paste. */
  cutRange: ISelectionRange | null;
  /** Current copy range for UI (marching ants). Null when no copy or after paste/cut. */
  copyRange: ISelectionRange | null;
  /** Clear both copy and cut ranges (dismisses marching ants). Called on Escape. */
  clearClipboardRanges: () => void;
}

/** What a copy puts on the clipboard: TSV plus an HTML table of the values. */
interface ClipboardPayload {
  tsv: string;
  html: string;
}

/** Compact a windowed paste, keeping the absolute positions for formulas and copied values. */
function windowedPaste(block: string[][], range: ISelectionRange | null, anchorRow: number, loaded: readonly number[]) {
  const width = block.reduce((max, row) => Math.max(max, row.length), 0);
  const height = range ? range.endRow - range.startRow + 1 : block.length;
  const columns = range ? range.endCol - range.startCol + 1 : width;
  const repeat = height % block.length === 0 && columns % width === 0 && (height > block.length || columns > width);
  const count = repeat ? height : block.length;
  const indexes = loaded.filter(row => row >= anchorRow && row < anchorRow + count);
  const tiled = new Map<number, string[]>();
  const rows = indexes.map(row => {
    const offset = (row - anchorRow) % block.length;
    const cells = block[offset] ?? [];
    if (!repeat || cells.length === columns) return cells;
    let expanded = tiled.get(offset);
    if (!expanded) {
      expanded = Array.from({ length: columns }, (_, col) => cells[col % width] ?? '');
      tiled.set(offset, expanded);
    }
    return expanded;
  });
  return { rows, indexes, count };
}

/** How long after Ctrl/Cmd+Shift+V its paste event still pastes values only. */
const PASTE_VALUES_WINDOW_MS = 1000;

// navigator.clipboard is undefined outside secure contexts (plain http);
// the in-page clipboard still makes copy/paste work there.
function writeSystemClipboard(payload: ClipboardPayload | null): void {
  if (payload == null) return;
  const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
  if (!clipboard) return;
  if (typeof clipboard.write === 'function' && typeof ClipboardItem !== 'undefined') {
    const item = new ClipboardItem({
      'text/plain': new Blob([payload.tsv], { type: 'text/plain' }),
      'text/html': new Blob([payload.html], { type: 'text/html' }),
    });
    void clipboard.write([item]).catch(() => clipboard.writeText?.(payload.tsv).catch(() => {}));
    return;
  }
  void clipboard.writeText?.(payload.tsv).catch(() => {});
}

/** Put the TSV and HTML on the event's clipboardData; falls back to the async clipboard if the event has none. */
function fillClipboardEvent(event: ClipboardCopyEventLike, payload: ClipboardPayload | null): void {
  if (payload == null) return;
  if (event.clipboardData) {
    event.clipboardData.setData('text/plain', payload.tsv);
    event.clipboardData.setData('text/html', payload.html);
    event.preventDefault();
  } else {
    writeSystemClipboard(payload);
  }
}

/**
 * Manages copy, cut, and paste operations for cell ranges with TSV clipboard format.
 * @param params - Items, columns, selection, editability, and value change callback.
 * @returns Copy/cut/paste handlers, cut/copy ranges, and range clear function.
 */
export function useClipboard<T>(params: UseClipboardParams<T>): UseClipboardResult {
  const {
    colOffset,
    beginBatch,
    endBatch, afterBatch, onCutClear, onCellsMoved, previewCutClears,
  } = params;
  const thisGrid = useRef({}).current;
  const originRef = useLatestRef({ owner: params.copyOwner ? clipboardOwnerToken(params.copyOwner) : thisGrid, sheetName: params.sheetName, onCellsCopied: params.onCellsCopied });
  const onPasteOverflowRef = useLatestRef(params.onPasteOverflow);
  // Returning to a sheet also starts a new visit. An old clipboard read or
  // growth request must not resume into its new selection or undo stack.
  const visit = useMemo(() => ({ sheetKey: params.sheetKey, page: params.currentPage }), [params.sheetKey, params.currentPage]);
  const visitRef = useLatestRef(visit);
  /** A paste that waits for the rows and columns it needs to be there. */
  const [waiting, setWaiting] = useState<{ text: string; valuesOnly: boolean; cut: ICutSource | null; copy: ReturnType<typeof copyOf>; range: ISelectionRange | null; visit: typeof visit } | null>(null);
  const offScreenRef = useLatestRef({ isCoveredOffPage: params.isCoveredOffPage, getRowsBelow: params.getRowsBelow, rowInSheet: params.rowInSheet, getSheetFormula: params.getSheetFormula, setSheetFormula: params.setSheetFormula });

  // Volatile values accessed via refs  -  keeps callbacks stable
  const itemsRef = useLatestRef(params.items);
  const indexesRef = useLatestRef(params.loadedRowIndexes);
  const visibleColsRef = useLatestRef(params.visibleCols);
  const selectionRangeRef = useLatestRef(params.selectionRange);
  const activeCellRef = useLatestRef(params.activeCell);
  const editableRef = useLatestRef(params.editable);
  const onCellValueChangedRef = useLatestRef(params.onCellValueChanged);
  const formulasRef = useLatestRef(params.formulas);
  const flatColumnsRef = useLatestRef(params.flatColumns);
  const getSheetItemsRef = useLatestRef(params.getSheetItems);
  const getFormulaRef = useLatestRef(params.getFormula);
  const hasFormulaRef = useLatestRef(params.hasFormula);
  const setFormulaRef = useLatestRef(params.setFormula);
  const isCoveredCellRef = useLatestRef(params.isCoveredCell);
  const getFormulaValueRef = useLatestRef(params.getFormulaValue);
  const formulaRowRef = useLatestRef(params.formulaRow);
  const formulaNamesRef = useLatestRef(params.formulaNames);

  const getRowIdRef = useLatestRef(params.getRowId);
  const onClipboardErrorRef = useLatestRef(params.onClipboardError);

  // Copy/cut marks and the pending cut (captured by identity, so a
  // sort/filter/page/column change before paste cannot clear the wrong cells),
  // shared with the headless useCellClipboard.
  const { cutRange, copyRange, markCopied, markCut, takePendingCut, clearMarks: clearClipboardRanges } = useClipboardMarks(params.sheetKey);
  /** When Ctrl/Cmd+Shift+V armed a values-only paste (ms timestamp), or 0. */
  const pasteValuesArmedAtRef = useRef(0);
  /** Guard against async clipboard reads completing after unmount. */
  const isMountedRef = useRef(true);
  // Re-arm on every mount: StrictMode runs mount, cleanup, mount in development.
  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  const rowKeyOf = useCallback((item: T): unknown => {
    const getRowId = getRowIdRef.current;
    return getRowId ? getRowId(item) : item;
  }, [getRowIdRef]);

  /** Resolve current effective range from selection or active cell. */
  const getEffectiveRange = useCallback((): ISelectionRange | null => {
    const sel = selectionRangeRef.current;
    const ac = activeCellRef.current;
    // Normalized so paste anchors at the top-left even when the selection was
    // made upward/leftward (start below/right of end).
    if (sel) return normalizeSelectionRange(sel);
    // The checkbox column (active with no range) holds no cell data.
    return ac != null && ac.columnIndex >= colOffset
      ? { startRow: ac.rowIndex, startCol: ac.columnIndex - colOffset, endRow: ac.rowIndex, endCol: ac.columnIndex - colOffset }
      : null;
  }, [colOffset, selectionRangeRef, activeCellRef]);

  const currentRange = useLatestRef(getEffectiveRange);

  const cutFormula = useCallback((row: number, id: string, sheetRow?: number) => {
    if (!formulasRef.current) return undefined;
    const col = flatColumnsRef.current?.findIndex(column => column.columnId === id) ?? -1;
    if (col < 0) return undefined;
    return sheetRow === undefined ? getFormulaRef.current?.(col, row)
      : offScreenRef.current.getSheetFormula?.(col, sheetRow);
  }, [formulasRef, flatColumnsRef, getFormulaRef, offScreenRef]);

  /** Mark the effective range as copied and remember its cells. Returns the clipboard payload, or null with no range. */
  const copySelection = useCallback((cut = false): ClipboardPayload | null => {
    const range = getEffectiveRange();
    if (range == null) return null;
    const selection = normalizeSelectionRange(range);
    // Compact only the clipboard block. Marks, formula coordinates and cut
    // identities still refer to the absolute rows of the windowed source.
    const indexes = indexesRef.current?.filter(r => r >= selection.startRow && r <= selection.endRow);
    if (indexes?.length === 0) return null;
    const absolute = (row: number) => indexes?.[row] ?? row;
    const norm = indexes ? { ...selection, startRow: 0, endRow: indexes.length - 1 } : selection;
    const items = indexes ? indexes.map(r => itemsRef.current[r] as T) : itemsRef.current;
    const visibleCols = visibleColsRef.current;
    const flatColumns = flatColumnsRef.current;
    const formulaOptions = formulasRef.current && flatColumns
      ? {
          colOffset,
          flatColumns,
          getFormula: (col: number, row: number) => getFormulaRef.current?.(col, absolute(row)),
          hasFormula: (col: number, row: number) => hasFormulaRef.current?.(col, absolute(row)) ?? false,
          getFormulaValue: (col: number, row: number) => getFormulaValueRef.current?.(col, absolute(row)),
        }
      : undefined;
    const tsv = formatSelectionAsTsv(items, visibleCols, norm, formulaOptions, isCoveredCellRef.current);
    // Formulas copy as text/plain; their computed values feed paste values
    // only and the HTML table (other apps cannot evaluate grid formulas).
    const valuesText = formulaOptions
      ? formatSelectionAsTsv(items, visibleCols, norm, { ...formulaOptions, valuesOnly: true }, isCoveredCellRef.current)
      : tsv;
    const toSheetRow = formulaRowRef.current;
    const sheetRows: number[] = [];
    for (let r = norm.startRow; r <= norm.endRow; r++) sheetRows.push(toSheetRow ? toSheetRow(absolute(r)) : absolute(r));
    const flatColOf = (columnId: string | undefined) => (flatColumns ?? visibleCols).findIndex((column) => column.columnId === columnId);
    const flatCols = visibleCols.slice(norm.startCol, norm.endCol + 1).map((column) => flatColOf(column.columnId));
    const cells = copyCells(items, visibleCols, norm, formulaOptions && ((row, column) => {
      const col = flatColOf(column.columnId);
      return formulaOptions.hasFormula?.(col, row) ? formulaOptions.getFormulaValue?.(col, row) ?? null : undefined;
    }), isCoveredCellRef.current);
    rememberCopy({ text: tsv, valuesText, cells, source: { sheetRows, flatCols }, owner: originRef.current.owner, sheetName: originRef.current.sheetName });
    if (cut) markCut(selection, captureCutSource(norm, items, visibleCols, rowKeyOf, tsv, (row, id) => cutFormula(absolute(row), id)));
    else markCopied(selection);
    return { tsv, html: formatTsvAsHtmlTable(valuesText) };
  }, [getEffectiveRange, itemsRef, indexesRef, markCut, rowKeyOf, cutFormula, visibleColsRef, formulasRef, flatColumnsRef, getFormulaRef, hasFormulaRef, getFormulaValueRef, formulaRowRef, colOffset, markCopied, isCoveredCellRef, originRef]);

  /** Copy, and register the range as a pending cut. Null when cut is not allowed. */
  const cutSelection = useCallback((): ClipboardPayload | null => {
    if (editableRef.current === false || !onCellValueChangedRef.current) return null;
    return copySelection(true);
  }, [copySelection, editableRef, onCellValueChangedRef]);

  const handleCopy = useCallback(() => {
    writeSystemClipboard(copySelection());
  }, [copySelection]);

  const handleCut = useCallback(() => {
    writeSystemClipboard(cutSelection());
  }, [cutSelection]);

  const handleCopyEvent = useCallback((event: ClipboardCopyEventLike) => {
    fillClipboardEvent(event, copySelection());
  }, [copySelection]);

  const handleCutEvent = useCallback((event: ClipboardCopyEventLike) => {
    fillClipboardEvent(event, cutSelection());
  }, [cutSelection]);

  /** The cells on screen, and after them the rest of the sheet when part of the cut isn't there: another page, a filter, a hidden column. */
  const withCutCells = useCallback((cut: ICutSource, items: T[], visibleCols: IColumnDef<T>[]) => {
    const sheetItems = getSheetItemsRef.current?.();
    const flatColumns = flatColumnsRef.current;
    if (!sheetItems || !flatColumns) return { items, visibleCols };
    const shown = new Set(items.map((item) => item === undefined ? undefined : rowKeyOf(item)));
    const shownColumns = new Set(visibleCols.map(({ columnId }) => columnId));
    return {
      items: cut.rowKeys.every((key) => shown.has(key)) ? items : [...items, ...sheetItems] as T[],
      visibleCols: cut.columnIds.every((id) => shownColumns.has(id)) ? visibleCols : [...visibleCols, ...flatColumns],
    };
  }, [getSheetItemsRef, flatColumnsRef, rowKeyOf]);

  /**
   * Apply clipboard text at the selection anchor: values, formulas, pending
   * cut, undo batch. A block repeats over a selection that is an exact
   * multiple of it (Excel). Formulas copied from this grid shift their
   * relative references to the paste position; with `valuesOnly` they paste
   * as their computed values and nothing becomes a formula. What doesn't fit
   * on the page goes on the next ones.
   */
  const pasteText = useCallback((text: string, valuesOnly = false, resumed?: { cut: ICutSource | null; range: ISelectionRange | null }) => {
    const onCellValueChanged = onCellValueChangedRef.current;
    if (editableRef.current === false || onCellValueChanged == null) return;
    if (!text) return;
    const norm = resumed ? resumed.range : currentRange.current();
    // An active cell with no range is the checkbox column: nothing to paste into.
    if (!resumed && norm == null && activeCellRef.current != null) return;
    const anchorRow = norm ? norm.startRow : 0;
    const anchorCol = norm ? norm.startCol : 0;
    const pageItems = itemsRef.current;
    const pageRows = pageItems.length;
    const visibleCols = visibleColsRef.current;
    // Copied in a grid on this page: its cells, and not just the text of them.
    const copy = copyOf(text);
    // Taken up front: a cut moves its block once, never repeated over the selection.
    const cut = resumed ? resumed.cut : takePendingCut();
    const block = parseTsvClipboard(valuesOnly && copy ? copy.valuesText : text);
    const loaded = indexesRef.current;
    const sparse = loaded && windowedPaste(block, cut ? null : norm, anchorRow, loaded);
    const parsedRows = sparse?.rows ?? (norm && !cut ? tilePastedRows(block, norm) : block);
    const rowCount = sparse?.count ?? parsedRows.length;
    const below = anchorRow + rowCount > pageRows ? offScreenRef.current.getRowsBelow?.(anchorRow + rowCount - pageRows) ?? [] : [];
    const items = below.length ? [...pageItems, ...below] as T[] : pageItems;
    const isOnPage = (row: number) => row < pageRows;
    /** The sheet row of one of `items`, or of the rows of the sheet that a cut puts after them. */
    const sheetRowOf = (row: number) => {
      if (isOnPage(row)) return formulaRowRef.current?.(row) ?? row;
      const item = items[row];
      return item !== undefined ? offScreenRef.current.rowInSheet?.(item) ?? -1 : row - items.length;
    };
    /** Rows that aren't on the page count on after it into those of the sheet. */
    const placeOf = (row: number) => isOnPage(row) ? row : sheetRowOf(row) < 0 ? -1 : pageRows + sheetRowOf(row);
    const toReport = (event: ICellValueChangedEvent<T>) => isOnPage(event.rowIndex) ? event : { ...event, rowIndex: -1 };
    const missing = {
      rows: Math.max(0, anchorRow + rowCount - items.length),
      columns: Math.max(0, anchorCol + parsedRows.reduce((most, cells) => Math.max(most, cells.length), 0) - visibleCols.length),
    };
    if (!resumed && onPasteOverflowRef.current && (missing.rows || missing.columns)) {
      const origin = visitRef.current;
      const resume = () => {
        if (isMountedRef.current && origin === visitRef.current) setWaiting({ text, valuesOnly, cut, copy, range: norm, visit: origin });
      };
      const isAdding = onPasteOverflowRef.current(missing);
      if (isAdding) isAdding.then(resume, resume);
      else resume();
      return;
    }
    // Cells that received a pasted formula (they produce no value event).
    const pastedFormulaKeys: string[] = [];
    const plannedFormulaKeys: { row: number; columnId: string }[] = [];
    const flatColumns = flatColumnsRef.current;
    const setFormula = setFormulaRef.current;
    let sheet = cut ? withCutCells(cut, items, visibleCols) : { items, visibleCols };
    const covered = (row: number, col: number) => {
      if (isOnPage(row)) return isCoveredCellRef.current?.(row, col) ?? false;
      const item = sheet.items[row];
      return item !== undefined && !!offScreenRef.current.isCoveredOffPage?.(item, col);
    };
    const getFormula = (row: number, id: string) => {
      if (isOnPage(row)) return cutFormula(row, id);
      const col = flatColumnsRef.current?.findIndex(column => column.columnId === id) ?? -1;
      return col >= 0 ? offScreenRef.current.getSheetFormula?.(col, sheetRowOf(row)) : undefined;
    };
    const resolveSources = (source: ICutSource) => resolveCutSources({
      cut: source, text, anchorRow, anchorCol, ...sheet, rowKeyOf, getFormula, isCoveredCell: covered,
    });
    let sources = cut ? resolveSources(cut) : undefined;
    const moving = sources && formulasRef.current ? new Set(sources.map(cell => `${cell.toRow}|${cell.toCol}`)) : undefined;
    const formulaOptions = formulasRef.current && flatColumns && !valuesOnly
      ? {
          colOffset,
          flatColumns,
          setFormula: setFormula && ((col: number, row: number, formula: string | null) => {
            if (formula) plannedFormulaKeys.push({ row, columnId: flatColumns[col]?.columnId ?? '' });
            const accepted = () => { pastedFormulaKeys.push(`${row}|${flatColumns[col]?.columnId}`); };
            const write = (onAccepted?: () => void) => isOnPage(row) ? setFormula(col, row, formula, onAccepted)
              : offScreenRef.current.setSheetFormula?.(col, sheetRowOf(row), formula, -1, onAccepted) ?? false;
            if (afterBatch) write(accepted);
            else if (write() !== false) accepted();
          }),
          source: copy?.source,
          isMove: moving && ((row: number, col: number) => moving.has(`${row}|${col}`)),
          formulaRow: sheetRowOf,
          names: formulaNamesRef.current,
        }
      : undefined;
    const absolute = (r: number) => sparse?.indexes[r] ?? anchorRow + r;
    const source = copy?.source;
    const cells = copy?.cells;
    beginBatch?.();
    try {
      const pasteEvents = sparse ? applyPastedValues(
        parsedRows, 0, anchorCol, sparse.indexes.map(row => items[row] as T), visibleCols,
        formulaOptions && {
          ...formulaOptions,
          source: source && { ...source, sheetRows: sparse.indexes.map(row => source.sheetRows[(row - anchorRow) % source.sheetRows.length] ?? -1) },
          formulaRow: row => sheetRowOf(absolute(row)),
          isMove: (row, col) => formulaOptions.isMove?.(absolute(row), col) ?? false,
          setFormula: formulaOptions.setFormula && ((col, row, formula) => formulaOptions.setFormula?.(col, absolute(row), formula)),
        },
        (row, col) => covered(absolute(row), col),
        cells && sparse.indexes.map(row => cells[(row - anchorRow) % cells.length] ?? []),
      ).map(event => ({ ...event, rowIndex: absolute(event.rowIndex) }))
        : applyPastedValues(parsedRows, anchorRow, anchorCol, items, visibleCols, formulaOptions, covered, cells);
      const acceptedPasteEvents: ICellValueChangedEvent<T>[] = [];
      for (const evt of pasteEvents) {
        if (valuesOnly && typeof evt.newValue === 'string' && evt.newValue.startsWith('=')) evt.literalText = true;
        if (afterBatch) onCellValueChanged(toReport(evt), () => { acceptedPasteEvents.push(evt); });
        else if (onCellValueChanged(toReport(evt)) !== false) acceptedPasteEvents.push(evt);
      }
      if (cut) previewCutClears?.((accepted, deferred) => {
        if (deferred) {
          // Validation previews the clears again on approval, before overlapping
          // writes can replace a source formula. Use that snapshot for the move.
          const page = itemsRef.current;
          const cols = visibleColsRef.current;
          const next = below.length ? offScreenRef.current.getRowsBelow?.(below.length) ?? [] : [];
          const rows = next.length ? [...page, ...next] as T[] : page;
          sheet = withCutCells(cut, rows, cols);
          const sameDestination = (row: number, col: number) => {
            const before = items[row], now = rows[row];
            return before !== undefined && now !== undefined && rowKeyOf(before) === rowKeyOf(now)
              && visibleCols[col]?.columnId === cols[col]?.columnId;
          };
          sources = editableRef.current === false || copyOf(text) !== copy || page.length !== pageRows || rows.length !== items.length
            ? [] : resolveSources(cut).filter(cell => sameDestination(cell.toRow, cell.toCol));
        }
        return resolveCutClear({ cut, text,
          pasteEvents: pasteEvents.filter(event => accepted(sheetRowOf(event.rowIndex), event.columnId)),
          pastedFormulaCells: plannedFormulaKeys.filter(cell => accepted(sheetRowOf(cell.row), cell.columnId)).map(cell => `${cell.row}|${cell.columnId}`),
          anchorRow, anchorCol, ...sheet, rowKeyOf, sources,
        }).map(toReport);
      });
      const clearSource = () => { if (cut) {
        const moved = { cut, text, pasteEvents: acceptedPasteEvents, pastedFormulaCells: pastedFormulaKeys, anchorRow, anchorCol, ...sheet, rowKeyOf, sources };
        const clears: ICellValueChangedEvent<T>[] = [];
        const moves = resolveCutMoves({ ...moved, onClear: event => clears.push(event) });
        for (const evt of clears) {
          if (onCutClear) onCutClear(toReport(evt), isOnPage(evt.rowIndex) ? undefined : sheetRowOf(evt.rowIndex));
          else onCellValueChanged(toReport(evt));
        }
        if (moves.length) onCellsMoved?.(moves.map((cell) => ({ ...cell, fromRow: placeOf(cell.fromRow), toRow: placeOf(cell.toRow) })));
      } };
      const { owner, sheetName, onCellsCopied } = originRef.current;
      const reportCopies = () => { if (!cut && !valuesOnly && copy?.owner === owner && source && onCellsCopied) {
        const accepted = new Set([...acceptedPasteEvents.map((event) => `${event.rowIndex}|${event.columnId}`), ...pastedFormulaKeys]);
        const places = parsedRows.flatMap((cells, r) => cells.flatMap((_, c): ICopiedPlace[] => {
          const [toRow, toCol] = [absolute(r), anchorCol + c];
          const from = { row: source.sheetRows[(toRow - anchorRow) % source.sheetRows.length] ?? -1, col: source.flatCols[c % source.flatCols.length] ?? -1 };
          return Math.min(from.row, from.col) >= 0 && accepted.has(`${toRow}|${visibleCols[toCol]?.columnId}`) ? [{ from, toRow: placeOf(toRow), toCol }] : [];
        }));
        if (places.length) onCellsCopied(places, copy?.sheetName === sheetName ? undefined : copy?.sheetName);
      } };
      const finish = () => { clearSource(); reportCopies(); };
      if (afterBatch) afterBatch(finish);
      else finish();
    } finally {
      endBatch?.();
    }
  }, [currentRange, activeCellRef, editableRef, itemsRef, indexesRef, visibleColsRef, onCellValueChangedRef, beginBatch, endBatch, formulasRef, flatColumnsRef, setFormulaRef, formulaRowRef, formulaNamesRef, colOffset, rowKeyOf, takePendingCut, isCoveredCellRef, afterBatch, onCutClear, onCellsMoved, previewCutClears, originRef, onPasteOverflowRef, offScreenRef, withCutCells, cutFormula, visitRef]);

  useEffect(() => {
    if (!waiting) return;
    setWaiting(null);
    if (waiting.visit === visit && (!waiting.cut || waiting.copy === copyOf(waiting.text))) {
      pasteText(waiting.text, waiting.valuesOnly, waiting);
    }
  }, [waiting, pasteText, visit]);

  /** Read the clipboard for a programmatic paste (context menu), or null when the read failed. */
  const readClipboardText = useCallback(async (): Promise<string | null> => {
    if (navigator.clipboard?.readText) {
      try {
        return await navigator.clipboard.readText();
      } catch (err) {
        // A rejected read (permission denied, unfocused document) must not paste
        // a possibly stale in-grid copy over what the user meant to paste.
        onClipboardErrorRef.current?.(err);
        return null;
      }
    }
    // No system clipboard (plain http): the in-page copy is the only source.
    return lastCopiedText();
  }, [onClipboardErrorRef]);

  const armPasteValues = useCallback(() => {
    pasteValuesArmedAtRef.current = Date.now();
  }, []);

  const readId = useRef(0);
  const readAndPaste = useCallback(async (valuesOnly: boolean) => {
    if (editableRef.current === false || !onCellValueChangedRef.current) return;
    const request = ++readId.current;
    const origin = visitRef.current;
    const range = currentRange.current();
    if (!range && activeCellRef.current) return;
    const { startRow = 0, startCol = 0, endRow = 0, endCol = 0 } = range ?? {};
    // Keep absolute positions for sparse selections without walking their holes.
    const selectedRows = () => indexesRef.current?.filter(row => row >= startRow && row <= endRow);
    const loaded = selectedRows();
    const rows = loaded ?? Array.from({ length: endRow - startRow + 1 }, (_, i) => startRow + i);
    const keyAt = (row: number) => {
      const item = itemsRef.current[row];
      return item === undefined ? undefined : rowKeyOf(item);
    };
    const keys = rows.map(keyAt);
    const columns = visibleColsRef.current.slice(startCol, endCol + 1).map(column => column.columnId);
    const text = await readClipboardText();
    if (text == null || !isMountedRef.current || request !== readId.current || origin !== visitRef.current) return;
    const now = currentRange.current();
    if (range?.startRow !== now?.startRow || range?.startCol !== now?.startCol ||
        range?.endRow !== now?.endRow || range?.endCol !== now?.endCol) return;
    const current = selectedRows();
    if (current?.length !== loaded?.length ||
        rows.some((row, i) => (current && current[i] !== row) || keyAt(row) !== keys[i]) ||
        columns.some((id, i) => visibleColsRef.current[startCol + i]?.columnId !== id)) return;
    pasteText(text, valuesOnly);
  }, [editableRef, onCellValueChangedRef, visitRef, currentRange, activeCellRef, indexesRef, itemsRef, rowKeyOf, visibleColsRef, readClipboardText, pasteText]);
  const handlePaste = useCallback(() => readAndPaste(false), [readAndPaste]);
  const handlePasteValues = useCallback(() => readAndPaste(true), [readAndPaste]);

  const handlePasteEvent = useCallback((event: ClipboardPasteEventLike) => {
    readId.current++;
    const armedAt = pasteValuesArmedAtRef.current;
    pasteValuesArmedAtRef.current = 0;
    if (editableRef.current === false) return;
    if (onCellValueChangedRef.current == null) return;
    const data = event.clipboardData;
    // The browser hands over the clipboard text with the event, so this works
    // on plain http and in browsers that deny navigator.clipboard.readText.
    let text = getPastedText(data);
    // A file, image or non-table HTML is a different clipboard, not a
    // request to replay the previous grid copy. Keep plain-http fallback
    // for events that expose no payload at all.
    if (!text && (data?.types?.length || data?.items?.length || data?.files?.length || data?.getData('text/html'))) {
      clearClipboardRanges();
      return;
    }
    if (!text) text = lastCopiedText();
    event.preventDefault();
    pasteText(text, armedAt > 0 && Date.now() - armedAt < PASTE_VALUES_WINDOW_MS);
  }, [editableRef, onCellValueChangedRef, pasteText, clearClipboardRanges]);

  return {
    handleCopy,
    handleCut,
    handleCopyEvent,
    handleCutEvent,
    handlePaste,
    handlePasteEvent,
    handlePasteValues,
    armPasteValues,
    cutRange,
    copyRange,
    clearClipboardRanges,
  };
}
