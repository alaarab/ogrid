import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { captureCutSource, copyCells, resolveCutClear, resolveCutMoves, resolveCutSources, tilePastedRows, formatTsvAsHtmlTable } from '@alaarab/ogrid-core';
import type { ICutSource, IMovedCell } from '@alaarab/ogrid-core';
import { formatSelectionAsTsv, parseTsvClipboard, applyPastedValues } from '../utils';
import { normalizeSelectionRange } from '../types';
import type { ISelectionRange, IActiveCell, ICellValueChangedEvent, IColumnDef, IPasteOverflowEvent, RowId } from '../types';
import { useLatestRef } from './useLatestRef';
import type { DataValidationState } from './useDataValidation';
import { clipboardOwnerToken, copyOf, getPastedText, lastCopiedText, rememberCopy, useClipboardMarks, usePasteRequest } from './useClipboardMarks';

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
  watchSource?: DataValidationState<T>['watchSource'];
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
  const { colOffset } = params;
  const thisGrid = useRef({}).current;
  const originRef = useLatestRef({ owner: params.copyOwner ? clipboardOwnerToken(params.copyOwner) : thisGrid, sheetName: params.sheetName, onCellsCopied: params.onCellsCopied });
  const latest = useLatestRef(params);
  // Returning to a sheet also starts a new visit. An old clipboard read or
  // growth request must not resume into its new selection or undo stack.
  const visit = useMemo(() => ({ sheetKey: params.sheetKey, page: params.currentPage }), [params.sheetKey, params.currentPage]);
  const visitRef = useLatestRef(visit);
  /** A paste that waits for the rows and columns it needs to be there. */
  const [waiting, setWaiting] = useState<{ text: string; valuesOnly: boolean; cut: ICutSource | null; copy: ReturnType<typeof copyOf>; range: ISelectionRange | null; visit: typeof visit } | null>(null);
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
    const getRowId = latest.current.getRowId;
    return getRowId ? getRowId(item) : item;
  }, [latest]);

  /** Resolve current effective range from selection or active cell. */
  const getEffectiveRange = useCallback((): ISelectionRange | null => {
    const sel = latest.current.selectionRange;
    const ac = latest.current.activeCell;
    // Normalized so paste anchors at the top-left even when the selection was
    // made upward/leftward (start below/right of end).
    if (sel) return normalizeSelectionRange(sel);
    // The checkbox column (active with no range) holds no cell data.
    return ac != null && ac.columnIndex >= colOffset
      ? { startRow: ac.rowIndex, startCol: ac.columnIndex - colOffset, endRow: ac.rowIndex, endCol: ac.columnIndex - colOffset }
      : null;
  }, [colOffset, latest]);

  const cutFormula = useCallback((row: number, id: string, sheetRow?: number) => {
    if (!latest.current.formulas) return undefined;
    const col = latest.current.flatColumns?.findIndex(column => column.columnId === id) ?? -1;
    if (col < 0) return undefined;
    return sheetRow === undefined ? latest.current.getFormula?.(col, row)
      : latest.current.getSheetFormula?.(col, sheetRow);
  }, [latest]);

  /** Mark the effective range as copied and remember its cells. Returns the clipboard payload, or null with no range. */
  const copySelection = useCallback((cut = false): ClipboardPayload | null => {
    const range = getEffectiveRange();
    if (range == null) return null;
    const selection = normalizeSelectionRange(range);
    // Compact only the clipboard block. Marks, formula coordinates and cut
    // identities still refer to the absolute rows of the windowed source.
    const indexes = latest.current.loadedRowIndexes?.filter(r => r >= selection.startRow && r <= selection.endRow);
    if (indexes?.length === 0) return null;
    const absolute = (row: number) => indexes?.[row] ?? row;
    const norm = indexes ? { ...selection, startRow: 0, endRow: indexes.length - 1 } : selection;
    const items = indexes ? indexes.map(r => latest.current.items[r] as T) : latest.current.items;
    const { visibleCols, flatColumns } = latest.current;
    const formulaOptions = latest.current.formulas && flatColumns
      ? {
          colOffset,
          flatColumns,
          getFormula: (col: number, row: number) => latest.current.getFormula?.(col, absolute(row)),
          hasFormula: (col: number, row: number) => latest.current.hasFormula?.(col, absolute(row)) ?? false,
          getFormulaValue: (col: number, row: number) => latest.current.getFormulaValue?.(col, absolute(row)),
        }
      : undefined;
    const tsv = formatSelectionAsTsv(items, visibleCols, norm, formulaOptions, latest.current.isCoveredCell);
    // Formulas copy as text/plain; their computed values feed paste values
    // only and the HTML table (other apps cannot evaluate grid formulas).
    const valuesText = formulaOptions
      ? formatSelectionAsTsv(items, visibleCols, norm, { ...formulaOptions, valuesOnly: true }, latest.current.isCoveredCell)
      : tsv;
    const toSheetRow = latest.current.formulaRow;
    const sheetRows: number[] = [];
    for (let r = norm.startRow; r <= norm.endRow; r++) sheetRows.push(toSheetRow ? toSheetRow(absolute(r)) : absolute(r));
    const flatColOf = (columnId: string | undefined) => (flatColumns ?? visibleCols).findIndex((column) => column.columnId === columnId);
    const flatCols = visibleCols.slice(norm.startCol, norm.endCol + 1).map((column) => flatColOf(column.columnId));
    let covered: Set<string> | undefined;
    const formulaAt = (row: number, id: string) => cutFormula(absolute(row), id);
    const cells = copyCells(items, visibleCols, norm, formulaOptions && ((row, column) => {
      const col = flatColOf(column.columnId);
      return formulaOptions.hasFormula?.(col, row) ? formulaOptions.getFormulaValue?.(col, row) ?? null : undefined;
    }), (row, col) => {
      if (!latest.current.isCoveredCell?.(absolute(row), col)) return false;
      if (cut) (covered ??= new Set<string>()).add([row - norm.startRow, col - norm.startCol].join());
      return true;
    }, formulaAt);
    rememberCopy({ text: tsv, valuesText, cells, covered, source: { sheetRows, flatCols }, owner: originRef.current.owner, sheetName: originRef.current.sheetName });
    if (cut) markCut(selection, captureCutSource(norm, items, visibleCols, rowKeyOf, tsv, formulaAt));
    else markCopied(selection);
    return { tsv, html: formatTsvAsHtmlTable(valuesText) };
  }, [getEffectiveRange, latest, markCut, rowKeyOf, cutFormula, colOffset, markCopied, originRef]);

  /** Copy, and register the range as a pending cut. Null when cut is not allowed. */
  const cutSelection = useCallback((): ClipboardPayload | null => {
    if (latest.current.editable === false || !latest.current.onCellValueChanged) return null;
    return copySelection(true);
  }, [copySelection, latest]);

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
    const sheetItems = latest.current.getSheetItems?.();
    const flatColumns = latest.current.flatColumns;
    if (!sheetItems || !flatColumns) return { items, visibleCols };
    const shown = new Set(items.map((item) => item === undefined ? undefined : rowKeyOf(item)));
    const shownColumns = new Set(visibleCols.map(({ columnId }) => columnId));
    return {
      items: cut.rowKeys.every((key) => shown.has(key)) ? items : [...items, ...sheetItems] as T[],
      visibleCols: cut.columnIds.every((id) => shownColumns.has(id)) ? visibleCols : [...visibleCols, ...flatColumns],
    };
  }, [latest, rowKeyOf]);

  /**
   * Apply clipboard text at the selection anchor: values, formulas, pending
   * cut, undo batch. A block repeats over a selection that is an exact
   * multiple of it (Excel). Formulas copied from this grid shift their
   * relative references to the paste position; with `valuesOnly` they paste
   * as their computed values and nothing becomes a formula. What doesn't fit
   * on the page goes on the next ones.
   */
  const pasteText = useCallback((text: string, valuesOnly = false, resumed?: NonNullable<typeof waiting>) => {
    const { onCellValueChanged, beginBatch, afterBatch, endBatch, onCutClear, onCellsMoved, previewCutClears, watchSource } = latest.current;
    if (latest.current.editable === false || onCellValueChanged == null) return;
    if (!text) return;
    const norm = resumed ? resumed.range : getEffectiveRange();
    // An active cell with no range is the checkbox column: nothing to paste into.
    if (!resumed && norm == null && latest.current.activeCell != null) return;
    const anchorRow = norm ? norm.startRow : 0;
    const anchorCol = norm ? norm.startCol : 0;
    const { items: pageItems, visibleCols, flatColumns, setFormula } = latest.current;
    const pageRows = pageItems.length;
    // Copied in a grid on this page: its cells, and not just the text of them.
    const copy = resumed ? resumed.copy : copyOf(text);
    // Taken up front: a cut moves its block once, never repeated over the selection.
    const cut = resumed ? resumed.cut : takePendingCut();
    const block = parseTsvClipboard(valuesOnly && copy ? copy.valuesText : text);
    const loaded = latest.current.loadedRowIndexes;
    const sparse = loaded && windowedPaste(block, cut ? null : norm, anchorRow, loaded);
    const parsedRows = sparse?.rows ?? (norm && !cut ? tilePastedRows(block, norm) : block);
    const rowCount = sparse?.count ?? parsedRows.length;
    const below = anchorRow + rowCount > pageRows ? latest.current.getRowsBelow?.(anchorRow + rowCount - pageRows) ?? [] : [];
    const items = below.length ? [...pageItems, ...below] as T[] : pageItems;
    const isOnPage = (row: number) => row < pageRows;
    /** The sheet row of one of `items`, or of the rows of the sheet that a cut puts after them. */
    const sheetRowOf = (row: number) => {
      if (isOnPage(row)) return latest.current.formulaRow?.(row) ?? row;
      const item = items[row];
      return item !== undefined ? latest.current.rowInSheet?.(item) ?? -1 : row - items.length;
    };
    /** Rows that aren't on the page count on after it into those of the sheet. */
    const placeOf = (row: number) => isOnPage(row) ? row : sheetRowOf(row) < 0 ? -1 : pageRows + sheetRowOf(row);
    const toReport = (event: ICellValueChangedEvent<T>) => isOnPage(event.rowIndex) ? event : { ...event, rowIndex: -1 };
    const missing = {
      rows: Math.max(0, anchorRow + rowCount - items.length),
      columns: Math.max(0, anchorCol + parsedRows.reduce((most, cells) => Math.max(most, cells.length), 0) - visibleCols.length),
    };
    if (!resumed && latest.current.onPasteOverflow && (missing.rows || missing.columns)) {
      const origin = visitRef.current;
      const resume = () => {
        if (isMountedRef.current && origin === visitRef.current) setWaiting({ text, valuesOnly, cut, copy, range: norm, visit: origin });
      };
      const isAdding = latest.current.onPasteOverflow(missing);
      if (isAdding) isAdding.then(resume, resume);
      else resume();
      return;
    }
    // Cells that received a pasted formula (they produce no value event).
    const pastedFormulaKeys: string[] = [];
    const plannedFormulaKeys: { row: number; columnId: string }[] = [];
    const sheet = cut ? withCutCells(cut, items, visibleCols) : { items, visibleCols };
    const covered = (row: number, col: number) => {
      if (isOnPage(row)) return latest.current.isCoveredCell?.(row, col) ?? false;
      const item = sheet.items[row];
      return item !== undefined && !!latest.current.isCoveredOffPage?.(item, col);
    };
    const getFormula = (row: number, id: string) => cutFormula(row, id, isOnPage(row) ? undefined : sheetRowOf(row));
    const sources = cut ? resolveCutSources({
      cut, text, anchorRow, anchorCol, ...sheet, rowKeyOf, getFormula, isCoveredCell: covered,
    }).filter(cell => !copy?.covered?.has([cell.toRow - anchorRow, cell.toCol - anchorCol].join())) : undefined;
    const moving = sources && latest.current.formulas ? new Set(sources.map(cell => `${cell.toRow}|${cell.toCol}`)) : undefined;
    // The parser sees absolute page indexes, or compact indexes for a sparse window.
    const first = sparse ? 0 : anchorRow;
    const absolute = (row: number) => sparse?.indexes[row] ?? row;
    const source = copy?.source, cells = copy?.cells;
    const formulaOptions = latest.current.formulas && flatColumns && !valuesOnly
      ? {
          colOffset,
          flatColumns,
          setFormula: setFormula && ((col: number, index: number, formula: string | null) => {
            const row = absolute(index);
            if (formula) plannedFormulaKeys.push({ row, columnId: flatColumns[col]?.columnId ?? '' });
            const accepted = () => { pastedFormulaKeys.push(`${row}|${flatColumns[col]?.columnId}`); };
            const write = (onAccepted?: () => void) => isOnPage(row) ? setFormula(col, row, formula, onAccepted)
              : latest.current.setSheetFormula?.(col, sheetRowOf(row), formula, -1, onAccepted) ?? false;
            if (afterBatch) write(accepted);
            else if (write() !== false) accepted();
          }),
          source: sparse && source ? { ...source, sheetRows: sparse.indexes.map(row => source.sheetRows[(row - anchorRow) % source.sheetRows.length] ?? -1) } : source,
          isMove: moving && ((row: number, col: number) => moving.has(`${absolute(row)}|${col}`)),
          formulaRow: (row: number) => sheetRowOf(absolute(row)),
          names: latest.current.formulaNames,
        }
      : undefined;
    beginBatch?.();
    try {
      const pasteEvents = applyPastedValues(parsedRows, first, anchorCol,
        sparse ? sparse.indexes.map(row => items[row] as T) : items, visibleCols, formulaOptions,
        (row, col) => covered(absolute(row), col),
        sparse && cells ? sparse.indexes.map(row => cells[(row - anchorRow) % cells.length] ?? []) : cells,
        cut ? { cut, text, rowOffsets: sparse?.indexes.map(row => row - anchorRow) } : undefined);
      const acceptedPasteEvents: ICellValueChangedEvent<T>[] = [];
      for (const evt of pasteEvents) {
        if (sparse) evt.rowIndex = absolute(evt.rowIndex);
        if (valuesOnly && typeof evt.newValue === 'string' && evt.newValue.startsWith('=')) evt.literalText = true;
        if (afterBatch) onCellValueChanged(toReport(evt), () => { acceptedPasteEvents.push(evt); });
        else if (onCellValueChanged(toReport(evt)) !== false) acceptedPasteEvents.push(evt);
      }
      if (cut) previewCutClears?.(accepted => resolveCutClear({ cut, text,
        pasteEvents: pasteEvents.filter(event => accepted(sheetRowOf(event.rowIndex), event.columnId)),
        pastedFormulaCells: plannedFormulaKeys.filter(cell => accepted(sheetRowOf(cell.row), cell.columnId)).map(cell => `${cell.row}|${cell.columnId}`),
        anchorRow, anchorCol, ...sheet, rowKeyOf, sources,
      }).map(toReport), () => copyOf(text) === copy);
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
      if (!cut && copy?.owner === owner && copy.sheetName === sheetName && source) watchSource?.(source);
      const reportCopies = () => { if (!cut && !valuesOnly && copy?.owner === owner && source && onCellsCopied) {
        const accepted = new Set([...acceptedPasteEvents.map((event) => `${event.rowIndex}|${event.columnId}`), ...pastedFormulaKeys]);
        const places = parsedRows.flatMap((cells, r) => cells.flatMap((_, c): ICopiedPlace[] => {
          const [toRow, toCol] = [absolute(first + r), anchorCol + c];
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
  }, [getEffectiveRange, latest, colOffset, rowKeyOf, takePendingCut, originRef, withCutCells, cutFormula, visitRef]);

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
        latest.current.onClipboardError?.(err);
        return null;
      }
    }
    // No system clipboard (plain http): the in-page copy is the only source.
    return lastCopiedText();
  }, [latest]);

  const armPasteValues = useCallback(() => {
    pasteValuesArmedAtRef.current = Date.now();
  }, []);

  const range = getEffectiveRange();
  const { read, cancel } = usePasteRequest(params.items, params.visibleCols, params.getRowId, range, pasteText, visit);
  const readAndPaste = useCallback(async (valuesOnly: boolean) => {
    if (latest.current.editable === false || !latest.current.onCellValueChanged || (!getEffectiveRange() && latest.current.activeCell)) return;
    await read(readClipboardText, valuesOnly);
  }, [latest, getEffectiveRange, readClipboardText, read]);
  const handlePaste = useCallback(() => readAndPaste(false), [readAndPaste]);
  const handlePasteValues = useCallback(() => readAndPaste(true), [readAndPaste]);

  const handlePasteEvent = useCallback((event: ClipboardPasteEventLike) => {
    cancel();
    const armedAt = pasteValuesArmedAtRef.current;
    pasteValuesArmedAtRef.current = 0;
    if (latest.current.editable === false) return;
    if (latest.current.onCellValueChanged == null) return;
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
  }, [latest, pasteText, clearClipboardRanges, cancel]);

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
