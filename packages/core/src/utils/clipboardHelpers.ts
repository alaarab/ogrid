/**
 * Pure clipboard helpers shared across React, Vue, Angular, and JS.
 * No framework dependencies  -  operates on plain values and produces strings.
 */
import type { IColumnDef, ICellValueChangedEvent } from '../types/columnTypes';
import type { ISelectionRange } from '../types/dataGridTypes';
import { getCellValue, isColumnEditable } from './cellValue';
import { cellEditText, formatCellValue } from './cellFormatting';
import { dateToEditText } from './dateFormatter';
import { parseValue, type ParseValueResult } from './valueParsers';
import { normalizeSelectionRange } from '../types';
import { adjustFormulaReferences, type IReferenceOptions } from '../formula/referenceRewriter';
import { FormulaError } from '../formula/types';

/**
 * Format a single cell value for inclusion in a TSV clipboard string.
 * Strips tabs and newlines so they don't corrupt the TSV structure.
 *
 * @param raw         Raw cell value (from getCellValue).
 * @param formatted   Formatted value (from valueFormatter, if present).
 * @returns TSV-safe string representation of the cell.
 */
export function formatCellValueForTsv(
  raw: unknown,
  formatted: unknown
): string {
  const val = formatted != null && formatted !== '' ? formatted : raw;
  if (val == null || val === '') return '';
  try {
    const s = String(val);
    // Excel/Sheets convention: cells containing tabs or line breaks are
    // quoted (inner quotes doubled) so they survive a paste intact.
    // A leading quote is quoted too, or the parser would read it as a quoted cell.
    return /[\t\r\n]/.test(s) || s.startsWith('"') ? `"${s.replace(/"/g, '""')}"` : s;
  } catch {
    return '[Object]';
  }
}

/**
 * Serialize a rectangular cell range to a TSV (tab-separated values) string
 * suitable for writing to the clipboard.
 *
 * @param items       Flat array of all row data objects.
 * @param visibleCols Visible column definitions.
 * @param range       The selection range to serialize (will be normalized).
 * @param formulaOptions  Optional formula-aware options. When provided, cells with
 *                        formulas will have their formula string copied instead of
 *                        the computed value; with `valuesOnly`, their computed value
 *                        (`getFormulaValue`) instead.
 * @param isCoveredCell  Optional: cells covered by a merged cell (not its anchor)
 *                        copy as empty, so a merge copies its anchor value once.
 * @returns TSV string with rows separated by \\r\\n and columns by \\t.
 */
export function formatSelectionAsTsv<T>(
  items: T[],
  visibleCols: IColumnDef<T>[],
  range: ISelectionRange,
  formulaOptions?: {
    colOffset: number;
    flatColumns: IColumnDef<T>[];
    getFormula?: (col: number, row: number) => string | undefined;
    hasFormula?: (col: number, row: number) => boolean;
    /** Computed value of a formula cell (flat column, row); used with `valuesOnly`. */
    getFormulaValue?: (col: number, row: number) => unknown;
    /** Copy formula cells as their computed values instead of their formula text. */
    valuesOnly?: boolean;
  },
  isCoveredCell?: (row: number, col: number) => boolean
): string {
  const norm = normalizeSelectionRange(range);
  // Precompute columnId -> flat index once instead of findIndex per copied cell.
  const flatColIndexById = formulaOptions
    ? new Map(formulaOptions.flatColumns.map((fc, i) => [fc.columnId, i] as const))
    : null;
  const rows: string[] = [];
  for (let r = norm.startRow; r <= norm.endRow; r++) {
    const cells: string[] = [];
    for (let c = norm.startCol; c <= norm.endCol; c++) {
      if (r >= items.length || c >= visibleCols.length) break;
      const item = items[r];
      const col = visibleCols[c];
      if (item === undefined || col === undefined) break;
      if (isCoveredCell?.(r, c)) {
        cells.push('');
        continue;
      }
      const clipboard = col.clipboardFormatter?.(getCellValue(item, col), item);
      if (formulaOptions?.hasFormula && formulaOptions?.getFormula) {
        const flatColIndex = flatColIndexById?.get(col.columnId) ?? -1;
        if (flatColIndex >= 0 && formulaOptions.hasFormula(flatColIndex, r)) {
          // A workbook formatter echoes the formula. Any other text replaces it.
          const formulaStr = clipboard != null || !formulaOptions.valuesOnly ? formulaOptions.getFormula(flatColIndex, r) : undefined;
          if (clipboard != null && clipboard !== formulaStr) {
            cells.push(formatCellValueForTsv('', clipboard));
            continue;
          }
          if (formulaOptions.valuesOnly) {
            const value = formulaOptions.getFormulaValue?.(flatColIndex, r);
            cells.push(formatCellValueForTsv(value, col.valueFormatter || col.type === 'date' ? formatCellValue(value, item, col) : value));
            continue;
          }
          if (formulaStr) {
            cells.push(formatCellValueForTsv('', formulaStr));
            continue;
          }
        }
      }
      if (clipboard != null) {
        cells.push(formatCellValueForTsv('', clipboard));
        continue;
      }
      const raw = getCellValue(item, col);
      const formatted = col.valueFormatter || col.type === 'date' ? formatCellValue(raw, item, col) : raw;
      cells.push(formatCellValueForTsv(raw, formatted));
    }
    rows.push(cells.join('\t'));
  }
  return joinRows(rows);
}

/** The line break at the end is what tells a blank last row from no row. */
function joinRows(rows: string[]): string {
  return rows.join('\r\n') + (rows[rows.length - 1] === '' ? '\r\n' : '');
}

/** Whether two texts are the same copy: the clipboard may change line breaks and drop those at the end. */
export function isSameClipboardText(a: string, b: string): boolean {
  const normalize = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  return normalize(a) === normalize(b);
}

/** A cell as it was copied in the grid, next to the text of it on the clipboard. */
export interface ICopiedCell {
  value: unknown;
  /** The column it is from. */
  columnId: string;
  type?: IColumnDef['type'];
}

const cloneDate = (value: unknown): unknown => value instanceof Date ? new Date(value.getTime()) : value;
const hasContent = (value: unknown, formula: unknown): boolean => formula !== undefined || (value != null && value !== '');

/**
 * The cells of a range as they are stored, for pasting them in the grid without
 * loss: `$79,000` on the clipboard is 79000 here. Undefined for cells that
 * only have text: a `clipboardFormatter` can hide the value of a cell.
 */
export function copyCells<T>(
  items: T[],
  visibleCols: IColumnDef<T>[],
  range: ISelectionRange,
  /** The result of a formula cell, or undefined where there is none. */
  getFormulaValue?: (row: number, column: IColumnDef<T>) => unknown,
  isCoveredCell?: (row: number, col: number) => boolean,
  /** Formula text when the grid stores it separately from the raw cell. */
  getFormula?: CutFormula,
): (ICopiedCell | undefined)[][] {
  const norm = normalizeSelectionRange(range);
  return items.slice(norm.startRow, norm.endRow + 1).map((item, r) => visibleCols.slice(norm.startCol, norm.endCol + 1).map((column, c) => {
    if (isCoveredCell?.(norm.startRow + r, norm.startCol + c)) return undefined;
    const raw = getCellValue(item, column);
    const text = column.clipboardFormatter?.(raw, item);
    if (text === '' && raw != null && raw !== '') return undefined;
    const result = getFormulaValue?.(norm.startRow + r, column);
    const value = result === undefined ? raw : result;
    if (value instanceof FormulaError) return undefined;
    if (text != null && result !== undefined) {
      const formula = getFormula ? getFormula(norm.startRow + r, column.columnId) : raw;
      if (!text.startsWith('=') || text !== formula) return undefined;
    } else if (text != null && text !== typedText(raw)) return undefined;
    return { value: cloneDate(value) ?? null, columnId: column.columnId, type: column.type };
  }));
}

/** What one types to get a value. */
const typedText = (value: unknown): string => value == null ? '' : value instanceof Date ? dateToEditText(value) : String(value);

/**
 * Have the parser of a column read a value from another cell. It gets the text
 * one would type for it. Where that makes another value or none, as with
 * percents stored as 0.15 and typed as 15, it gets the text `shown` by the
 * cell when that is better: valid, and of two numbers the nearer one, as the
 * cell may show a rounded value.
 */
export function parseValueOfCell<T>(value: unknown, shown: unknown, oldValue: unknown, item: T, column: IColumnDef<T>): ParseValueResult {
  if (value == null) return parseValue('', oldValue, item, column, null);
  const isTyped = typeof value === 'string' || typeof value === 'number' || value instanceof Date;
  const text = cellEditText(value, item, column) ?? (isTyped ? typedText(value) : shown);
  const result = parseValue(text, oldValue, item, column, value);
  const isSame = (parsed: unknown) => typedText(parsed) === typedText(value);
  if (text === shown || (result.valid && isSame(result.value))) return result;
  const fromShown = parseValue(shown, oldValue, item, column, value);
  const distance = (parsed: unknown) => typeof value === 'number' && typeof parsed === 'number' ? Math.abs(parsed - value) : NaN;
  return fromShown.valid && (!result.valid || isSame(fromShown.value) || distance(fromShown.value) < distance(result.value)) ? fromShown : result;
}

/** Parse what is put in a cell: the text on the clipboard, or the copied cell itself where the column can hold it. */
export function parseCopiedCell<T>(text: unknown, copied: ICopiedCell | undefined, oldValue: unknown, item: T, column: IColumnDef<T>): ParseValueResult {
  if (!copied) return parseValue(text, oldValue, item, column);
  const { type = 'text' } = copied;
  const value = cloneDate(copied.value);
  const isDate = value instanceof Date;
  if (value === null || (typeof value === 'object' && !isDate && copied.columnId !== column.columnId)) {
    return parseValue(value === null ? '' : text, oldValue, item, column, value);
  }
  if (column.valueParser) {
    return parseValueOfCell(value, text, oldValue, item, column);
  }
  if (column.cellEditor === 'select') return parseValue(value, oldValue, item, column);
  const to = column.type ?? 'text';
  const fits = to === 'numeric' ? typeof value === 'number' || typeof value === 'bigint' : to === 'date' ? isDate : to === 'boolean' ? typeof value === 'boolean' : to === type;
  return fits ? { valid: true, value } : parseValue(to === type ? value : text, oldValue, item, column);
}

/**
 * Parse a TSV clipboard string into a 2D array of cell strings.
 * Handles \r\n and \n line endings and Excel-style quoted cells (a cell that
 * starts with `"` may contain tabs, line breaks and `""` escaped quotes).
 * Interior blank lines are kept as empty rows; only the single trailing line
 * break that spreadsheets append is dropped.
 *
 * @param text  Raw clipboard text (TSV format).
 * @returns 2D array: rows of cells. Empty if there is no text; a line break alone is one blank cell.
 */
export function parseTsvClipboard(text: string): string[][] {
  if (!text) return [];
  const rows: string[][] = [];
  let row: string[] = [];
  const len = text.length;
  let i = 0;
  while (i <= len) {
    let cell = '';
    let quotedEnd = -1;
    if (text[i] === '"') {
      // Find the closing quote that is followed by a delimiter or end of text.
      let j = i + 1;
      let buf = '';
      while (j < len) {
        const ch = text[j];
        if (ch === '"') {
          if (text[j + 1] === '"') {
            buf += '"';
            j += 2;
            continue;
          }
          const next = text[j + 1];
          if (next === undefined || next === '\t' || next === '\n' || next === '\r') {
            quotedEnd = j + 1;
            cell = buf;
          }
          break;
        }
        buf += ch;
        j++;
      }
    }
    if (quotedEnd !== -1) {
      i = quotedEnd;
    } else {
      // Unquoted (or unterminated quote): read up to the next delimiter literally.
      let j = i;
      while (j < len && text[j] !== '\t' && text[j] !== '\n' && text[j] !== '\r') j++;
      cell = text.slice(i, j);
      i = j;
    }
    row.push(cell);
    const ch = text[i];
    if (ch === '\t') {
      i++;
    } else if (ch === '\r' || ch === '\n') {
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
      rows.push(row);
      row = [];
      if (i >= len) break; // trailing line break: no extra empty row
    } else {
      rows.push(row);
      break;
    }
  }
  return rows;
}

/**
 * Apply parsed clipboard rows to the grid starting at anchor position.
 * For each cell in the parsed rows, validates editability, parses the value,
 * and produces a cell value changed event.
 *
 * When `formulaOptions` is provided, cells whose pasted text starts with "="
 * are routed through `setFormula` instead of the normal value parse path.
 * With `formulaOptions.source` (the text was copied from this grid), their
 * relative references shift by the distance from the copied cell to the target
 * cell, as in Excel. Without it (external text) formulas paste unchanged.
 *
 * @param parsedRows   2D array of strings (from parseTsvClipboard), or of raw values.
 * @param anchorRow    Target starting row index.
 * @param anchorCol    Target starting column index (data column, not absolute).
 * @param items        Array of all row data objects.
 * @param visibleCols  Visible column definitions.
 * @param formulaOptions  Optional formula-aware options.
 * @param isCoveredCell  Optional: target cells covered by a merged cell (not
 *                       its anchor) are skipped; only the anchor takes a value.
 * @param copiedCells  The same block from `copyCells`, when it was copied in the
 *                     grid. A cell repeats with `parsedRows` over a larger selection.
 * @param pendingCut   A matching cut leaves hidden destinations untouched.
 * @returns Array of cell value changed events to apply.
 */
export function applyPastedValues<T>(
  parsedRows: unknown[][],
  anchorRow: number,
  anchorCol: number,
  items: T[],
  visibleCols: IColumnDef<T>[],
  formulaOptions?: {
    colOffset: number;
    flatColumns: IColumnDef<T>[];
    setFormula?: (col: number, row: number, formula: string | null) => void;
    /** Where the pasted block was copied from in this grid; pasted formulas shift relative references by the offset. */
    source?: IPasteFormulaSource;
    /** A formula that is moving keeps its references. Other cells copy normally. */
    isMove?: (row: number, col: number) => boolean;
    /** Sheet row of a displayed row (sorting/filtering). Defaults to the display row. */
    formulaRow?: (rowIndex: number) => number;
    /** Defined names, in capitals, so that one such as `TAX2024` isn't taken for a cell. */
    names?: IReferenceOptions['names'];
  },
  isCoveredCell?: (row: number, col: number) => boolean,
  copiedCells?: (ICopiedCell | undefined)[][],
  /** `rowOffsets` names each pasted row's place in the cut block when unloaded rows were left out. */
  pendingCut?: { cut: ICutSource; text: string; rowOffsets?: readonly number[] },
): ICellValueChangedEvent<T>[] {
  const events: ICellValueChangedEvent<T>[] = [];
  const inputs = pendingCut && isSameClipboardText(pendingCut.text, pendingCut.cut.text) ? cutInputs.get(pendingCut.cut) : undefined;
  const width = pendingCut?.cut.columnIds.length ?? 0;
  let blocked: Set<number> | undefined;
  if (inputs?.hidden.length && pendingCut) {
    const { rowKeys, columnIds } = pendingCut.cut;
    const rows = new Map<unknown, number>();
    const cols = new Map<string, number>();
    (pendingCut.rowOffsets ?? rowKeys.map((_, r) => r)).forEach((offset, r) => {
      const item = items[anchorRow + r];
      if (item !== undefined) rows.set(inputs.rowKeyOf(item), offset);
    });
    columnIds.forEach((_, c) => {
      const col = visibleCols[anchorCol + c];
      if (col) cols.set(col.columnId, c);
    });
    // Each blocked source also blocks the move landing on it. Set iteration
    // visits new entries once, so even a cycle stops within the cut's area.
    blocked = new Set(inputs.hidden);
    for (const index of blocked) {
      const r = rows.get(rowKeys[Math.floor(index / width)]);
      const c = cols.get(columnIds[index % width] ?? '');
      if (r !== undefined && c !== undefined) blocked.add(r * width + c);
    }
  }
  // Precompute columnId -> flat index once instead of findIndex per pasted cell.
  const flatColIndexById = formulaOptions
    ? new Map(formulaOptions.flatColumns.map((fc, i) => [fc.columnId, i] as const))
    : null;
  for (let r = 0; r < parsedRows.length; r++) {
    const cells = parsedRows[r];
    if (cells === undefined) continue;
    const targetRow = anchorRow + r;
    const item = items[targetRow];
    if (item === undefined) continue;
    const blockRow = pendingCut?.rowOffsets?.[r] ?? r;
    for (let c = 0; c < cells.length; c++) {
      if (blocked?.has(blockRow * width + c)) continue;
      const targetCol = anchorCol + c;
      if (targetCol >= visibleCols.length) continue;
      if (isCoveredCell?.(targetRow, targetCol)) continue;
      const col = visibleCols[targetCol];
      if (col === undefined) continue;
      if (!isColumnEditable(col, item)) continue;
      const cellText = cells[c] ?? '';
      // Detect formula paste  -  route through setFormula instead of normal value path
      if (typeof cellText === 'string' && cellText.startsWith('=') && formulaOptions?.setFormula) {
        const flatColIndex = flatColIndexById?.get(col.columnId) ?? -1;
        if (flatColIndex >= 0) {
          const source = formulaOptions.isMove?.(targetRow, targetCol) ? undefined : formulaOptions.source;
          const srcRow = source?.sheetRows[r % source.sheetRows.length];
          const srcCol = source?.flatCols[c % source.flatCols.length];
          let formula = cellText;
          if (srcRow !== undefined && srcCol !== undefined && srcCol >= 0) {
            const sheetRow = formulaOptions.formulaRow ? formulaOptions.formulaRow(targetRow) : targetRow;
            formula = adjustFormulaReferences(cellText, flatColIndex - srcCol, sheetRow - srcRow, { names: formulaOptions.names });
          }
          formulaOptions.setFormula(flatColIndex, targetRow, formula);
          continue;
        }
      }
      const oldValue = getCellValue(item, col);
      const copiedRow = copiedCells?.[r % copiedCells.length];
      const result = parseCopiedCell(cellText, copiedRow?.[c % copiedRow.length], oldValue, item, col);
      if (!result.valid) continue;
      events.push({
        item,
        columnId: col.columnId,
        oldValue,
        // Select parsing can return the option object itself.
        newValue: col.cellEditor === 'select' ? cloneDate(result.value) : result.value,
        rowIndex: targetRow,
      });
    }
  }
  return events;
}

/**
 * Clear cells in a cut range by setting each editable cell to an empty-string-parsed value.
 * Used after pasting cut content to clear the original cells.
 *
 * @param cutRange     The normalized range of cells to clear.
 * @param items        Array of all row data objects.
 * @param visibleCols  Visible column definitions.
 * @returns Array of cell value changed events to apply.
 */
export function applyCutClear<T>(
  cutRange: ISelectionRange,
  items: T[],
  visibleCols: IColumnDef<T>[]
): ICellValueChangedEvent<T>[] {
  const events: ICellValueChangedEvent<T>[] = [];
  for (let r = cutRange.startRow; r <= cutRange.endRow; r++) {
    for (let c = cutRange.startCol; c <= cutRange.endCol; c++) {
      if (r >= items.length || c >= visibleCols.length) continue;
      const item = items[r];
      const col = visibleCols[c];
      if (item === undefined || col === undefined) continue;
      if (!isColumnEditable(col, item)) continue;
      const oldValue = getCellValue(item, col);
      const result = parseValue('', oldValue, item, col);
      if (!result.valid) continue;
      events.push({
        item,
        columnId: col.columnId,
        oldValue,
        newValue: result.value,
        rowIndex: r,
      });
    }
  }
  return events;
}

/**
 * A pending cut, captured by identity (row keys and column ids) rather than
 * position, so a sort, filter, page or column change before the paste cannot
 * make it clear the wrong cells.
 */
export interface ICutSource {
  /** Key of each cut row, top to bottom: its row id, or the row object itself. */
  rowKeys: unknown[];
  /** Column id of each cut column, left to right. */
  columnIds: string[];
  /** The TSV the cut put on the clipboard. */
  text: string;
}

// Keep the original inputs private so the public cut descriptor stays serializable.
type CutInput = { suppressed: true } | { suppressed: false; formula: string | undefined; value: unknown };
const cutInputs = new WeakMap<ICutSource, {
  cells: CutInput[][];
  hidden: number[];
  rowKeyOf: (item: unknown) => unknown;
}>();
/** A host can change a date in place, or make a new one of the same moment. */
const comparable = (value: unknown): unknown => value instanceof Date ? value.getTime() : value;
type CutFormula = (row: number, columnId: string) => string | undefined;

/**
 * Capture the cells of `range` as a pending cut (see `ICutSource`).
 *
 * @param range        The cut range (any corner order).
 * @param items        Array of all row data objects.
 * @param visibleCols  Visible column definitions.
 * @param rowKeyOf     Row identity: the row id, or the row object itself.
 * @param text         The TSV the cut put on the clipboard.
 */
export function captureCutSource<T>(
  range: ISelectionRange,
  items: T[],
  visibleCols: IColumnDef<T>[],
  rowKeyOf: (item: T) => unknown,
  text: string,
  getFormula?: CutFormula,
): ICutSource {
  const norm = normalizeSelectionRange(range);
  const rowKeys: unknown[] = [];
  for (let r = norm.startRow; r <= norm.endRow; r++) {
    const item = items[r];
    rowKeys.push(item === undefined ? undefined : rowKeyOf(item));
  }
  const columnIds: string[] = [];
  for (let c = norm.startCol; c <= norm.endCol; c++) columnIds.push(visibleCols[c]?.columnId ?? '');
  const cut = { rowKeys, columnIds, text };
  const hidden: number[] = [];
  const cells = rowKeys.map((_, r) => columnIds.map<CutInput>((id, c) => {
    const row = norm.startRow + r;
    const item = items[row], column = visibleCols[norm.startCol + c];
    const value = item !== undefined && column ? getCellValue(item, column) : undefined;
    const formula = getFormula?.(row, id);
    // Drag moves have no clipboard text and move stored values directly.
    if (text !== '' && item !== undefined && hasContent(value, formula) && column?.clipboardFormatter?.(value, item) === '') {
      hidden.push(r * columnIds.length + c);
      return { suppressed: true };
    }
    return { suppressed: false, formula, value: comparable(value) };
  }));
  cutInputs.set(cut, { cells, hidden, rowKeyOf: rowKeyOf as (item: unknown) => unknown });
  return cut;
}

/** Inputs for `resolveCutClear`. */
export interface ResolveCutClearParams<T> {
  /** The pending cut. */
  cut: ICutSource;
  /** The pasted text. The cut completes only when it is the text the cut put on the clipboard. */
  text: string;
  /** Value events the paste produced. */
  pasteEvents: ICellValueChangedEvent<T>[];
  /** `${rowIndex}|${columnId}` of cells the paste wrote a formula to (they produce no value event). */
  pastedFormulaCells?: string[];
  /** Paste anchor (top-left target cell). */
  anchorRow: number;
  anchorCol: number;
  /** The rows on screen. Others can follow, to clear a cut on another page; the first of two with the same key counts. */
  items: T[];
  /** The visible columns. Others can follow, as with `items`. */
  visibleCols: IColumnDef<T>[];
  /** Row identity used when the cut was captured. */
  rowKeyOf: (item: T) => unknown;
  /** Drag-copy reports destinations even when the source is read-only. */
  copy?: boolean;
  /** Eligible sources resolved before any overlapping writes. */
  sources?: readonly IMovedCell[];
  /** Collect source erasures from the same decisions as the move list. */
  onClear?: (event: ICellValueChangedEvent<T>) => void;
  /** Read the source formula at its current position, even after a page change. */
  getFormula?: CutFormula;
  /** Cells covered by a merged cell keep what they hold: it was not copied either. */
  isCoveredCell?: (row: number, col: number) => boolean;
}

/** A cell that was cut or dragged to another place, by displayed row and visible column. */
export interface IMovedCell {
  fromRow: number;
  fromCol: number;
  toRow: number;
  toCol: number;
}

/** Match sources before an overlapping paste replaces any of their formulas. */
export function resolveCutSources<T>(params: Omit<ResolveCutClearParams<T>, 'pasteEvents' | 'pastedFormulaCells' | 'sources' | 'onClear'>): IMovedCell[] {
  const { cut, text, anchorRow, anchorCol, items, visibleCols, rowKeyOf } = params;
  if (!isSameClipboardText(text, cut.text)) return [];
  const rowIndexByKey = new Map<unknown, number>();
  items.forEach((item, i) => {
    const key = item === undefined ? undefined : rowKeyOf(item);
    if (key !== undefined && !rowIndexByKey.has(key)) rowIndexByKey.set(key, i);
  });
  const colIndexById = new Map<string, number>();
  visibleCols.forEach(({ columnId }, i) => { if (!colIndexById.has(columnId)) colIndexById.set(columnId, i); });
  return cut.rowKeys.flatMap((key, r) => cut.columnIds.flatMap((columnId, c) => {
    const [fromRow, fromCol, toRow, toCol] = [rowIndexByKey.get(key), colIndexById.get(columnId), anchorRow + r, anchorCol + c];
    if (fromRow === undefined || fromCol === undefined) return [];
    const move = { fromRow, fromCol, toRow, toCol };
    if (params.copy) return [move];
    const item = items[fromRow], column = visibleCols[fromCol];
    if (!column || item === undefined || params.isCoveredCell?.(fromRow, fromCol) || !isColumnEditable(column, item)) return [];
    const input = cutInputs.get(cut)?.cells[r]?.[c];
    if (input && (input.suppressed || input.formula !== params.getFormula?.(fromRow, columnId)
      || (input.formula === undefined && !Object.is(input.value, comparable(getCellValue(item, column)))))) return [];
    return [move];
  }));
}

/** Only accepted destinations with an erasable source relocate references. */
export function resolveCutMoves<T>(params: ResolveCutClearParams<T>): IMovedCell[] {
  if (!isSameClipboardText(params.text, params.cut.text)) return [];
  const { items, visibleCols } = params;
  const pasted = new Set(params.pastedFormulaCells);
  for (const event of params.pasteEvents) pasted.add(`${event.rowIndex}|${event.columnId}`);
  return (params.sources ?? resolveCutSources(params)).filter(({ fromRow, fromCol, toRow, toCol }) => {
    if (!pasted.has(`${toRow}|${visibleCols[toCol]?.columnId}`)) return false;
    if (params.copy) return true;
    const columnId = visibleCols[fromCol]?.columnId;
    // An overlap is already written by the paste. Otherwise the source must
    // accept the erase before dependent references can follow it.
    if (!pasted.has(`${fromRow}|${columnId}`)) {
      const [clear] = applyCutClear({ startRow: fromRow, endRow: fromRow, startCol: fromCol, endCol: fromCol }, items, visibleCols);
      if (!clear) return false;
      params.onClear?.(clear);
    }
    return true;
  });
}

/**
 * The events that empty the source cells of a cut once it has been pasted.
 *
 * Source cells are found by identity, so they are cleared where they are now,
 * and only those that moved (see `resolveCutMoves`). A cell the paste itself
 * wrote is never cleared (cut and paste overlapping: the paste wins).
 */
export function resolveCutClear<T>(params: ResolveCutClearParams<T>): ICellValueChangedEvent<T>[] {
  const clears: ICellValueChangedEvent<T>[] = [];
  resolveCutMoves({ ...params, onClear: event => clears.push(event) });
  return clears;
}

/**
 * Where a copied block came from in the grid, so pasting its formulas can
 * shift their relative references by the copy-to-paste offset (Excel).
 * Coordinates are formula engine coordinates, one entry per copied row/column.
 */
export interface IPasteFormulaSource {
  /** Sheet row of each copied row, top to bottom. */
  sheetRows: number[];
  /** Flat column index of each copied column, left to right (-1 when unknown). */
  flatCols: number[];
}

/**
 * Excel's paste-into-a-selection rule: when the selection is larger than the
 * pasted block and an exact multiple of it in both directions, the block is
 * repeated to fill the selection (so a single value fills every selected
 * cell). Otherwise the block is returned as is and pastes once at the
 * selection's top-left cell.
 *
 * @param parsedRows  The pasted block (from parseTsvClipboard).
 * @param target      The selection being pasted into (any corner order).
 */
export function tilePastedRows(parsedRows: string[][], target: ISelectionRange): string[][] {
  const height = parsedRows.length;
  const width = parsedRows.reduce((w, row) => Math.max(w, row.length), 0);
  if (height === 0 || width === 0) return parsedRows;
  const norm = normalizeSelectionRange(target);
  const targetHeight = norm.endRow - norm.startRow + 1;
  const targetWidth = norm.endCol - norm.startCol + 1;
  if (targetHeight % height !== 0 || targetWidth % width !== 0) return parsedRows;
  if (targetHeight === height && targetWidth === width) return parsedRows;
  const tiled: string[][] = [];
  for (let r = 0; r < targetHeight; r++) {
    const src = parsedRows[r % height] ?? [];
    const row: string[] = [];
    for (let c = 0; c < targetWidth; c++) row.push(src[c % width] ?? '');
    tiled.push(row);
  }
  return tiled;
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Render clipboard TSV as a minimal HTML `<table>`, the `text/html` flavor a
 * copy puts next to `text/plain` so Excel, Google Sheets and word processors
 * paste a table. Line breaks inside a cell become `<br>`.
 */
export function formatTsvAsHtmlTable(tsv: string): string {
  const rows = parseTsvClipboard(tsv);
  const body = rows
    .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell).replace(/\r\n|\r|\n/g, '<br>')}</td>`).join('')}</tr>`)
    .join('');
  return `<table><tbody>${body}</tbody></table>`;
}

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === '#') {
      const hex = code[1] === 'x' || code[1] === 'X';
      const n = hex ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? match;
  });
}

const endOfTag = (html: string, from: number): number => {
  for (let i = from, quote = ''; i < html.length; i++) {
    const char = html.charAt(i);
    if (quote) quote = char === quote ? '' : quote;
    else if (char === '>') return i;
    else if ((char === '"' || char === "'") && html.charAt(i - 1) === '=') quote = char;
  }
  return html.length;
};

/** Calls back for each tag and each piece of text, in one pass over the HTML. */
function scanHtml(html: string, onText: (text: string) => void, onTag: (name: string, attributes: string, isEnd: boolean) => void): void {
  let i = 0;
  while (i < html.length) {
    const open = html.indexOf('<', i);
    if (open > i || open < 0) onText(html.slice(i, open < 0 ? undefined : open));
    if (open < 0) return;
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end < 0) return;
      i = end + 3;
      continue;
    }
    const [tag = '', slash = '', name = ''] = /^<(\/?)([a-z][a-z0-9]*)/i.exec(html.slice(open, open + 20)) ?? [];
    if (!name) {
      const end = /^<[!?/]/.test(html.slice(open, open + 2)) ? endOfTag(html, open) + 1 : open + 1;
      if (end === open + 1) onText('<');
      i = end;
      continue;
    }
    const end = endOfTag(html, open);
    const lower = name.toLowerCase();
    i = end + 1;
    if (!slash && (lower === 'style' || lower === 'script' || lower === 'head' || lower === 'title')) {
      const close = new RegExp(`</${lower}\\s*>`, 'gi');
      close.lastIndex = i;
      const found = close.exec(html);
      if (!found) return;
      i = close.lastIndex;
      continue;
    }
    onTag(lower, html.slice(open + tag.length, end), slash !== '');
  }
}

interface HtmlCell { text: string[]; cols: number; rows: number }

function htmlText(parts: string[]): string {
  const text = decodeEntities(parts.join('').replace(/ {2,}/g, ' '));
  return text.split('\n').map((line) => line.trim()).join('\n').trim();
}

/** `colspan` or `rowspan`, at most 1000 as in browsers. */
function spanOf(attributes: string, name: string): number {
  const span = Number(new RegExp(`${name}\\s*=\\s*["']?(\\d+)`, 'i').exec(attributes)?.[1] ?? 1);
  return Math.max(1, Math.min(1000, span));
}

/**
 * Parse an HTML clipboard payload (what Excel, Google Sheets and browsers put
 * on the clipboard as `text/html`) into rows of cell text. Reads the first
 * `<table>`; the other cells of a `colspan` or `rowspan` are empty, so the rest
 * stays aligned. Without a table the whole fragment's text is a single cell.
 * Pure string parsing: no DOM needed.
 */
export function parseHtmlClipboard(html: string): string[][] {
  const table: HtmlCell[][] = [];
  const outside: string[] = [];
  let cell: HtmlCell | undefined;
  let depth = 0;
  let isDone = false;
  const add = (text: string) => { (table.length || depth ? cell?.text : outside)?.push(text); };

  scanHtml(html, (text) => { if (!isDone) add(text.replace(/\s+/g, ' ')); }, (name, attributes, isEnd) => {
    if (isDone) return;
    if (name === 'br' || (isEnd && (name === 'p' || name === 'div'))) add('\n');
    else if (name === 'table') {
      depth += isEnd ? -1 : 1;
      isDone = isEnd && depth <= 0;
    } else if (name === 'tr' || name === 'td' || name === 'th') {
      // A table inside a cell is text of that cell.
      if (depth > 1) { add(name === 'tr' && isEnd ? '\n' : ' '); return; }
      cell = undefined;
      if (isEnd || depth === 0) return;
      if (name === 'tr') { table.push([]); return; }
      cell = { text: [], cols: spanOf(attributes, 'colspan'), rows: spanOf(attributes, 'rowspan') };
      if (!table.length) table.push([]);
      table[table.length - 1]?.push(cell);
    }
  });
  if (!table.length) {
    const text = htmlText(outside);
    return text ? [[text]] : [];
  }

  /** By column, how many more rows a cell further up goes on for. */
  const taken: number[] = [];
  return table.map((cells) => {
    const row: string[] = [];
    const skipTaken = () => { for (let left = taken[row.length] ?? 0; left > 0; left = taken[row.length] ?? 0) { taken[row.length] = left - 1; row.push(''); } };
    for (const { text, cols, rows } of cells) {
      skipTaken();
      for (let i = 0; i < cols && row.length < 16_384; i++) { taken[row.length] = rows - 1; row.push(i ? '' : htmlText(text)); }
    }
    skipTaken();
    return row;
  });
}

/** An HTML clipboard payload as clipboard TSV (see `parseHtmlClipboard`); '' when it holds no text. */
export function htmlClipboardToTsv(html: string): string {
  return joinRows(parseHtmlClipboard(html).map((row) => row.map((cell) => formatCellValueForTsv(cell, cell)).join('\t')));
}
