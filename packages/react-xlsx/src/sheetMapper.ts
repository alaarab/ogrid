// Turns a worksheet into what OGrid shows: columns, rows, formulas and
// formatting. Pure module: no React, no DOM.

import { indexToColumnLetter, type ISpillRange, type IColumnDef, type IDataValidationRule } from '@alaarab/ogrid-core';
import { parseRange } from '@alaarab/ogrid-core/formula';
import { colorToCss, themePaletteOf, type XlsxCellStyle } from './cellStyles';
import { gridValue } from './cellValues';
import { readDataValidations } from './dataValidation';
import { FileFormulas } from './fileFormulas';
import type { IMergedCell } from './gridAdapter';
import type { Workbook, Worksheet } from './workbook';
import { encodeRange, MAX_COLUMN, MAX_ROW } from './workbook/address';
import { FormulaValue, type Stored } from './workbook/cells';
import { runThrough, type Steps } from './workbook/steps';
import { columnPixels, DEFAULT_COLUMN_WIDTH_CHARS, DEFAULT_ROW_HEIGHT_PT } from './workbook/units';

/** A formula of the sheet. Its place counts from zero, in the rows of the sheet, as do the rows in it. */
export interface SheetFormula {
  col: number;
  row: number;
  /** With a leading "=". */
  formula: string;
}

/**
 * Output of sheetToGridData, for an <OGrid> of your own (the columns need a cast to the kit's IColumnDef):
 * `columns={data.columns}` `data={data.rows}` `initialFormulas={data.initialFormulas}`
 * `firstRowNumber={data.firstRowNumber}`.
 */
export interface SheetGridData {
  columns: IColumnDef<SheetRow>[];
  rows: SheetRow[];
  /** Number of the first data row in the sheet: 2 when row 1 became the column names. */
  firstRowNumber: 1 | 2;
  /** Per-cell rules; pass to OGrid alongside rows and columns. */
  dataValidations: IDataValidationRule<SheetRow>[];
  initialFormulas: SheetFormula[];
  /** Cells filled by array formulas. The values in them stay in the rows. */
  arrayRanges?: ISpillRange[];
  /**
   * Set when the sheet was larger than `maxRows`/`maxCols`/`maxCells` and
   * was cut down: how large it really is.
   */
  truncated?: { rowCount: number; columnCount: number };
  /**
   * Everything about the sheet besides values: per-cell styles, column widths,
   * row heights, merges and frozen panes, keyed the way the grid addresses
   * cells (row id = `__rowIdx`, column id = column letter).
   */
  formatting: SheetFormatting;
}

/** Key of a cell in {@link SheetFormatting.styles}. */
export function cellKey(rowId: string | number, columnId: string): string {
  return `${rowId}:${columnId}`;
}

/** Non-value sheet state read by {@link sheetToGridData}. */
export interface SheetFormatting {
  /** Row 1 was promoted to column names (data row 0 is sheet row 2). */
  headerPromoted: boolean;
  /** Styles of loaded data cells, by {@link cellKey}. Cells with the default look are absent. */
  styles: Map<string, XlsxCellStyle>;
  /** Explicit column widths in Excel character units, by column id. */
  columnWidths: Record<string, number>;
  /** The sheet's default column width in Excel character units. */
  defaultColumnWidth: number;
  /** Explicit data-row heights in points, by row id. */
  rowHeights: Map<number, number>;
  /** The sheet's default row height in points (15 unless the sheet sets one). */
  defaultRowHeight: number;
  /** Merged blocks whose top-left cell is a loaded data cell. */
  merges: IMergedCell[];
  /** Merges the grid cannot show (they touch the promoted header row), as A1 ranges. Kept for export. */
  unmappedMerges: string[];
  /** Frozen panes in grid terms: data rows below the header, and leading columns. */
  frozen: { rows: number; columns: number };
  /** Sheet tab color as CSS hex, when set. */
  tabColor?: string;
}

/** Row shape: keyed by column letter (A, B, C, ..., AA, AB, ...).
 *  `__rowIdx` is a synthetic id (0-based) so getRowId can be `(r) => r.__rowIdx`. */
export type SheetRow = Record<string, unknown> & { __rowIdx: number };

/** Options accepted by {@link sheetToGridData}. */
export interface SheetToGridDataOptions {
  /**
   * Whether to promote row 1 of the worksheet into column names.
   *
   * - `'auto'` (default): promote when row 1 looks like a header row:
   *   every non-empty cell is a non-empty string and the sheet has at
   *   least 2 rows. Otherwise keep A/B/C as column names.
   * - `'header'`: always promote row 1, coercing values to strings.
   *   Falls back to the column letter when a cell is empty.
   * - `'none'`: column names stay as A/B/C and row 1 is the first data row.
   *
   * `columnId` is always the column letter so the `cellReferences`
   * strip retains the worksheet's column coordinates.
   */
  headerRow?: 'auto' | 'header' | 'none';
  /** Maximum worksheet rows to load (default 1,048,576, Excel's own limit). */
  maxRows?: number;
  /** Maximum worksheet columns to load (default 1,000). */
  maxCols?: number;
  /**
   * Maximum rows × columns to map (default 5,100,000). A few-KB xlsx with
   * one far-away cell has a used range of billions of cells; this keeps the
   * grid from allocating that rectangle. Rows are dropped from the bottom
   * to fit.
   */
  maxCells?: number;
}

export const DEFAULT_MAX_ROWS = 1_048_576;
export const DEFAULT_MAX_COLS = 1_000;
export const DEFAULT_MAX_CELLS = 5_100_000;

/** NaN falls back to the default; Infinity lifts the limit. */
export function limitOf(value: number | undefined, fallback: number): number {
  return value === undefined || Number.isNaN(value) ? fallback : Math.max(1, Math.floor(value));
}

/** The part of a sheet the limits leave: whole columns, and as many rows as fit. */
export function loadedExtent({ rowCount, columnCount }: { rowCount: number; columnCount: number }, options: SheetToGridDataOptions): { rowCount: number; columnCount: number } {
  const maxCells = limitOf(options.maxCells, DEFAULT_MAX_CELLS);
  const columns = Math.min(columnCount, limitOf(options.maxCols, DEFAULT_MAX_COLS), maxCells);
  return { rowCount: columns ? Math.min(rowCount, limitOf(options.maxRows, DEFAULT_MAX_ROWS), Math.floor(maxCells / columns)) : 0, columnCount: columns };
}

export interface SheetSize { rowCount: number; columnCount: number }

/**
 * The size to give a sheet so that there is room to type after what it has:
 * some blank rows and columns, and at least a screen full. Undefined when the
 * limits already cut the sheet.
 */
export function sizeWithRoom({ rowCount, columnCount }: SheetSize, options: SheetToGridDataOptions): SheetSize | undefined {
  const rows = Math.min(MAX_ROW, Math.max(rowCount + 20 + (rowCount >> 6), 100));
  // On a long sheet every column costs memory.
  const columns = Math.min(MAX_COLUMN, Math.max(columnCount + 3, rows > 5_000 ? 0 : 26));
  const size = loadedExtent({ rowCount: rows, columnCount: columns }, options);
  return size.rowCount < rowCount || size.columnCount < columnCount ? undefined : size;
}

/** Makes rows that all have the same shape, which browsers store far more compactly than objects filled in one key at a time. */
export function rowFactory(letters: readonly string[]): (index: number) => SheetRow {
  const blank = JSON.parse(`{${['"__rowIdx":0', ...letters.map((letter) => `"${letter}":""`)].join()}}`) as SheetRow;
  return (index) => {
    const row = { ...blank };
    row.__rowIdx = index;
    return row;
  };
}

/** Rows to map between two chances for the page to draw. */
const ROWS_PER_STEP = 500;

/**
 * Map one worksheet to OGrid columns, rows and formulas.
 *
 * Column ids are Excel letters (A, B, …, AA) so the grid's `cellReferences`
 * mode shows A1/B1 notation that matches the workbook. Row keys are the same
 * letters; ogrid's default valueGetter reads `row[columnId]`.
 *
 * A formula goes into `initialFormulas`, and its last known result into the
 * row, so the grid shows the right thing before the engine recalculates.
 */
export function sheetToGridData(
  sheet: Worksheet | null | undefined,
  options: SheetToGridDataOptions = {},
  /** Minimum extent used by the document to retain newly inserted blank rows/columns. */
  extent?: { rowCount: number; columnCount: number },
): SheetGridData {
  return runThrough(mapSheet(sheet, options, extent));
}

export function* mapSheet(sheet: Worksheet | null | undefined, options: SheetToGridDataOptions, extent?: { rowCount: number; columnCount: number }): Steps<SheetGridData> {
  const empty = { columns: [], rows: [], firstRowNumber: 1 as const, initialFormulas: [], dataValidations: [] };
  if (!sheet) return { ...empty, formatting: emptyFormatting() };
  const used = usedExtent(sheet);
  // Blank rows and columns that are wanted besides are no loss.
  const full = sheet.fullSize ?? used;
  const wanted = { rowCount: Math.max(used.rowCount, extent?.rowCount ?? 0), columnCount: Math.max(used.columnCount, extent?.columnCount ?? 0) };
  if (!wanted.columnCount) return { ...empty, formatting: emptyFormatting(sheet) };
  const { rowCount, columnCount } = loadedExtent(wanted, options);

  const letters = Array.from({ length: columnCount }, (_, c) => indexToColumnLetter(c));
  const newRow = rowFactory(letters);
  const { rows: stored, merges } = sheet.content;
  const mapped: SheetRow[] = new Array(rowCount);
  const formulas: SheetFormula[] = [];
  const texts = new FileFormulas(sheet);
  const arrays: ISpillRange[] = [];
  for (let r = 0; r < rowCount; r++) {
    const row = newRow(r);
    mapped[r] = row;
    const cells = stored.get(r + 1)?.cells ?? [];
    for (let c = 0, end = Math.min(cells.length, columnCount); c < end; c++) {
      const cell = cells[c];
      if (!cell || cell.stored === null || (merges.size && cell.master !== cell)) continue;
      const value = cell.stored;
      row[letters[c] as string] = gridValue(value);
      if (!(value instanceof FormulaValue) || value.source === '') continue;
      formulas.push({ col: c, row: r, formula: texts.read(value, r + 1, c + 1) });
      const range = value.array ? parseRange(value.array) : undefined;
      if (range) arrays.push({ anchorCol: c, anchorRow: r, endCol: range.end.col, endRow: range.end.row });
    }
    if (r % ROWS_PER_STEP === 0) yield;
  }

  const { promoted, names, types } = describeColumns(mapped, letters, options.headerRow, hasUnsolved(sheet), used.rowCount);
  const rows = promoted ? mapped.slice(1) : mapped;
  const firstRowNumber = promoted ? 2 : 1;
  if (promoted) rows.forEach((row, index) => { row.__rowIdx = index; });
  return {
    columns: gridColumns(sheet, letters, names, types),
    rows,
    firstRowNumber,
    formatting: yield* readFormatting(sheet, promoted, rows.length, letters),
    initialFormulas: promoted ? formulas.filter(({ row }) => row > 0) : formulas,
    dataValidations: readDataValidations(sheet, { firstRowNumber, rowCount: rows.length, columnCount }),
    ...(arrays.length ? { arrayRanges: promoted ? arrays.filter((range) => range.anchorRow > 0) : arrays } : {}),
    ...(rowCount < full.rowCount || columnCount < full.columnCount ? { truncated: full } : {}),
  };
}

/** How far the sheet has values. Cells that only have a look don't count, and what a file says about its own size is not to be trusted. */
export function usedExtent({ content }: Worksheet): SheetSize {
  let rowCount = 0;
  let columnCount = 0;
  for (const { cells, number } of content.rows.list()) {
    let last = cells.length;
    while (last > columnCount && !hasValue(cells[last - 1]?.stored)) last--;
    if (last > columnCount) columnCount = last;
    if (number > rowCount && (last > 0 && hasValue(cells[last - 1]?.stored) || cells.some((cell) => hasValue(cell?.stored)))) rowCount = number;
  }
  // A value in a merged block takes all of it, unless that is far more than the sheet has.
  const room = { rowCount: rowCount + BLOCK_ROOM, columnCount: columnCount + BLOCK_ROOM };
  for (const { top, left, bottom, right } of content.merges.list) {
    if (!hasValue(content.rows.get(top)?.cells[left - 1]?.stored)) continue;
    rowCount = Math.max(rowCount, Math.min(bottom, room.rowCount));
    columnCount = Math.max(columnCount, Math.min(right, room.columnCount));
  }
  return { rowCount, columnCount };
}
/** Rows or columns that a merged block can add to a sheet. Files have been seen with one over all of a sheet. */
const BLOCK_ROOM = 200;
const hasValue = (stored: Stored | undefined) => stored !== null && stored !== undefined;

type ColumnType = 'text' | 'numeric' | 'date' | 'boolean';
/** Rows looked at to find out what a column holds. */
const SAMPLE_SIZE = 50;
/** The same with a header row. */
export const HEADER_SAMPLE = SAMPLE_SIZE + 1;

export function gridColumns({ content }: Worksheet, letters: readonly string[], names: readonly string[], types: readonly ColumnType[]): IColumnDef<SheetRow>[] {
  return letters.map((columnId, c) => ({
    columnId,
    name: names[c] as string,
    type: types[c],
    sortable: true,
    // Without a width the grid fits columns to their widest cell, which can be
    // thousands of pixels on a sheet with one long paragraph.
    defaultWidth: Math.max(columnPixels(content, c), 24),
    minWidth: 24,
    ...(content.columns.at(c + 1)?.hidden ? { defaultVisible: false } : {}),
  }));
}

/** Whether the first row has a formula that comes without its result, as many programs write them. */
export const hasUnsolved = ({ content }: Worksheet): boolean =>
  content.rows.get(1)?.cells.some((cell) => cell?.stored instanceof FormulaValue && cell.stored.source !== '' && cell.stored.result === null) ?? false;

/** Names and types of the columns, from the first rows of a sheet. `hasUnsolved` when the first row has formulas without results, which don't show in it. */
export function describeColumns(rows: readonly SheetRow[], letters: readonly string[], headerRow: SheetToGridDataOptions['headerRow'] = 'auto', hasUnsolved = false, rowCount = rows.length): { promoted: boolean; names: string[]; types: ColumnType[] } {
  const first = letters.map((letter) => rows[0]?.[letter] ?? '');
  const promoted = headerRow === 'header' || (headerRow === 'auto' && rowCount > 1 && !hasUnsolved && looksLikeHeaderRow(first));
  // The header's own text says nothing about what is below it.
  const sample = rows.slice(promoted ? 1 : 0, SAMPLE_SIZE + (promoted ? 1 : 0));
  return {
    promoted,
    names: promoted ? uniqueHeaderNames(first, letters) : [...letters],
    types: letters.map((letter) => typeOfColumn(sample, letter)),
  };
}

/** Empty cells don't keep a column from being numeric; values of different kinds do. */
function typeOfColumn(sample: readonly SheetRow[], letter: string): ColumnType {
  let type: ColumnType | undefined;
  for (const row of sample) {
    const value = row[letter];
    if (value === '' || value === null || value === undefined) continue;
    const own = typeof value === 'number' ? 'numeric' : typeof value === 'boolean' ? 'boolean' : value instanceof Date ? 'date' : 'text';
    if (own === 'text' || (type && own !== type)) return 'text';
    type = own;
  }
  return type ?? 'text';
}

/** Header names, told apart by their column where two are the same. */
function uniqueHeaderNames(row: readonly unknown[], letters: readonly string[]): string[] {
  const names = row.map((value, i) => String(value ?? '').trim() || (letters[i] as string));
  const reserved = new Set(names);
  const used = new Set<string>();
  return names.map((name, i) => {
    let candidate = name;
    for (let n = 1; used.has(candidate) || (n > 1 && reserved.has(candidate)); n++) candidate = `${name} (${letters[i]}${n === 1 ? '' : ` ${n}`})`;
    used.add(candidate);
    return candidate;
  });
}

/** Row 1 is a header row when it has text and nothing but text. Numbers, dates and booleans are data. */
function looksLikeHeaderRow(row: readonly unknown[]): boolean {
  return row.every((value) => typeof value === 'string') && row.some((value) => (value as string).trim() !== '');
}

/** List sheet names in display order, without the ones this package made to hold the choices of long dropdown lists. */
export function listSheets(workbook: Workbook): string[] {
  return workbook.worksheets.filter((sheet) => !(sheet.state === 'veryHidden' && /^_OGridValidation\d*$/.test(sheet.name))).map((sheet) => sheet.name);
}

// ---- Formatting -------------------------------------------------------------

function emptyFormatting(sheet?: Worksheet): SheetFormatting {
  const { defaultRowHeight = 0, defaultColWidth = 0 } = sheet?.properties ?? {};
  const tabColor = sheet && tabColorOf(sheet);
  return {
    headerPromoted: false,
    styles: new Map(),
    columnWidths: {},
    defaultColumnWidth: defaultColWidth > 0 ? defaultColWidth : DEFAULT_COLUMN_WIDTH_CHARS,
    rowHeights: new Map(),
    defaultRowHeight: defaultRowHeight > 0 ? defaultRowHeight : DEFAULT_ROW_HEIGHT_PT,
    merges: [],
    unmappedMerges: [],
    frozen: { rows: 0, columns: 0 },
    ...(tabColor ? { tabColor } : {}),
  };
}

/** A sheet's tab color as CSS hex, when set. */
export function tabColorOf(sheet: Worksheet): string | undefined {
  const { tabColor } = sheet;
  return tabColor && colorToCss(tabColor, themePaletteOf(sheet.workbook));
}

/**
 * True when a style looks like the workbook default: no fill, border,
 * alignment, protection or number format, and a plain default font. Those
 * cells are left out of the style map; export never rewrites them.
 */
export function isDefaultStyle(style: XlsxCellStyle | undefined): boolean {
  if (!style) return true;
  const { numFmt, fill, border, alignment, protection, font, ...other } = style;
  if (numFmt !== undefined && numFmt !== 'General' && numFmt !== '') return false;
  if (fill && (fill.type !== 'pattern' || fill.pattern !== 'none')) return false;
  const says = (part: object | undefined) => part !== undefined && Object.values(part).some((value) => value !== undefined && value !== null && value !== false);
  if (says(border) || says(alignment) || says(protection) || says(other)) return false;
  if (!font) return true;
  if (font.bold || font.italic || (font.underline && font.underline !== 'none') || font.strike || font.outline || font.vertAlign) return false;
  if (font.size !== undefined && font.size !== 11) return false;
  if (font.name && !/^(calibri|aptos( narrow)?)$/i.test(font.name)) return false;
  const { color } = font;
  return !color || (color.theme === 1 && !color.tint) || color.argb === 'FF000000';
}

function* readFormatting(sheet: Worksheet, headerPromoted: boolean, dataRows: number, letters: readonly string[]): Steps<SheetFormatting> {
  const { content, workbook } = sheet;
  const formatting = { ...emptyFormatting(sheet), headerPromoted };
  const offset = headerPromoted ? 1 : 0;
  const lastRow = dataRows + offset;

  // Cell styles, including styled cells that hold no value (fills, borders). Few looks, many cells.
  const looks = new Map<number, XlsxCellStyle | undefined>();
  const lookOf = (id: number) => {
    if (!looks.has(id)) {
      const style = workbook.styles.get(id);
      looks.set(id, isDefaultStyle(style) ? undefined : style);
    }
    return looks.get(id);
  };
  let count = 0;
  for (const row of content.rows.list()) {
    if (row.number <= offset || row.number > lastRow) continue;
    const rowId = row.number - 1 - offset;
    if (row.height !== undefined && row.height > 0) formatting.rowHeights.set(rowId, row.height);
    for (let c = 0, end = Math.min(row.cells.length, letters.length); c < end; c++) {
      const style = lookOf(row.cells[c]?.styleId ?? 0);
      if (style && row.cells[c]) formatting.styles.set(cellKey(rowId, letters[c] as string), style);
    }
    if (count++ % ROWS_PER_STEP === 0) yield;
  }

  letters.forEach((letter, c) => {
    const { width } = content.columns.at(c + 1) ?? {};
    if (width !== undefined && width > 0) formatting.columnWidths[letter] = width;
  });

  for (const range of content.merges.list) {
    const { top, left } = range;
    if (top <= offset || top > lastRow || left > letters.length) { formatting.unmappedMerges.push(encodeRange(range)); continue; }
    const rowSpan = Math.min(range.bottom, lastRow) - top + 1;
    const colSpan = Math.min(range.right, letters.length) - left + 1;
    formatting.merges.push({ rowId: top - 1 - offset, columnId: letters[left - 1] as string, ...(rowSpan > 1 ? { rowSpan } : {}), ...(colSpan > 1 ? { colSpan } : {}) });
  }

  // Frozen panes count sheet rows, so the promoted header is one of them, and all columns, where the grid counts visible ones.
  const view = sheet.views.find(({ state }) => state === 'frozen');
  if (view) {
    formatting.frozen = {
      rows: Math.max(0, Math.min((view.ySplit ?? 0) - offset, dataRows)),
      columns: letters.slice(0, view.xSplit ?? 0).filter((_, c) => !content.columns.at(c + 1)?.hidden).length,
    };
  }
  return formatting;
}
