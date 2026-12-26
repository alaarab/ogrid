// What the grid shows and edits of one sheet. Row ids are places in `rows`;
// formulas and everything about them count the sheet's own rows from zero, so
// that `offset` lies between the two.

import { columnLetterToIndex, indexToColumnLetter, replaceDataValidationRange, type ICellNote, type IColumnDef, type IDataValidationRule, type RowId } from '@alaarab/ogrid-core';
import { arrayBlock, isCalculated } from './calculator';
import { readSheetNotes } from './cellNotes';
import type { XlsxCellStyle } from './cellStyles';
import { gridValue, isBlank, isFormulaText } from './cellValues';
import type { IMergedCell, XlsxSelection } from './gridAdapter';
import { cellKey, isDefaultStyle, usedExtent, type SheetGridData, type SheetRow, type SheetSize } from './sheetMapper';
import type { Worksheet } from './workbook';
import type { Range } from './workbook/address';
import type { Stored } from './workbook/cells';
import { needsTextMark } from './workbook/typedText';
import { isFormula } from './workbook/formulaSyntax';
import { RangeIndex } from './workbook/rangeIndex';
import type { Steps } from './workbook/steps';

/** One sheet's live grid state. Read-only for consumers; change it through the document. */
export interface XlsxSheetState {
  readonly name: string;
  /** The mapping the sheet was opened with (columns, initial rows, formatting as read). */
  readonly source: SheetGridData;
  /** Current rows. Formula cells hold their formula text ("=SUM(A1:A3)"); `document.getValue` has what they come to. */
  readonly rows: SheetRow[];
  /** Current styles by cellKey(rowId, columnId), of cells that have one of their own. */
  readonly styles: ReadonlyMap<string, XlsxCellStyle>;
  /** The style of a cell, which an empty one can have from its row or column. */
  styleAt(rowId: RowId, columnId: string): XlsxCellStyle | undefined;
  /** Current merged blocks. */
  readonly merges: IMergedCell[];
  /** Current frozen panes (data rows below the header, leading columns). */
  readonly frozen: { rows: number; columns: number };
  /** Current cell notes (Excel notes on loaded data cells). */
  readonly notes: ICellNote[];
  readonly dataValidations: IDataValidationRule<SheetRow>[];
  /** Current column widths in Excel character units (explicit ones only). */
  readonly columnWidths: Readonly<Record<string, number>>;
  /** Current row heights in points by row id (explicit ones only). */
  readonly rowHeights: ReadonlyMap<number, number>;
  /** The grid's columns, rebuilt after structural edits. */
  readonly columns: IColumnDef<SheetRow>[];
  /** The same object as long as rows and columns stay where they are. */
  readonly layout: object;
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return Object.is(a, b) || (isBlank(a) && isBlank(b));
}

export function setOrDelete<K, T>(map: Map<K, T>, key: K, value: T | undefined): void {
  if (value === undefined) map.delete(key);
  else map.set(key, value);
}

/** What was edited on a sheet since it was opened. Opening it again and adding this gives the same state. */
export interface SheetEdits {
  headerPromoted: boolean;
  /** Lists of the sheet as it was opened. An edit shows in that a list isn't the same one any more. */
  opened: Pick<SheetGridData, 'dataValidations'> & { merges: IMergedCell[] };
  whole: Pick<SheetState, 'merges' | 'frozen' | 'freezeEdited' | 'dataValidations' | 'notes' | 'initialNotes' | 'columnWidths' | 'rowHeights'>;
  /** Only what differs. Undefined for what is gone. */
  rows: Map<number, SheetRow>;
  styles: Map<string, XlsxCellStyle | undefined>;
}

/** Quick to ask of every cell: whether it has text that starts with "=" or an apostrophe. */
function mayNeedTextMark(stored: Stored | null): boolean {
  const text = typeof stored === 'string' ? stored : stored && typeof stored === 'object' && 'richText' in stored ? stored.richText.find((run) => run.text)?.text : undefined;
  return text !== undefined && (text.startsWith('=') || text.startsWith("'") || text.startsWith('#'));
}

/** Sizes and frozen panes that somebody set, by places in the grid. */
export interface SheetView {
  widths: Array<readonly [col: number, width: number]>;
  heights: Array<readonly [row: number, height: number]>;
  frozen: { rows: number; columns: number } | undefined;
}

export interface CellPlace { row: number; col: number; columnId: string }

export class SheetState implements XlsxSheetState {
  /** Sheet rows above the first data row: 1 when the first row became the column names. */
  readonly offset: number;
  readonly columns: IColumnDef<SheetRow>[];
  readonly columnIndex: ReadonlyMap<string, number>;
  layout: object = {};
  /** A row's id is its place in here. */
  rows: SheetRow[];
  styles: Map<string, XlsxCellStyle>;
  merges: IMergedCell[];
  frozen: { rows: number; columns: number };
  freezeEdited = false;
  dataValidations: IDataValidationRule<SheetRow>[];
  notes: ICellNote[];
  initialNotes: ICellNote[];
  columnWidths: Record<string, number>;
  rowHeights: Map<number, number>;
  /** Styles of rows and columns by number, without those that look like nothing. */
  private readonly looks = new Map<number, XlsxCellStyle | undefined>();
  private blocks: { of: IMergedCell[]; index: RangeIndex<Range> } | undefined;

  private constructor(readonly worksheet: Worksheet, public source: SheetGridData, readonly initialRows: SheetRow[]) {
    const { columns, dataValidations, formatting } = source;
    this.offset = source.firstRowNumber - 1;
    this.columns = columns;
    this.columnIndex = new Map(columns.map((column, i) => [column.columnId, i]));
    this.rows = initialRows;
    this.styles = new Map(formatting.styles);
    this.merges = formatting.merges;
    this.frozen = formatting.frozen;
    this.dataValidations = dataValidations;
    this.notes = this.initialNotes = readSheetNotes(worksheet, source);
    this.columnWidths = { ...formatting.columnWidths };
    this.rowHeights = new Map(formatting.rowHeights);
  }

  get name(): string { return this.worksheet.name; }

  static *open(worksheet: Worksheet, source: SheetGridData): Steps<SheetState> {
    const { columns, initialFormulas } = source;
    const offset = source.firstRowNumber - 1;
    const rows = source.rows.slice();
    const own = (r: number) => (rows[r] === source.rows[r] ? (rows[r] = { ...rows[r] as SheetRow }) : rows[r] as SheetRow);
    // Cells hold what somebody would type: a formula, and nothing where an array formula fills them.
    for (const [i, { col, row, formula }] of initialFormulas.entries()) {
      if (i % 500 === 0) yield;
      const [r, columnId] = [row - offset, columns[col]?.columnId];
      const stored = worksheet.findCell(row + 1, col + 1)?.stored;
      if (columnId === undefined || !rows[r] || !isCalculated(stored)) continue;
      own(r)[columnId] = formula;
      const block = arrayBlock(stored);
      if (!block) continue;
      // The block can be far larger than what the file has cells for.
      for (const { number, cells } of worksheet.content.rows.within(block.top, block.bottom)) {
        for (let c = block.left; c <= Math.min(block.right, cells.length, columns.length); c++) {
          if (cells[c - 1] && rows[number - 1 - offset] && (number !== block.top || c !== block.left)) own(number - 1 - offset)[indexToColumnLetter(c - 1)] = '';
        }
      }
    }
    // Preserve literal strings that would otherwise be read as formulas or errors.
    for (const { number, cells } of worksheet.content.rows.list()) {
      if (number % 5000 === 0) yield;
      const r = number - 1 - offset;
      if (!rows[r]) continue;
      for (const cell of cells) {
        const columnId = cell && columns[cell.col - 1]?.columnId;
        if (!cell || columnId === undefined || cell.master !== cell || !mayNeedTextMark(cell.stored)) continue;
        const text = gridValue(cell.stored);
        if (rows[r]?.[columnId] === text && typeof text === 'string' && text.length > 1 && needsTextMark(text)) own(r)[columnId] = `'${text}`;
      }
    }
    return new SheetState(worksheet, source, rows);
  }

  // ---- Cells --------------------------------------------------------------------

  /** How far there are values, by rows and columns of the sheet. Never less than before. */
  get filled(): SheetSize { return this.used ??= usedExtent(this.worksheet); }
  private used: SheetSize | undefined;
  markFilled(row: number, col: number): void {
    const { rowCount, columnCount } = this.filled;
    this.used = { rowCount: Math.max(rowCount, row + 1 + this.offset), columnCount: Math.max(columnCount, col + 1) };
  }

  rowIndexOf(rowId: RowId): number {
    const index = Number(rowId);
    return this.rows[index] ? index : -1;
  }
  /** The last row of the sheet that the grid has, counted from one. */
  get lastRow(): number { return this.rows.length + this.offset; }

  isChanged(row: number, col: number): boolean {
    const [now, initial] = [this.rows[row], this.initialRows[row]];
    const columnId = this.columns[col]?.columnId;
    return now !== initial && columnId !== undefined && !sameValue(now?.[columnId], initial?.[columnId]);
  }
  /** Every cell whose value differs from the one it was opened with. */
  changedCells(): CellPlace[] {
    return this.rows.flatMap((values, row) => values === this.initialRows[row] ? []
      : this.columns.flatMap(({ columnId }, col) => this.isChanged(row, col) ? [{ row, col, columnId }] : []));
  }
  /** The formula in a cell. Text that merely starts with "=" is none, whether it is in the file or was typed. */
  formulaAt(row: number, columnId: string): string | undefined {
    const value = this.rows[row]?.[columnId];
    if (!isFormulaText(value)) return undefined;
    const col = this.columnIndex.get(columnId) ?? -1;
    const isOne = this.isChanged(row, col) ? isFormula(value.slice(1)) : isCalculated(this.worksheet.findCell(row + 1 + this.offset, col + 1)?.stored);
    return isOne ? value : undefined;
  }

  // ---- Blocks -------------------------------------------------------------------

  /** The rectangle around a selection, by row and column in the grid. */
  bounds({ rowIds, columnIds }: XlsxSelection): Range | undefined {
    // One at a time: a whole column can be a million rows, too many for Math.min(...rows).
    const span = (indexes: Iterable<number>) => {
      let [first, last] = [Number.POSITIVE_INFINITY, -1];
      for (const index of indexes) {
        if (index < 0) continue;
        if (index < first) first = index;
        if (index > last) last = index;
      }
      return { first, last };
    };
    const rows = span(rowIds.map((id) => this.rowIndexOf(id)));
    const columns = span(columnIds.map((id) => this.columnIndex.get(id) ?? -1));
    return rows.last < 0 || columns.last < 0 ? undefined : { top: rows.first, bottom: rows.last, left: columns.first, right: columns.last };
  }
  boundsOf({ rowId, columnId, rowSpan = 1, colSpan = 1 }: IMergedCell): Range {
    const top = this.rowIndexOf(rowId);
    const left = this.columnIndex.get(columnId) ?? -1;
    return { top, left, bottom: top + rowSpan - 1, right: left + colSpan - 1 };
  }
  /** Whether blocks were merged or split since the sheet was opened. A merged block can keep an array formula from filling its cells. */
  get hasNewMerges(): boolean { return this.merges !== this.source.formatting.merges; }
  /** Whether a cell of the sheet, counted from zero, is in a merged block. */
  isMerged(sheetRow: number, col: number): boolean {
    const row = sheetRow - this.offset;
    const block = this.worksheet.content.merges.at(sheetRow + 1, col + 1);
    // One that starts in the header row isn't among the grid's own.
    if (!this.hasNewMerges || !this.rows[row] || !this.columns[col] || (block && block.top <= this.offset)) return block !== undefined;
    if (this.blocks?.of !== this.merges) this.blocks = { of: this.merges, index: new RangeIndex((range) => range, this.merges.map((merge) => this.boundsOf(merge))) };
    return this.blocks.index.at(row, col) !== undefined;
  }

  // ---- Sizes and frozen panes ------------------------------------------------------

  /** Those that somebody set since the sheet was opened. They aren't part of the undo history. */
  viewEdits(): SheetView {
    const { columnWidths, rowHeights } = this.source.formatting;
    return {
      widths: Object.entries(this.columnWidths).flatMap(([id, width]) => columnWidths[id] === width ? [] : [[columnLetterToIndex(id), width] as const]),
      heights: [...this.rowHeights].filter(([row, height]) => rowHeights.get(row) !== height),
      frozen: this.freezeEdited ? this.frozen : undefined,
    };
  }
  setView({ widths, heights, frozen }: SheetView): void {
    this.columnWidths = { ...this.columnWidths, ...Object.fromEntries(widths.map(([col, width]) => [indexToColumnLetter(col), width])) };
    this.rowHeights = new Map([...this.rowHeights, ...heights]);
    if (frozen) [this.frozen, this.freezeEdited] = [frozen, true];
  }

  // ---- Edits as a whole ------------------------------------------------------------

  edits(): SheetEdits {
    const { source: { formatting, dataValidations: opened }, merges, frozen, freezeEdited, dataValidations, notes, initialNotes, columnWidths, rowHeights } = this;
    const styles = new Map<string, XlsxCellStyle | undefined>();
    for (const [key, style] of this.styles) if (formatting.styles.get(key) !== style) styles.set(key, style);
    for (const key of formatting.styles.keys()) if (!this.styles.has(key)) styles.set(key, undefined);
    return {
      headerPromoted: formatting.headerPromoted, opened: { merges: formatting.merges, dataValidations: opened },
      whole: { merges, frozen, freezeEdited, dataValidations, notes, initialNotes, columnWidths, rowHeights },
      rows: new Map(this.rows.flatMap((row, i) => row === this.initialRows[i] ? [] : [[i, row] as const])), styles,
    };
  }
  /** Bring a sheet that was just opened to where it was. With `keepsView` its sizes and frozen panes stay as they are now. */
  redo({ opened, whole, rows, styles }: SheetEdits, keepsView = false): void {
    const { source, frozen, freezeEdited, columnWidths, rowHeights } = this;
    Object.assign(this, whole, keepsView ? { frozen, freezeEdited, columnWidths, rowHeights } : {}, { source: { ...source, dataValidations: opened.dataValidations, formatting: { ...source.formatting, merges: opened.merges } } });
    if (rows.size) this.rows = this.rows.slice();
    for (const [index, row] of rows) {
      this.rows[index] = { ...this.rows[index], ...row };
      this.columns.forEach(({ columnId }, col) => { if (!isBlank(row[columnId])) this.markFilled(index, col); });
    }
    for (const [key, style] of styles) setOrDelete(this.styles, key, style);
  }
  /** An edit replaces only the rules in the rectangle that was displayed at the time. */
  validationsForSize(rules: SheetState['dataValidations'] | undefined, { rowCount, columnCount }: SheetSize): SheetState['dataValidations'] {
    const original = this.source.dataValidations;
    if (!rules) return original;
    if (!original.length || (rowCount >= this.lastRow && columnCount >= this.columns.length)) return rules;
    const columns = this.columns.slice(0, columnCount).map(({ columnId }) => columnId);
    const added = replaceDataValidationRange(original, columns, { start: this.offset, end: rowCount - 1 });
    return [...added, ...rules];
  }
  /** Go on from the same sheet with fewer blank rows and columns. Lists that nobody edited have more in them now. */
  extend(from: SheetState): void {
    const { opened, whole, ...edits } = from.edits();
    const { merges, dataValidations, notes, initialNotes } = this;
    this.redo({ ...edits, opened: { merges, dataValidations }, whole: {
      ...whole,
      ...(whole.merges === opened.merges ? { merges } : {}),
      dataValidations: whole.dataValidations === opened.dataValidations ? dataValidations
        : this.validationsForSize(whole.dataValidations, { rowCount: from.lastRow, columnCount: from.columns.length }),
      ...(whole.notes === whole.initialNotes ? { notes, initialNotes } : {}),
    } });
    this.layout = from.layout;
  }
  styleAt(rowId: RowId, columnId: string): XlsxCellStyle | undefined {
    return this.styles.get(cellKey(rowId, columnId)) ?? this.inheritedStyle(rowId, columnId);
  }
  private inheritedStyle(rowId: RowId, columnId: string): XlsxCellStyle | undefined {
    const [index, col] = [this.rowIndexOf(rowId), (this.columnIndex.get(columnId) ?? -1) + 1];
    if (index < 0 || !col) return undefined;
    const { content, workbook } = this.worksheet;
    const row = content.rows.get(index + 1 + this.offset);
    if (row?.cells[col - 1]) return undefined;
    const id = row ? row.styleIdAt(col) : content.columns.at(col)?.styleId ?? 0;
    if (!id) return undefined;
    if (!this.looks.has(id)) this.looks.set(id, isDefaultStyle(workbook.styles.get(id)) ? undefined : workbook.styles.get(id));
    return this.looks.get(id);
  }
  /** What to keep for a cell after an edit: no style at all, or an empty one that hides that of its row or column. */
  ownStyle(rowId: RowId, columnId: string, style: XlsxCellStyle | undefined): XlsxCellStyle | undefined {
    return style ?? (this.inheritedStyle(rowId, columnId) && {});
  }
}
