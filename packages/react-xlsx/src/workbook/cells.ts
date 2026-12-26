// Cells, rows and columns. A cell keeps its value in the smallest form that
// loses nothing (a plain number, string or boolean, or one of the small
// classes below) and its look as a number into the workbook's style table.

import { dateToSerial, formatWithNumFmt, serialToDate } from '@alaarab/ogrid-core/number-format';
import { toFileFormula } from '../formulaReferences';
import { columnLetter, columnNumber, decodeAddress, encodeAddress, MAX_COLUMN, type Range } from './address';
import { placeKey, translateFormula } from './references';
import type { SheetContent } from './sheetContent';
import {
  freeze, ValueType, type CellErrorValue, type CellInput, type CellNote, type CellRichTextValue, type CellStyle, type CellValue,
  type DataValidation, type FormulaResult,
} from './types';
import type { Workbook } from './workbook';
import type { Worksheet } from './worksheet';

/** A date as the number the file stores, so that saving gives back exactly that number. */
export class DateValue {
  constructor(readonly serial: number, private readonly date1904 = false) {}

  get date(): Date { return serialToDate(this.serial, this.date1904); }
  textAs(numFmt = this.defaultFormat): string { return formatWithNumFmt(this.serial, numFmt, this.date1904)?.text ?? this.date.toISOString(); }
  /** The format Excel gives a date typed into a plain cell. */
  get defaultFormat(): string { return this.serial > 0 && this.serial < 1 ? 'h:mm:ss' : this.serial % 1 ? 'm/d/yy h:mm' : 'mm-dd-yy'; }
}

/** The cell a shared formula is written for, and its text there. */
export interface SharedFormula { row: number; col: number; text: string }

export class FormulaValue {
  constructor(
    /** Formula text without "=", or the shared formula this cell repeats. */
    readonly source: string | SharedFormula,
    readonly result: PlainValue,
    /** The cells an array formula fills. */
    readonly array?: string,
    readonly dynamic = false,
    /** Less common settings of the formula element (data tables, "always calculate"). */
    readonly attrs?: Readonly<Record<string, string>>,
  ) {}

  textAt(row: number, col: number): string {
    const { source } = this;
    return typeof source === 'string' ? source : translateFormula(source.text, row - source.row, col - source.col);
  }
  /** Copy a single cell, without carrying over a result or a claim on other cells. */
  copyTo(from: { row: number; col: number }, to: Cell): Stored {
    // A what-if table has no formula that can be copied independently.
    if (this.attrs?.t === 'dataTable') return this.result;
    return this.with({
      source: translateFormula(this.textAt(from.row, from.col), to.row - from.row, to.col - from.col),
      result: null,
      ...(this.array ? { array: to.address } : {}),
    });
  }
  with(changes: Partial<Pick<FormulaValue, 'source' | 'result' | 'array' | 'dynamic' | 'attrs'>>): FormulaValue {
    const next = { source: this.source, result: this.result, array: this.array, dynamic: this.dynamic, attrs: this.attrs, ...changes };
    return new FormulaValue(next.source, next.result, next.array, next.dynamic, next.attrs);
  }
}

const NUMBER_ERROR: CellErrorValue = freeze({ error: '#NUM!' });
/** A cell's value as held in memory. */
export type PlainValue = null | number | string | boolean | DateValue | CellRichTextValue | CellErrorValue;
export type Stored = PlainValue | FormulaValue;

const publicValue = (stored: Stored): FormulaResult | CellRichTextValue | null =>
  stored instanceof DateValue ? stored.date : stored instanceof FormulaValue ? publicValue(stored.result) as FormulaResult : stored;

/** Text as Excel would show it in a cell with this number format. */
export function displayText(value: Stored, numFmt: string | undefined): string {
  if (value === null) return '';
  if (value instanceof FormulaValue) return displayText(value.result, numFmt);
  if (value instanceof DateValue) return value.textAs(numFmt);
  if (typeof value === 'object') return 'error' in value ? value.error : value.richText.map((run) => run.text).join('');
  return formatWithNumFmt(value, numFmt)?.text ?? String(value);
}

export class Cell {
  /** @internal */ stored: Stored = null;
  /** @internal */ styleId = 0;

  constructor(/** @internal */ readonly owner: Row, readonly col: number) {}

  get worksheet(): Worksheet { return this.owner.worksheet; }
  get workbook(): Workbook { return this.owner.worksheet.workbook; }
  get row(): number { return this.owner.number; }
  /** A1 address, e.g. "C5". */
  get address(): string { return columnLetter(this.col) + this.owner.number; }
  get fullAddress(): { sheetName: string; address: string; row: number; col: number } {
    return { sheetName: this.worksheet.name, address: this.address, row: this.row, col: this.col };
  }

  // ---- Merges ---------------------------------------------------------------

  private get merge(): Range | undefined {
    const { merges } = this.worksheet.content;
    return merges.size ? merges.at(this.row, this.col) : undefined;
  }
  get isMerged(): boolean { return this.merge !== undefined; }
  /** The top-left cell of the merged block this cell is in, or the cell itself. */
  get master(): Cell {
    const merge = this.merge;
    return !merge || (merge.top === this.row && merge.left === this.col) ? this : this.worksheet.getCell(merge.top, merge.left);
  }
  isMergedTo(master: Cell): boolean { return this.isMerged && this.master === master; }

  // ---- Value ----------------------------------------------------------------

  get type(): ValueType {
    if (this.master !== this) return ValueType.Merge;
    return typeOf(this.stored);
  }
  /** The type of what the cell shows: a formula's result rather than "formula". */
  get effectiveType(): ValueType {
    const { stored } = this.master;
    return typeOf(stored instanceof FormulaValue ? stored.result : stored);
  }

  /** The cell's value. Cells covered by a merge share the value of its top-left cell. */
  get value(): CellValue {
    const { stored } = this;
    if (stored === null || typeof stored !== 'object') return stored === null && this.isMerged ? this.coveredValue() : stored;
    if (!(stored instanceof FormulaValue)) return publicValue(stored);
    const { source, array, dynamic, result } = stored;
    // A what-if table: Excel works out the value, there is no formula to show.
    if (source === '') return publicValue(result);
    const cached = result === null ? {} : { result: publicValue(result) as FormulaResult };
    if (typeof source === 'string') {
      return array === undefined ? { formula: source, ...cached } : { formula: source, shareType: 'array', ref: array, ...(dynamic ? { dynamic } : {}), ...cached };
    }
    if (source.row === this.row && source.col === this.col) return { formula: source.text, shareType: 'shared', ...cached };
    return { sharedFormula: encodeAddress(source.row, source.col), formula: stored.textAt(this.row, this.col), ...cached };
  }
  private coveredValue(): CellValue {
    const { master } = this;
    return master === this ? null : master.value;
  }

  set value(input: CellInput) {
    const { master } = this;
    if (master !== this) { master.value = input; return; }
    this.worksheet.content.releaseArrayAt(this, input);
    if (this.worksheet.restoreCsv) (this.worksheet.csvEdits ??= new Set()).add(this.address);
    this.setCachedValue(input);
  }

  /** @internal Populate an imported field or formula result without recording a user edit. */
  setCachedValue(input: CellInput): void {
    const { content, workbook } = this.worksheet;
    if (input && typeof input === 'object' && 'hyperlink' in input) {
      content.links.set(this, { target: input.hyperlink, ...(input.tooltip ? { tooltip: input.tooltip } : {}) });
      input = input.text;
    } else if (input === null || input === undefined) content.links.delete(this);
    content.cellMetadata.delete(this);
    content.edited = true;
    this.stored = this.store(input, workbook.properties.date1904 === true);
    if (this.stored instanceof FormulaValue && this.stored.array) content.trackArray(this.stored.array, this.stored.result !== null);
  }

  private store(input: Exclude<CellInput, { hyperlink: string }>, date1904: boolean): Stored {
    if (input === null || input === undefined) return null;
    if (typeof input !== 'object') {
      if (typeof input === 'number' && !Number.isFinite(input)) return NUMBER_ERROR;
      return typeof input === 'bigint' ? Number(input) : typeof input === 'number' || typeof input === 'boolean' ? input : String(input);
    }
    if (input instanceof Date) return Number.isNaN(input.getTime()) ? null : new DateValue(dateToSerial(input, date1904), date1904);
    if ('richText' in input) return freeze({ richText: input.richText.map((run) => ({ ...run })) });
    if ('error' in input) return freeze({ error: input.error });
    const result = 'result' in input && input.result !== undefined ? this.store(input.result, date1904) as PlainValue : null;
    if ('sharedFormula' in input) return new FormulaValue(this.shareFrom(input.sharedFormula, input.formula), result);
    if ('formula' in input) {
      const text = toFileFormula(input.formula);
      if (input.shareType === 'array') return new FormulaValue(text, result, input.ref ?? this.address, input.dynamic === true);
      return new FormulaValue(input.shareType === 'shared' ? { row: this.row, col: this.col, text } : text, result);
    }
    throw new TypeError(`Unsupported cell value at ${this.address}`);
  }

  /** Join the shared formula of another cell. */
  private shareFrom(address: string, expanded?: string): SharedFormula | string {
    const { row, col } = decodeAddress(address);
    const master = this.worksheet.findCell(row, col);
    if (!(master?.stored instanceof FormulaValue)) {
      // A streaming writer may already have flushed the master's row.
      if (expanded !== undefined) return toFileFormula(expanded);
      const shared = this.worksheet.flushedMasters?.get(placeKey(row, col));
      if (shared) return translateFormula(shared.text, this.row - row, this.col - col);
      throw new Error(`Shared formula at ${this.address} refers to ${address}, which has no formula`);
    }
    const { source } = master.stored;
    if (typeof source !== 'string') return source;
    const shared = { row, col, text: source };
    master.stored = master.stored.with({ source: shared });
    return shared;
  }

  /** The formula as it reads in this cell, without "=". */
  get formula(): string | undefined {
    const { stored, row, col } = this.master;
    return stored instanceof FormulaValue ? stored.textAt(row, col) : undefined;
  }
  /** The formula's last known result. Setting it leaves the formula as it is. */
  get result(): FormulaResult | undefined {
    const { stored } = this.master;
    return stored instanceof FormulaValue && stored.result !== null ? publicValue(stored.result) as FormulaResult : undefined;
  }
  set result(result: FormulaResult | undefined) {
    const { master } = this;
    if (master.stored instanceof FormulaValue) master.stored = master.stored.with({ result: this.store(result ?? null, this.workbook.properties.date1904 === true) as PlainValue });
  }
  /** The value as Excel shows it, number format applied. */
  get text(): string {
    return displayText(this.master.stored, this.numFmt);
  }
  toString(): string { return this.text; }

  // ---- Link -------------------------------------------------------------------

  /** Where the cell links to. Places in this workbook start with "#", e.g. "#Sheet2!A1". */
  get hyperlink(): string | undefined {
    return this.worksheet.content.links.get(this)?.target;
  }
  set hyperlink(target: string | undefined) {
    const { links } = this.worksheet.content;
    if (target) links.set(this, { ...links.get(this), target });
    else links.delete(this);
  }
  get isHyperlink(): boolean { return this.hyperlink !== undefined; }
  get tooltip(): string | undefined {
    return this.worksheet.content.links.get(this)?.tooltip;
  }

  // ---- Note, names, validation --------------------------------------------------

  /** The cell's note. Assign text or a full note; undefined removes it. */
  get note(): CellNote | undefined {
    return this.worksheet.content.notes.get(this);
  }
  set note(note: string | Partial<CellNote> | undefined) {
    const { notes, threads } = this.worksheet.content;
    // Excel would go on showing the conversation, to which the old note was only a stand-in.
    if (threads.delete(this)) notes.set(this, undefined);
    notes.set(this, note);
  }

  /** Names given to exactly this cell or a range that covers it. */
  get names(): string[] {
    return this.workbook.definedNames.namesAt(this.worksheet, this.row, this.col);
  }
  set names(names: string[]) {
    this.removeAllNames();
    for (const name of names) this.addName(name);
  }
  get name(): string | undefined { return this.names[0]; }
  set name(name: string) { this.names = [name]; }
  addName(name: string): void { this.workbook.definedNames.add(this.worksheet.referenceTo(this), name); }
  removeName(name: string): void { this.workbook.definedNames.remove(this.worksheet.referenceTo(this), name); }
  removeAllNames(): void { for (const name of this.names) this.removeName(name); }

  get dataValidation(): DataValidation | undefined {
    return this.worksheet.dataValidations.find(this.address);
  }
  set dataValidation(rule: DataValidation | undefined) {
    if (rule) this.worksheet.dataValidations.add(this.address, rule);
    else this.worksheet.dataValidations.remove(this.address);
  }

  // ---- Style --------------------------------------------------------------------

  get style(): CellStyle { return this.workbook.styles.get(this.styleId); }
  set style(style: CellStyle | undefined) { this.styleId = this.workbook.styles.add(style); }
  get numFmt(): CellStyle['numFmt'] { return this.style.numFmt; }
  set numFmt(numFmt: CellStyle['numFmt']) { this.style = { ...this.style, numFmt }; }
  get font(): CellStyle['font'] { return this.style.font; }
  set font(font: CellStyle['font']) { this.style = { ...this.style, font }; }
  get fill(): CellStyle['fill'] { return this.style.fill; }
  set fill(fill: CellStyle['fill']) { this.style = { ...this.style, fill }; }
  get border(): CellStyle['border'] { return this.style.border; }
  set border(border: CellStyle['border']) { this.style = { ...this.style, border }; }
  get alignment(): CellStyle['alignment'] { return this.style.alignment; }
  set alignment(alignment: CellStyle['alignment']) { this.style = { ...this.style, alignment }; }
  get protection(): CellStyle['protection'] { return this.style.protection; }
  set protection(protection: CellStyle['protection']) { this.style = { ...this.style, protection }; }
}

function typeOf(stored: Stored): ValueType {
  switch (typeof stored) {
    case 'number': return ValueType.Number;
    case 'string': return ValueType.String;
    case 'boolean': return ValueType.Boolean;
  }
  if (stored === null) return ValueType.Null;
  if (stored instanceof DateValue) return ValueType.Date;
  if (stored instanceof FormulaValue) return ValueType.Formula;
  return typeof stored === 'object' && 'error' in stored ? ValueType.Error : ValueType.RichText;
}

/** Bulk writes only change a merged block through its top-left cell. */
export function setOwnValue(cell: Cell | undefined, value: CellInput): void {
  if (cell && cell.master === cell) cell.value = value;
}

type RowValues = readonly CellInput[] | { readonly [key: string]: CellInput };

export class Row {
  /** @internal Cells by column, starting at index 0 for column A. */ readonly cells: Array<Cell | undefined> = [];
  /** @internal */ styleId = 0;
  /** @internal The height was chosen by someone, not fitted by Excel. */ customHeight = false;
  /** @internal Row settings this package has no name for. */ attrs: Readonly<Record<string, string>> | undefined;
  private points: number | undefined;
  hidden = false;
  outlineLevel = 0;
  /** The group this row sums up is folded away. */
  collapsed = false;

  constructor(readonly worksheet: Worksheet, /** @internal */ public index: number) {}

  /** 1-based row number. */
  get number(): number { return this.index; }

  /** Height in points; undefined follows the sheet's default. */
  get height(): number | undefined { return this.points; }
  set height(points: number | undefined) {
    this.points = points;
    this.customHeight = points !== undefined;
  }
  /** @internal */
  load(points: number | undefined, custom: boolean): void {
    this.points = points;
    this.customHeight = custom;
  }

  private columnOf(key: number | string): number {
    if (typeof key === 'number') return key;
    const { content } = this.worksheet;
    return content.columnKeys.get(key) ?? columnNumber(key);
  }

  getCell(column: number | string): Cell {
    const col = this.columnOf(column);
    if (!(col >= 1 && col <= MAX_COLUMN)) throw new RangeError(`Column out of range: ${column}`);
    const existing = this.cells[col - 1];
    if (existing) return existing;
    const cell = new Cell(this, col);
    const { content } = this.worksheet;
    cell.styleId = this.styleIdAt(col);
    this.cells[col - 1] = cell;
    if (col > content.width) content.width = col;
    return cell;
  }
  /** @internal The look of a cell, or the one it would get from the row and the column. */
  styleIdAt(col: number): number {
    return this.cells[col - 1]?.styleId ?? this.defaultStyleIdAt(col);
  }
  /** @internal The style inherited from this row and column. */
  defaultStyleIdAt(col: number): number {
    const { content, workbook: { styles } } = this.worksheet;
    const columnStyle = content.columns.at(col)?.styleId ?? 0;
    return this.styleId && columnStyle && this.styleId !== columnStyle ? styles.add({ ...styles.get(columnStyle), ...styles.get(this.styleId) }) : this.styleId || columnStyle;
  }
  /** The cell if the row has one; never creates it. */
  findCell(column: number | string): Cell | undefined {
    return this.cells[this.columnOf(column) - 1];
  }

  /** Column number of the last cell. */
  get cellCount(): number { return this.cells.length; }
  /** Cells that hold a value. */
  get actualCellCount(): number {
    let count = 0;
    this.eachCell(() => { count++; });
    return count;
  }
  /** @internal It has no cells and nobody gave it a look. */
  get isBlank(): boolean {
    return !this.cells.length && !this.styleId && !this.customHeight && !this.hidden && !this.outlineLevel && !this.collapsed && !this.attrs;
  }
  get hasValues(): boolean { return this.cells.some((cell) => cell && cell.type !== ValueType.Null); }

  eachCell(callback: (cell: Cell, column: number) => void): void;
  eachCell(options: { includeEmpty?: boolean }, callback: (cell: Cell, column: number) => void): void;
  eachCell(options: { includeEmpty?: boolean } | ((cell: Cell, column: number) => void), callback?: (cell: Cell, column: number) => void): void {
    const visit = typeof options === 'function' ? options : callback;
    const all = typeof options === 'object' && options.includeEmpty === true;
    for (let i = 0; i < this.cells.length; i++) {
      const cell = all ? this.getCell(i + 1) : this.cells[i];
      if (cell && (all || cell.stored !== null || cell.type !== ValueType.Null)) visit?.(cell, i + 1);
    }
  }

  /** Values by column number, so index 0 is empty. */
  get values(): CellValue[] {
    const out: CellValue[] = [];
    for (const cell of this.cells) if (cell && cell.type !== ValueType.Null) out[cell.col] = cell.value;
    return out;
  }
  /** Takes a list from column A on, a list whose index 0 is empty, or an object by column key. */
  set values(values: RowValues | undefined | null) {
    // A new row may supply the initial results of an array started in a previous row.
    const initial = !this.cells.length && !this.worksheet.part && !this.worksheet.restoreCsv;
    for (const cell of this.cells) setOwnValue(cell, null);
    if (!values) return;
    if (Array.isArray(values)) {
      const from = 0 in values ? 1 : 0;
      values.forEach((value, i) => {
        if (value === undefined) return;
        const cell = this.getCell(i + from);
        if (initial && cell.master === cell) cell.setCachedValue(value);
        else setOwnValue(cell, value);
      });
      return;
    }
    const keyed = values as { readonly [key: string]: CellInput };
    for (const [key, column] of this.worksheet.content.columnKeys) if (keyed[key] !== undefined) setOwnValue(this.getCell(column), keyed[key]);
  }

  /** Remove cells from a column on, closing the gap, and put values in their place. Only this row moves. */
  splice(start: number, count: number, ...insert: CellInput[]): void {
    if (!count && !insert.length) return;
    const { links, notes, threads, cellMetadata, merges } = this.worksheet.content;
    const delta = insert.length - count;
    const ranges = merges.list.flatMap(range => {
      if (range.top > this.number || range.bottom < this.number || range.right < start || (!delta && range.left >= start + count)) return [range];
      if (range.top !== range.bottom || range.left < start || (range.left < start + count && range.right >= start + count)) {
        throw new Error('Cannot splice part of a merged block');
      }
      if (range.right < start + count) return [];
      if (range.right + delta > MAX_COLUMN) throw new RangeError('Splice would push a merge off the sheet');
      return [{ ...range, left: range.left + delta, right: range.right + delta }];
    });
    this.worksheet.materializeCsv();
    if (Math.max(start + insert.length - 1, this.cells.length + delta) > MAX_COLUMN) throw new RangeError('Splice would push cells off the sheet');
    if (merges.size) merges.replace(ranges);
    const besides = [links, notes.cells, threads, cellMetadata] as const;
    const moved = this.cells.slice(start - 1);
    const kept = moved.slice(count).map((cell) => cell && { cell, stored: cell.stored, styleId: cell.styleId, besides: besides.map((map) => map.get(cell)) });
    for (const cell of moved) if (cell) for (const map of besides) map.delete(cell);
    this.cells.length = Math.min(this.cells.length, start - 1);
    insert.forEach((value, i) => { setOwnValue(this.getCell(start + i), value); });
    kept.forEach((from, i) => {
      if (!from) return;
      const cell = this.getCell(start + insert.length + i);
      if (cell.master !== cell) return;
      [cell.stored, cell.styleId] = [from.stored, from.styleId];
      besides.forEach((map, at) => { if (from.besides[at] !== undefined) (map as Map<Cell, unknown>).set(cell, from.besides[at]); });
    });
  }

  /** Start a new printed page after this row. */
  addPageBreak(firstColumn?: number, lastColumn?: number): void {
    const breaks = this.worksheet.rowBreaks;
    const max = lastColumn ? lastColumn - 1 : MAX_COLUMN - 1;
    breaks.push({ id: this.index, max, man: 1, ...(firstColumn ? { min: firstColumn - 1 } : {}) });
  }

  get style(): CellStyle { return this.worksheet.workbook.styles.get(this.styleId); }
  /** Applies to the row's cells, those it has and those it gets later. */
  set style(style: CellStyle | undefined) {
    this.styleId = this.worksheet.workbook.styles.add(style);
    for (const cell of this.cells) if (cell) cell.styleId = this.styleId;
  }
  private restyle(change: CellStyle): void {
    const { styles } = this.worksheet.workbook;
    this.styleId = styles.add({ ...this.style, ...change });
    for (const cell of this.cells) if (cell) cell.style = { ...cell.style, ...change };
  }
  get numFmt(): CellStyle['numFmt'] { return this.style.numFmt; }
  set numFmt(numFmt: CellStyle['numFmt']) { this.restyle({ numFmt }); }
  get font(): CellStyle['font'] { return this.style.font; }
  set font(font: CellStyle['font']) { this.restyle({ font }); }
  get fill(): CellStyle['fill'] { return this.style.fill; }
  set fill(fill: CellStyle['fill']) { this.restyle({ fill }); }
  get border(): CellStyle['border'] { return this.style.border; }
  set border(border: CellStyle['border']) { this.restyle({ border }); }
  get alignment(): CellStyle['alignment'] { return this.style.alignment; }
  set alignment(alignment: CellStyle['alignment']) { this.restyle({ alignment }); }
  get protection(): CellStyle['protection'] { return this.style.protection; }
  set protection(protection: CellStyle['protection']) { this.restyle({ protection }); }
}

/** What a run of columns has in common. */
export interface ColumnFormat {
  width?: number;
  styleId?: number;
  hidden?: boolean;
  outlineLevel?: number;
  collapsed?: boolean;
  /** The width was chosen by someone. */
  custom?: boolean;
  bestFit?: boolean;
}
interface ColumnRun extends ColumnFormat { min: number; max: number }

/** Column settings as runs, the way files store them: "columns K to XFD are gray" is one entry, not 16,374. */
export class ColumnRuns {
  runs: ColumnRun[] = [];

  at(column: number): ColumnFormat | undefined {
    for (const run of this.runs) {
      if (run.max >= column) return run.min <= column ? run : undefined;
    }
    return undefined;
  }

  set(column: number, change: ColumnFormat): void {
    const index = this.runs.findIndex((run) => run.max >= column);
    const run = this.runs[index];
    if (!run || run.min > column) {
      this.runs.splice(index < 0 ? this.runs.length : index, 0, { min: column, max: column, ...change });
      return;
    }
    this.runs.splice(index, 1,
      ...(run.min < column ? [{ ...run, max: column - 1 }] : []),
      { ...run, ...change, min: column, max: column },
      ...(run.max > column ? [{ ...run, min: column + 1 }] : []));
  }

  /** Highest column with settings of its own, not counting a run that only fills up the rest of the sheet. */
  get last(): number {
    const run = this.runs[this.runs.length - 1];
    return !run ? 0 : run.max < MAX_COLUMN ? run.max : run.min - 1;
  }
}

/** What `worksheet.columns` takes. */
export interface ColumnDefinition {
  header?: string | string[];
  /** Name to use for this column in row objects and `getColumn`. */
  key?: string;
  /** Width in characters. */
  width?: number;
  hidden?: boolean;
  outlineLevel?: number;
  style?: CellStyle;
}

export class Column {
  constructor(readonly worksheet: Worksheet, readonly number: number) {}

  private get content(): SheetContent { return this.worksheet.content; }
  private get format(): ColumnFormat | undefined { return this.content.columns.at(this.number); }

  get letter(): string { return columnLetter(this.number); }

  get width(): number | undefined { return this.format?.width; }
  set width(width: number | undefined) { this.content.columns.set(this.number, { width, custom: width !== undefined }); }
  get isCustomWidth(): boolean { return this.width !== undefined; }
  get hidden(): boolean { return this.format?.hidden === true; }
  set hidden(hidden: boolean) { this.content.columns.set(this.number, { hidden }); }
  get outlineLevel(): number { return this.format?.outlineLevel ?? 0; }
  set outlineLevel(outlineLevel: number) { this.content.columns.set(this.number, { outlineLevel }); }
  get collapsed(): boolean { return this.format?.collapsed === true; }
  set collapsed(collapsed: boolean) { this.content.columns.set(this.number, { collapsed }); }

  get key(): string | undefined {
    for (const [key, column] of this.content.columnKeys) if (column === this.number) return key;
    return undefined;
  }
  set key(key: string | undefined) {
    const old = this.key;
    if (old !== undefined) this.content.columnKeys.delete(old);
    if (key !== undefined) this.content.columnKeys.set(key, this.number);
  }

  /** Text at the top of the column. A list fills one row each. */
  get header(): string | string[] | undefined { return this.content.columnHeaders.get(this.number); }
  set header(header: string | string[] | undefined) {
    if (header === undefined) { this.content.columnHeaders.delete(this.number); return; }
    this.content.columnHeaders.set(this.number, header);
    this.headers.forEach((text, i) => { this.worksheet.getCell(i + 1, this.number).value = text; });
  }
  get headers(): string[] {
    const { header } = this;
    return header === undefined ? [] : Array.isArray(header) ? header : [header];
  }

  /** @internal */
  define({ header, key, width, hidden, outlineLevel, style }: ColumnDefinition): void {
    this.key = key;
    this.content.columns.set(this.number, { width, custom: width !== undefined, hidden, outlineLevel, styleId: this.worksheet.workbook.styles.add(style) });
    this.header = header;
  }

  eachCell(callback: (cell: Cell, row: number) => void): void;
  eachCell(options: { includeEmpty?: boolean }, callback: (cell: Cell, row: number) => void): void;
  eachCell(options: { includeEmpty?: boolean } | ((cell: Cell, row: number) => void), callback?: (cell: Cell, row: number) => void): void {
    const visit = typeof options === 'function' ? options : callback;
    const all = typeof options === 'object' && options.includeEmpty === true;
    this.worksheet.eachRow({ includeEmpty: all }, (row) => {
      const cell = all ? row.getCell(this.number) : row.findCell(this.number);
      if (cell && (all || cell.type !== ValueType.Null)) visit?.(cell, row.number);
    });
  }

  /** Values by row number, so index 0 is empty. */
  get values(): CellValue[] {
    const out: CellValue[] = [];
    this.eachCell((cell, row) => { out[row] = cell.value; });
    return out;
  }
  set values(values: readonly CellInput[]) {
    const from = 0 in values ? 1 : 0;
    values.forEach((value, i) => { setOwnValue(this.worksheet.getCell(i + from, this.number), value); });
  }

  get style(): CellStyle { return this.worksheet.workbook.styles.get(this.format?.styleId ?? 0); }
  /** The look of cells added later. Set `font`, `fill` and so on to change those already there too. */
  set style(style: CellStyle | undefined) {
    this.content.columns.set(this.number, { styleId: this.worksheet.workbook.styles.add(style) });
  }
  private restyle(change: CellStyle): void {
    this.style = { ...this.style, ...change };
    this.worksheet.eachRow((row) => {
      const cell = row.findCell(this.number);
      if (cell) cell.style = { ...cell.style, ...change };
    });
  }
  get numFmt(): CellStyle['numFmt'] { return this.style.numFmt; }
  set numFmt(numFmt: CellStyle['numFmt']) { this.restyle({ numFmt }); }
  get font(): CellStyle['font'] { return this.style.font; }
  set font(font: CellStyle['font']) { this.restyle({ font }); }
  get fill(): CellStyle['fill'] { return this.style.fill; }
  set fill(fill: CellStyle['fill']) { this.restyle({ fill }); }
  get border(): CellStyle['border'] { return this.style.border; }
  set border(border: CellStyle['border']) { this.restyle({ border }); }
  get alignment(): CellStyle['alignment'] { return this.style.alignment; }
  set alignment(alignment: CellStyle['alignment']) { this.restyle({ alignment }); }
  get protection(): CellStyle['protection'] { return this.style.protection; }
  set protection(protection: CellStyle['protection']) { this.restyle({ protection }); }
}

