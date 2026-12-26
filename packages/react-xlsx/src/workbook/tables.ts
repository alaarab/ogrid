// Excel tables: a named range with columns, filter buttons and a total row.
// The rows are the sheet's own cells, so a table never disagrees with them.

import { decodeAddress, encodeRange, MAX_COLUMN, MAX_ROW, type Range } from './address';
import { FormulaValue, type Cell, type Stored } from './cells';
import type { Link } from './sheetContent';
import { moveFilter, moveRange, type ShiftMove } from './structure';
import { columnReference, type TableMove } from './tableReferences';
import type { CellInput, CellNote, CellStyle, CellValue, TableColumn, TableStyle, TotalsRowFunction } from './types';
import type { Worksheet } from './worksheet';
import type { XmlElement } from './xml';

/** What `worksheet.addTable` takes. */
export interface TableDefinition {
  name: string;
  displayName?: string;
  /** The table's top-left cell. */
  ref: string;
  headerRow?: boolean;
  totalsRow?: boolean;
  style?: TableStyle;
  columns: TableColumn[];
  rows: ReadonlyArray<readonly CellInput[]>;
}

const SUBTOTALS: Partial<Record<TotalsRowFunction, number>> = { average: 101, countNums: 102, count: 103, max: 104, min: 105, stdDev: 106, var: 107, sum: 109 };

/** The formula in a column's total cell, as Excel would write it. */
export function totalsFormula(table: string, column: TableColumn): string | undefined {
  const { totalsRowFunction: use, totalsRowFormula } = column;
  if (!use || use === 'none') return undefined;
  return use === 'custom' ? totalsRowFormula : `SUBTOTAL(${SUBTOTALS[use]},${table}${columnReference(column.name)})`;
}

interface Snapshot {
  stored: Stored;
  styleId: number;
  row: number;
  col: number;
  link?: Link;
  note?: CellNote;
  thread?: XmlElement[];
  metadata?: Record<string, string>;
}

function restoreStyleAndAnnotations(cell: Cell, { styleId, link, note, thread, metadata }: Snapshot): void {
  cell.styleId = styleId;
  const { links, notes, threads, cellMetadata } = cell.worksheet.content;
  if (link) links.set(cell, link);
  if (note) notes.cells.set(cell, note);
  if (thread) threads.set(cell, thread);
  if (metadata) cellMetadata.set(cell, metadata);
}

export class Table {
  displayName: string;
  headerRow: boolean;
  style: TableStyle;
  /** Whether the header shows filter buttons at all. */
  autoFilter = true;
  /** @internal The part the table came from, and what it said. */
  source: { part: string; node: XmlElement; print: string } | undefined;
  /** @internal The filter as the file has it, criteria included. */
  filterNode: XmlElement | undefined;
  /** @internal Columns as the file has them. */
  readonly columnNodes = new Map<TableColumn, XmlElement>();

  /** @internal */
  constructor(readonly worksheet: Worksheet, public name: string, /** @internal */ public range: Range, public columns: TableColumn[], options: { displayName?: string; headerRow?: boolean; totalsRow?: boolean; style?: TableStyle }) {
    this.displayName = options.displayName ?? name;
    this.headerRow = options.headerRow ?? true;
    this.hasTotals = options.totalsRow ?? false;
    this.style = options.style ?? {};
    this.known = this.names();
  }
  private hasTotals: boolean;
  /** What formulas call the table and its columns. */
  private known: { name: string; columns: Map<TableColumn, string> };
  private names(): { name: string; columns: Map<TableColumn, string> } {
    return { name: this.displayName, columns: new Map(this.columns.map((column) => [column, column.name])) };
  }

  /** @internal */
  static create(worksheet: Worksheet, { ref, rows, columns, ...options }: TableDefinition): Table {
    if (!columns.length) throw new Error(`Table ${options.name} needs at least one column`);
    if (!/^[\p{L}_\\][\p{L}\p{N}_.\\]*$/u.test(options.name)) throw new Error(`Invalid table name: ${options.name}`);
    if (new Set(columns.map(({ name }) => name.toLowerCase())).size !== columns.length) throw new Error(`Table ${options.name} has two columns with the same name`);
    const { row, col } = decodeAddress(ref.split(':')[0] as string);
    const style = { theme: 'TableStyleMedium2', showFirstColumn: false, showLastColumn: false, showRowStripes: false, showColumnStripes: false, ...options.style };
    const range = { top: row, left: col, bottom: row, right: col + columns.length - 1 };
    const table = new Table(worksheet, options.name, range, columns.map((column) => ({ ...column })), { ...options, style });
    table.checkBounds(table.firstRow + Math.max(1, rows.length) - 1 + Number(table.hasTotals), range.right);
    // Excel can't open a table without a data row.
    table.store(rows.length ? rows.map((values) => columns.map((_, i) => values[i])) : [columns.map(() => null)]);
    return table;
  }

  /** @internal */
  copyTo(worksheet: Worksheet): Table {
    const copy = new Table(worksheet, this.name, { ...this.range }, this.columns.map((column) => ({ ...column })), {
      displayName: this.displayName, headerRow: this.headerRow, totalsRow: this.hasTotals, style: { ...this.style },
    });
    copy.autoFilter = this.autoFilter;
    copy.source = this.source;
    copy.filterNode = this.filterNode;
    this.columns.forEach((column, i) => {
      const node = this.columnNodes.get(column);
      if (node) copy.columnNodes.set(copy.columns[i] as TableColumn, node);
    });
    copy.known = { ...this.known, columns: new Map([...this.known.columns].map(([column, name]) => [copy.columns[this.columns.indexOf(column)] ?? { ...column }, name])) };
    return copy;
  }

  /** The cells the table covers, header and totals included. */
  get ref(): string { return encodeRange(this.range); }
  get totalsRow(): boolean { return this.hasTotals; }
  set totalsRow(on: boolean) {
    if (on === this.hasTotals) return;
    if (on) this.checkBounds(this.range.bottom + 1, this.range.right);
    this.change(() => { this.hasTotals = on; });
  }
  private checkBounds(bottom: number, right: number): void {
    if (bottom > MAX_ROW || right > MAX_COLUMN) throw new RangeError(`Table ${this.name} would extend beyond the sheet`);
  }
  private get firstRow(): number { return this.range.top + (this.headerRow ? 1 : 0); }
  private get lastRow(): number { return this.range.bottom - (this.hasTotals ? 1 : 0); }

  /** Values of the data rows. */
  get rows(): CellValue[][] {
    return this.snapshots().map((row) => row.map(({ row: r, col }) => this.worksheet.findCell(r, col)?.value ?? null));
  }

  private snapshot(row: number, col: number): Snapshot {
    const cell = this.worksheet.findCell(row, col);
    if (!cell) return { stored: null, styleId: 0, row, col };
    const { links, notes, threads, cellMetadata } = this.worksheet.content;
    return {
      stored: cell.stored, styleId: cell.styleId, row, col,
      link: links.get(cell), note: notes.get(cell), thread: threads.get(cell), metadata: cellMetadata.get(cell),
    };
  }
  private snapshots(): Snapshot[][] {
    const out: Snapshot[][] = [];
    for (let row = this.firstRow; row <= this.lastRow; row++) {
      out.push(this.columns.map((_, i) => this.snapshot(row, this.range.left + i)));
    }
    return out;
  }
  private clear(rowCount: number): void {
    const { top, left } = this.range;
    // Clear the old cells and any the table is growing over.
    const bottom = Math.max(this.range.bottom, this.firstRow + rowCount - 1 + Number(this.hasTotals));
    const right = Math.max(this.range.right, left + this.columns.length - 1);
    for (let row = top; row <= bottom; row++) for (let col = left; col <= right; col++) {
      const cell = this.worksheet.findCell(row, col);
      if (cell) {
        cell.value = null;
        cell.note = undefined;
        cell.styleId = cell.owner.defaultStyleIdAt(col);
      }
    }
  }

  /** Write header, rows and totals, and fit the range to them. */
  private store(rows: ReadonlyArray<ReadonlyArray<CellInput | Snapshot>>): void {
    const { top, left } = this.range;
    let row = top;
    const at = (i: number) => this.worksheet.getCell(row, left + i);
    if (this.headerRow) {
      this.columns.forEach((column, i) => { style(at(i), column.style).value = column.name; });
      row++;
    }
    for (const values of rows) {
      this.columns.forEach((column, i) => {
        const value = values[i];
        const cell = at(i);
        if (value && typeof value === 'object' && 'stored' in value) {
          const { stored } = value;
          cell.value = null;
          const moved = row !== value.row || cell.col !== value.col;
          cell.stored = moved && stored instanceof FormulaValue ? stored.copyTo(value, cell) : stored;
          restoreStyleAndAnnotations(cell, value);
        } else style(cell, column.style).value = value;
      });
      row++;
    }
    if (this.hasTotals) {
      this.columns.forEach((column, i) => {
        const cell = style(at(i), column.style);
        const formula = totalsFormula(this.displayName, column);
        const label = column.totalsRowLabel ?? (i === 0 && !formula ? 'Total' : undefined);
        if (label !== undefined && !formula) column.totalsRowLabel = label;
        cell.value = formula ? { formula, ...(column.totalsRowResult === undefined ? {} : { result: column.totalsRowResult }) } : label ?? null;
      });
      row++;
    }
    this.range = { top, left, bottom: row - 1, right: left + this.columns.length - 1 };
  }

  private change(edit: (rows: Array<Array<CellInput | Snapshot>>) => void): void {
    const rows: Array<Array<CellInput | Snapshot>> = this.snapshots();
    // Headers and totals are regenerated from the same column objects after the edit.
    const { top, bottom, left } = this.range;
    const labels = new Map(this.columns.map((column, i) => [column, {
      header: this.headerRow && this.snapshot(top, left + i),
      total: this.hasTotals && this.snapshot(bottom, left + i),
    }]));
    edit(rows);
    if (!rows.length) rows.push(this.columns.map(() => null));
    this.clear(rows.length);
    this.store(rows);
    this.columns.forEach((column, i) => {
      const saved = labels.get(column);
      if (saved?.header) restoreStyleAndAnnotations(this.worksheet.getCell(top, left + i), saved.header);
      if (this.hasTotals && saved?.total) restoreStyleAndAnnotations(this.worksheet.getCell(this.range.bottom, left + i), saved.total);
    });
    this.worksheet.workbook.followTables([this]);
  }

  /** Add a data row at the end, or before a zero-based index. The table grows down over what is below it. */
  addRow(values: readonly CellInput[], index?: number): void {
    this.checkBounds(this.range.bottom + 1, this.range.right);
    this.change((rows) => { rows.splice(index ?? rows.length, 0, [...values]); });
  }
  removeRows(index: number, count = 1): void {
    this.change((rows) => { rows.splice(index, count); });
  }
  addColumn(column: TableColumn, values: readonly CellInput[], index = this.columns.length): void {
    this.checkBounds(this.range.bottom, this.range.right + 1);
    if (this.columns.some(({ name }) => name.toLowerCase() === column.name.toLowerCase())) throw new Error(`Table ${this.name} already has a column ${column.name}`);
    this.change((rows) => {
      this.columns.splice(index, 0, { ...column });
      rows.forEach((row, i) => { row.splice(index, 0, values[i]); });
    });
  }
  removeColumns(index: number, count = 1): void {
    if (count >= this.columns.length) throw new Error(`Table ${this.name} needs at least one column`);
    this.change((rows) => {
      this.columns.splice(index, count);
      for (const row of rows) row.splice(index, count);
    });
  }
  /** Rename a column or change its totals. */
  updateColumn(index: number, changes: Partial<TableColumn>): void {
    const column = this.columns[index];
    if (!column) throw new RangeError(`Table ${this.name} has no column ${index}`);
    this.change(() => { Object.assign(column, changes); });
  }

  /** @internal What changed about the table and its columns since formulas were last told, if anything. */
  changes(): TableMove | undefined {
    const { worksheet, known, range } = this;
    const isGone = !worksheet.content.tables.includes(this);
    if (!isGone) this.matchHeader();
    const columns = [...known.columns].map(([column, name]) => ({ name, to: this.columns.includes(column) ? column.name : undefined }));
    this.known = this.names();
    if (!isGone && known.name === this.displayName && columns.every(({ name, to }) => name === to)) return undefined;
    // Without a data row it can't be a table any more, though some of its cells may be left.
    const plain = isGone && this.firstRow <= this.lastRow && this.columns.length ? { headerRow: this.headerRow, totalsRow: this.hasTotals } : undefined;
    return { kind: 'table', sheetId: worksheet.id, sheet: worksheet.name, table: known.name, to: isGone ? undefined : this.displayName, range, columns, ...(plain ? { plain } : {}) };
  }

  /** @internal Rewrite the formulas the table itself holds. */
  follow(change: (formula: string) => string): void {
    for (const column of this.columns) {
      if (column.formula) column.formula = change(column.formula);
      if (column.totalsRowFormula) column.totalsRowFormula = change(column.totalsRowFormula);
    }
  }

  /** @internal Follow rows or columns of the sheet; false when nothing of the table is left. */
  move(move: ShiftMove): boolean {
    const before = this.range;
    const after = moveRange(before, move);
    if (!after) { this.columns = []; return false; }
    const { axis, at, count } = move;
    if (this.filterNode) this.filterNode = moveFilter(this.filterNode, { ...before, bottom: this.lastRow }, move);
    if (axis === 'row') {
      const isGone = (row: number) => count < 0 && row >= at && row < at - count;
      const [header, totals] = [this.headerRow && isGone(before.top), this.hasTotals && isGone(before.bottom)];
      if (header) this.headerRow = false;
      if (totals) this.hasTotals = false;
    } else if (count < 0) this.columns.splice(Math.max(0, at - before.left), Math.min(at - count, before.right + 1) - Math.max(at, before.left));
    else if (at > before.left && at <= before.right) this.columns.splice(at - before.left, 0, ...Array.from({ length: count }, () => ({ name: '' })));
    this.range = after;
    // Excel can't open a table without data rows; its cells stay as they are.
    if (this.lastRow < this.firstRow || !this.columns.length) return false;
    this.matchHeader();
    return true;
  }

  /** @internal Excel refuses a table whose column names differ from its header cells. The cells win. */
  matchHeader(): void {
    if (!this.headerRow) return;
    // Cells covered by a merged one have no text of their own. Their columns keep their names.
    const cells = this.columns.map((_, i) => this.worksheet.getCell(this.range.top, this.range.left + i));
    const texts = cells.map((cell) => cell.master === cell ? cell.text : '');
    const taken = new Set(texts.map((text) => text.toLowerCase()));
    const used = new Set<string>();
    this.columns.forEach((column, i) => {
      const cell = cells[i] as Cell;
      const text = texts[i];
      const shown = text || column.name || `Column${i + 1}`;
      let name = shown;
      for (let n = 2; used.has(name.toLowerCase()) || (name !== text && taken.has(name.toLowerCase())); n++) name = `${shown}${n}`;
      used.add(name.toLowerCase());
      column.name = name;
      if (cell.master !== cell) return;
      if (cell.stored !== name && !(typeof cell.stored === 'object' && cell.stored && 'richText' in cell.stored && name === shown)) cell.value = name;
    });
  }
}

function style(cell: Cell, look: CellStyle | undefined): Cell {
  if (look) cell.style = { ...cell.style, ...look };
  return cell;
}
