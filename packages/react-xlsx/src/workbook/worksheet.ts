// One sheet. It costs next to nothing until something asks for its cells or
// settings; then it is read, and from then on saved from here.

import { absoluteReference } from './definedNames';
import { columnNumber, contains, decodeRange, encodeRange, MAX_ROW, parseAddress, toRange, type Range, type RangeInput } from './address';
import { Column, FormulaValue, setOwnValue, type Cell, type ColumnDefinition, type Row, type SharedFormula, type Stored } from './cells';
import { placeKey, } from './references';
import { SheetContent, type DataValidations } from './sheetContent';
import { runInTurns, runThrough, type Steps } from './steps';
import { applyMove, hasRoom, type Move } from './structure';
import { Table, type TableDefinition } from './tables';
import { toFileFormula } from '../formulaReferences';
import type { WorksheetChart } from './drawing';
import {
  ValueType, type CellInput, type CellValue, type ColorValue, type ConditionalFormatting, type FormulaResult, type HeaderFooter, type ImageRange, type PageBreak, type PageSetup,
  type WorksheetImage, type WorksheetProperties, type WorksheetProtection, type WorksheetProtectionOptions, type WorksheetState, type WorksheetView,
} from './types';
import type { DefinedName } from './definedNames';
import type { Workbook } from './workbook';
import { kids, type XmlElement } from './xml';

type RangeArguments = [RangeInput] | [string, string] | [number, number, number, number];
/** Most cells that merging makes, where there were none. */
const STYLED_BLOCK = 100_000;

export type RowInput = readonly CellInput[] | { readonly [key: string]: CellInput };
/** Where a new row takes its look from. */
export type RowStyleSource = 'none' | 'above' | 'below';

export class Worksheet {
  state: WorksheetState = 'visible';
  /** Size of the CSV file this sheet has only a part of, because of the limits given to `readCsv`. */
  fullSize: { rowCount: number; columnCount: number } | undefined;
  /** @internal Fill fields omitted by CSV load limits. */
  restoreCsv?: (copy: Worksheet) => void;
  /** @internal Read an omitted field at zero-based coordinates for calculation. */
  csvCell?: (row: number, column: number) => Stored | undefined;
  /** @internal Only shared masters need to outlive their streamed rows. */
  flushedMasters?: Map<number, SharedFormula>;
  /** @internal Explicit assignments, including clears, made before the rest of a CSV is read. */
  csvEdits?: Set<string>;
  /** @internal Omitted fields still have their original coordinates until the first edit that moves them. */
  materializeCsv(): void {
    if (!this.restoreCsv) return;
    this.restoreCsv(this);
    this.restoreCsv = undefined;
    this.csvCell = undefined;
    this.csvEdits = undefined;
    this.fullSize = undefined;
  }
  /** @internal Print areas and the like that Excel keeps as names of the sheet, as the file has them. */ builtInNames: DefinedName[] = [];
  /** @internal How many of the workbook's moves the sheet knew when it was made or last read. */ movesSeen = 0;
  /** @internal */ opened: SheetContent | undefined;

  /** @internal Use `workbook.addWorksheet`. */
  constructor(readonly workbook: Workbook, readonly id: number, private title: string, /** @internal The sheet's place in the source file. */ readonly part?: string) {}

  private reading: { content: SheetContent; steps: Steps | undefined } | undefined;
  /** What is wrong with a damaged sheet, so that finding out takes time only once. */
  private damage: { error: unknown } | undefined;

  /** @internal Everything on the sheet, read on first use. */
  get content(): SheetContent {
    return this.opened ?? runThrough(this.readSteps());
  }
  /**
   * Read the sheet from its file, bit by bit, so that a page stays responsive.
   * Without this a sheet is read in one go when something first uses it.
   */
  async load(signal?: AbortSignal): Promise<void> {
    await runInTurns(this.readSteps(), signal);
  }
  /** @internal The same in steps, which can be shared by all that want the sheet. */
  *readSteps(): Steps<SheetContent> {
    while (!this.opened) {
      this.readOn();
      if (!this.opened) yield;
    }
    return this.opened;
  }
  /** @internal The sheet as the file has it, to read it without opening it here: a sheet that isn't open is saved as it is. */
  twin(workbook = this.workbook): Worksheet {
    const twin = new Worksheet(workbook, this.id, this.title, this.part);
    twin.movesSeen = this.movesSeen;
    twin.damage = this.damage;
    return twin;
  }
  /** @internal Open the sheet with what its twin has read already. */
  openAs(twin: Worksheet): void {
    if (this.opened || !twin.opened) return;
    this.opened = twin.opened.copyTo(this);
    this.reading = undefined;
    this.caughtUp(twin.movesSeen);
  }
  /** Read some more. `opened` is only set once all of it is in. */
  private readOn(): void {
    if (this.damage) throw this.damage.error;
    if (!this.reading) {
      const content = new SheetContent(this);
      this.reading = { content, steps: this.workbook.source?.read(content) };
    }
    const { content, steps } = this.reading;
    // Known while it is being read: a note on an empty cell makes that cell.
    this.opened = content;
    let more = true;
    try {
      more = steps?.next().done === false;
      if (!more) for (const move of this.workbook.moves.slice(this.movesSeen)) applyMove(content, move);
    } catch (error) {
      this.reading = undefined;
      this.opened = undefined;
      this.damage = { error };
      throw error;
    }
    if (more) { this.opened = undefined; return; }
    this.reading = undefined;
    this.caughtUp(this.workbook.moves.length);
  }
  private caughtUp(count: number): void {
    this.movesSeen = count;
    if (count && !this.workbook.source?.hasMoveParts && this.workbook.worksheets.every(sheet => sheet.opened)) {
      this.workbook.clearMoves();
    }
  }

  get name(): string { return this.title; }
  /** Renaming updates every formula, name and rule that mentions the sheet. */
  set name(name: string) {
    if (name === this.title) return;
    this.workbook.checkName(name, this);
    const from = this.title;
    this.title = name;
    this.workbook.move({ kind: 'rename', sheetId: this.id, sheet: from, to: name });
  }
  /** @internal */
  referenceTo(at: { row: number; col: number }): string {
    return absoluteReference(this.title, { top: at.row, bottom: at.row, left: at.col, right: at.col });
  }

  // ---- Settings ---------------------------------------------------------------

  /** The tab's color, without reading the rest of the sheet. */
  get tabColor(): ColorValue | undefined {
    return this.opened ? this.opened.properties.tabColor : this.workbook.peekTabColor(this);
  }
  get properties(): WorksheetProperties { return this.content.properties; }
  set properties(properties: WorksheetProperties) { this.content.properties = properties; }
  get views(): WorksheetView[] { return this.content.views; }
  set views(views: WorksheetView[]) { this.content.views = views; }
  get pageSetup(): PageSetup { return this.content.pageSetup; }
  set pageSetup(pageSetup: PageSetup) { this.content.pageSetup = pageSetup; }
  get headerFooter(): HeaderFooter { return this.content.headerFooter; }
  set headerFooter(headerFooter: HeaderFooter) { this.content.headerFooter = headerFooter; }
  get rowBreaks(): PageBreak[] { return this.content.rowBreaks; }
  set rowBreaks(breaks: PageBreak[]) { this.content.rowBreaks = breaks; }
  get columnBreaks(): PageBreak[] { return this.content.columnBreaks; }
  set columnBreaks(breaks: PageBreak[]) { this.content.columnBreaks = breaks; }

  get protection(): WorksheetProtection | undefined { return this.content.protection; }
  /** Lock the sheet. Without options people can only select cells. */
  async protect(password?: string, options?: WorksheetProtectionOptions): Promise<void> {
    const { protectionFor } = await import('./protection');
    this.content.protection = protectionFor(password, options);
  }
  unprotect(): void { this.content.protection = undefined; }

  /** The range with filter buttons, e.g. `A1:D1`. */
  get autoFilter(): string | undefined { return this.content.autoFilter; }
  set autoFilter(range: RangeInput | undefined) {
    const text = range === undefined ? undefined : encodeRange(toRange([range]));
    const { content } = this;
    // Criteria belong to the columns they were picked for.
    if (text === undefined || !content.autoFilter || decodeRange(text).left !== decodeRange(content.autoFilter).left) content.filterNode = undefined;
    content.autoFilter = text;
  }
  /** @internal Ranges, headers included, with a filter that is on. The rows it hides are like others in a file. */
  get filteredRanges(): Range[] {
    const { autoFilter, filterNode, tables } = this.content;
    const isOn = (filter: XmlElement | undefined) => kids(filter, 'filterColumn').some((column) => kids(column).length > 0);
    return [...(autoFilter && isOn(filterNode) ? [toRange([autoFilter])] : []), ...tables.filter((table) => isOn(table.filterNode)).map(({ range }) => range)];
  }

  // ---- Rows ---------------------------------------------------------------------

  /** Number of the last row with a cell, a format or a merge. */
  get rowCount(): number { return Math.max(this.content.rows.last, this.content.merges.end.row); }
  /** Rows that hold a value. */
  get actualRowCount(): number {
    return this.content.rows.list().reduce((count, row) => count + (row.hasValues ? 1 : 0), 0);
  }
  get lastRow(): Row | undefined { return this.rowCount ? this.getRow(this.rowCount) : undefined; }

  getRow(number: number): Row { return this.content.row(number); }
  /** The row if the sheet has it; never creates it. */
  findRow(number: number): Row | undefined { return this.content.rows.get(number); }
  getRows(start: number, length: number): Row[] {
    return Array.from({ length: Math.max(0, length) }, (_, i) => this.getRow(start + i));
  }
  findRows(start: number, length: number): Array<Row | undefined> {
    return Array.from({ length: Math.max(0, length) }, (_, i) => this.findRow(start + i));
  }

  eachRow(callback: (row: Row, number: number) => void): void;
  eachRow(options: { includeEmpty?: boolean }, callback: (row: Row, number: number) => void): void;
  eachRow(options: { includeEmpty?: boolean } | ((row: Row, number: number) => void), callback?: (row: Row, number: number) => void): void {
    const visit = typeof options === 'function' ? options : callback;
    if (typeof options === 'object' && options.includeEmpty) {
      for (let n = 1, last = this.rowCount; n <= last; n++) visit?.(this.getRow(n), n);
      return;
    }
    // A copy, since the callback may add rows.
    for (const row of [...this.content.rows.list()]) if (row.hasValues) visit?.(row, row.number);
  }

  /** Values by row number, each row by column number. */
  getSheetValues(): CellValue[][] {
    const out: CellValue[][] = [];
    this.eachRow((row, number) => { out[number] = row.values; });
    return out;
  }

  /** Add a row below the last one. */
  addRow(values: RowInput, style: RowStyleSource = 'none'): Row {
    this.materializeCsv();
    const row = this.getRow(this.rowCount + 1);
    row.values = values;
    this.takeStyle(row, style);
    return row;
  }
  addRows(rows: readonly RowInput[], style: RowStyleSource = 'none'): Row[] {
    return rows.map((values) => this.addRow(values, style));
  }
  /** Put a row in at `position` and move what is there down. */
  insertRow(position: number, values: RowInput, style: RowStyleSource = 'none'): Row {
    return this.insertRows(position, [values], style)[0] as Row;
  }
  insertRows(position: number, rows: readonly RowInput[], style: RowStyleSource = 'none'): Row[] {
    this.shift('row', position, rows.length);
    // `below` is the row that had this position, now under the new ones.
    const source = style === 'none' ? undefined : this.findRow(style === 'above' ? position - 1 : position + rows.length);
    return rows.map((values, i) => {
      const row = this.getRow(position + i);
      row.values = values;
      if (source) copyLook(source, row);
      return row;
    });
  }
  private takeStyle(row: Row, style: RowStyleSource): void {
    const source = style === 'none' ? undefined : this.findRow(style === 'above' ? row.number - 1 : row.number + 1);
    if (source) copyLook(source, row);
  }

  /** Delete rows. Formulas, merges, rules, charts and names follow, as in Excel. */
  deleteRows(start: number, count = 1): void { this.shift('row', start, -count); }
  /** Replace `count` rows by others. What is below moves up or down to fit. */
  spliceRows(start: number, count: number, ...insert: RowInput[]): void {
    this.materializeCsv();
    const reused = Math.min(count, insert.length);
    if (count > reused) this.shift('row', start + reused, reused - count);
    else if (insert.length > reused) this.shift('row', start + reused, insert.length - reused);
    insert.forEach((values, i) => { this.getRow(start + i).values = values; });
  }

  /** Copy a row `count` times below itself, over what is there or (with `insert`) in new rows. */
  duplicateRow(number: number, count = 1, insert = false): void {
    if (!Number.isInteger(number) || number < 1 || !Number.isInteger(count) || count < 0 || number + count > MAX_ROW) {
      throw new RangeError('Invalid row duplication range');
    }
    if (!count) return;
    this.materializeCsv();
    if (insert) this.shift('row', number + 1, count);
    const source = this.getRow(number);
    const merges = this.content.merges.list.filter((range) => range.top === number && range.bottom === number);
    for (let i = 1; i <= count; i++) {
      const row = this.getRow(number + i);
      row.values = [];
      copyLook(source, row);
      for (const from of source.cells) {
        if (!from) continue;
        const to = row.getCell(from.col);
        if (to.master !== to) continue;
        const { stored } = from;
        to.stored = stored instanceof FormulaValue ? stored.copyTo(from, to) : stored;
        to.styleId = from.styleId;
      }
      for (const range of merges) if (!this.content.merges.crosses({ ...range, top: number + i, bottom: number + i })) this.content.merges.add({ ...range, top: number + i, bottom: number + i });
    }
  }

  // ---- Columns --------------------------------------------------------------------

  /** Number of the last column with a cell or a merge. */
  get columnCount(): number { return Math.max(this.content.width, this.content.merges.end.col); }
  /** Columns that hold a value. */
  get actualColumnCount(): number {
    const used = new Set<number>();
    this.eachRow((row) => row.eachCell((_, column) => { used.add(column); }));
    return used.size;
  }
  get lastColumn(): Column | undefined { return this.columnCount ? this.getColumn(this.columnCount) : undefined; }

  /** By number, letter, or the key it was given. */
  getColumn(column: number | string): Column {
    const number = typeof column === 'number' ? column : this.content.columnKeys.get(column) ?? columnNumber(column);
    if (!(number >= 1)) throw new RangeError(`No column ${column}`);
    return new Column(this, number);
  }
  get columns(): Column[] {
    return Array.from({ length: Math.max(this.columnCount, this.content.columns.last) }, (_, i) => this.getColumn(i + 1));
  }
  /** Describe the columns from A on: header, key, width and look. */
  set columns(columns: readonly ColumnDefinition[]) {
    const { content } = this;
    content.columnKeys.clear();
    content.columnHeaders.clear();
    content.columns.runs = [];
    columns.forEach((column, i) => { this.getColumn(i + 1).define(column); });
  }

  insertColumns(position: number, count = 1): void { this.shift('col', position, count); }
  deleteColumns(start: number, count = 1): void { this.shift('col', start, -count); }
  /** Replace `count` columns by others, each a list of values from row 1 on. */
  spliceColumns(start: number, count: number, ...insert: Array<readonly CellInput[]>): void {
    this.materializeCsv();
    const reused = Math.min(count, insert.length);
    if (count > reused) this.shift('col', start + reused, reused - count);
    else if (insert.length > reused) this.shift('col', start + reused, insert.length - reused);
    insert.forEach((values, i) => {
      for (const row of this.content.rows.list()) setOwnValue(row.findCell(start + i), null);
      values.forEach((value, r) => { setOwnValue(this.getCell(r + 1, start + i), value); });
    });
  }

  /** @internal */
  hasRoom(axis: 'row' | 'col', count: number): boolean { return hasRoom(this.content, axis, count); }
  private shift(axis: 'row' | 'col', at: number, count: number): void {
    if (!count) return;
    if (!Number.isInteger(at) || !Number.isInteger(count) || at < 1) throw new RangeError(`Invalid position: ${at}`);
    this.materializeCsv();
    if (count > 0 && !this.hasRoom(axis, count)) throw new RangeError(`Inserting ${count} would push cells off the sheet`);
    this.workbook.move({ kind: 'shift', sheetId: this.id, sheet: this.title, axis, at, count });
  }
  /**
   * Let everything that names a cell name its new place: formulas on all
   * sheets, defined names, charts. For cells that were cut and pasted, whose
   * values have moved already.
   */
  followCells(cells: Iterable<{ from: { row: number; col: number }; to: { row: number; col: number } }>): void {
    const places = new Map([...cells].map(({ from, to }) => [placeKey(from.row, from.col), { row: to.row, col: to.col }] as const));
    if (places.size) this.workbook.move({ kind: 'cells', sheetId: this.id, sheet: this.title, places });
  }
  /** @internal */
  follow(move: Move): void {
    const { content } = this;
    applyMove(content, move);
    this.movesSeen = this.workbook.moves.length;
  }

  // ---- Cells ------------------------------------------------------------------------

  /** By address (`getCell('B2')`) or by row and column (`getCell(2, 'B')`, `getCell(2, 2)`). */
  getCell(row: number | string, column?: number | string): Cell {
    if (column !== undefined) return this.getRow(Number(row)).getCell(column);
    const at = parseAddress(String(row));
    if (!at) throw new Error(`Invalid cell address: ${row}`);
    return this.getRow(at.row).getCell(at.col);
  }
  /** The cell if the sheet has it; never creates it. */
  findCell(row: number | string, column?: number | string): Cell | undefined {
    if (column !== undefined) return this.findRow(Number(row))?.findCell(column);
    const at = parseAddress(String(row));
    return at && this.findRow(at.row)?.findCell(at.col);
  }

  /** The block of cells that hold a value, or undefined when there are none. */
  get dimensions(): Range | undefined {
    let out: Range | undefined;
    for (const row of this.content.rows.list()) for (const cell of row.cells) {
      if (!cell || cell.type === ValueType.Null) continue;
      if (!out) out = { top: row.number, bottom: row.number, left: cell.col, right: cell.col };
      else {
        out.bottom = row.number;
        if (cell.col < out.left) out.left = cell.col;
        if (cell.col > out.right) out.right = cell.col;
      }
    }
    return out;
  }

  /** Fill a range with one formula, moved to each cell. `results` are values by row, or a function giving them. */
  fillFormula(range: RangeInput, formula: string, results?: readonly FormulaResult[] | ReadonlyArray<readonly FormulaResult[]> | ((row: number, column: number) => FormulaResult | undefined), shareType: 'shared' | 'array' = 'shared'): void {
    const area = toRange([range]);
    const { top, left, bottom, right } = area;
    if (shareType === 'array') this.materializeCsv();
    const text = toFileFormula(formula);
    const source: SharedFormula = { row: top, col: left, text };
    const resultAt = (row: number, col: number): FormulaResult | undefined => {
      if (typeof results === 'function') return results(row, col);
      const line = results?.[bottom === top ? 0 : row - top];
      if (Array.isArray(line)) return line[col - left];
      return results?.[(row - top) * (right - left + 1) + col - left] as FormulaResult | undefined;
    };
    for (let row = top; row <= bottom; row++) for (let col = left; col <= right; col++) {
      const cell = this.getCell(row, col);
      const result = resultAt(row, col);
      if (shareType === 'array') {
        if (row === top && col === left) cell.value = { formula, shareType, ref: encodeRange(area), ...(result === undefined ? {} : { result }) };
        else if (cell.master === cell) cell.setCachedValue(result);
        continue;
      }
      // Set through the cell, so that dates and errors are stored as they should be.
      cell.value = { formula: text, ...(result === undefined ? {} : { result }) };
      if (cell.stored instanceof FormulaValue) cell.stored = cell.stored.with({ source });
    }
  }

  // ---- Merges -------------------------------------------------------------------------

  get hasMerges(): boolean { return this.content.merges.size > 0; }
  /** Merged blocks, e.g. `['A1:C1']`. */
  get merges(): string[] { return this.content.merges.list.map(encodeRange); }
  /** Merge a block into its top-left cell, whose value and look it takes. */
  mergeCells(...range: RangeArguments): void {
    const area = toRange(range);
    const { merges } = this.content;
    if (area.top === area.bottom && area.left === area.right) return;
    if (merges.crosses(area)) throw new Error(`Cannot merge ${encodeRange(area)}: part of it is already merged`);
    this.materializeCsv();
    const master = this.getCell(area.top, area.left);
    // Borders are drawn from the cells of the block, so each has the look. A block can also be a whole sheet, with billions of them.
    if (master.styleId && (area.bottom - area.top + 1) * (area.right - area.left + 1) <= STYLED_BLOCK) {
      for (let r = area.top; r <= area.bottom; r++) for (let c = area.left; c <= area.right; c++) this.getCell(r, c);
    }
    for (const { cells } of this.content.rows.within(area.top, area.bottom)) {
      for (const cell of cells.slice(area.left - 1, area.right)) {
        if (!cell || cell === master) continue;
        cell.value = null;
        cell.styleId = master.styleId;
      }
    }
    merges.add(area);
  }
  /** Take apart every merged block that touches the range. */
  unMergeCells(...range: RangeArguments): void {
    this.content.merges.removeCrossing(toRange(range));
  }

  // ---- Rules -----------------------------------------------------------------------------

  get dataValidations(): DataValidations { return this.content.validations; }
  get conditionalFormattings(): ConditionalFormatting[] { return this.content.conditionalFormattings; }
  set conditionalFormattings(formats: ConditionalFormatting[]) { this.content.conditionalFormattings = formats; }
  addConditionalFormatting(format: ConditionalFormatting): void { this.content.conditionalFormattings.push(format); }
  /** Remove by position or by test, or all of them. */
  removeConditionalFormatting(which?: number | ((format: ConditionalFormatting, index: number) => boolean)): void {
    const { content } = this;
    const matches = typeof which === 'function' ? which : (_: ConditionalFormatting, i: number) => which === undefined || which === i;
    content.conditionalFormattings = content.conditionalFormattings.filter((format, i) => !matches(format, i));
  }

  // ---- Pictures and charts ----------------------------------------------------------------

  /** Place a picture added with `workbook.addImage`: over a range, or at a point with a size. */
  addImage(imageId: number, range: string | ImageRange): void {
    if (typeof range !== 'string') { this.content.drawing.items.push({ imageId, range: { ...range } }); return; }
    const { top, left, bottom, right } = decodeRange(range);
    this.content.drawing.items.push({ imageId, range: { tl: { col: left - 1, row: top - 1 }, br: { col: right, row: bottom }, editAs: 'oneCell' } });
  }
  getImages(): WorksheetImage[] {
    return this.content.drawing.items.flatMap(({ imageId, range }) => imageId === undefined ? [] : [{ imageId, range }]);
  }
  /** Remove by position in `getImages()` or by test. */
  removeImage(which: number | ((image: WorksheetImage, index: number) => boolean)): void {
    let index = -1;
    const { drawing } = this.content;
    drawing.items = drawing.items.filter(({ imageId, range }) => {
      if (imageId === undefined) return true;
      index++;
      return typeof which === 'number' ? which !== index : !which({ imageId, range }, index);
    });
  }
  /** Charts of the file this sheet came from. They are saved again but can't be edited here. */
  getCharts(): WorksheetChart[] {
    return this.content.drawing.items.flatMap(({ chart, range }) => chart ? [{ ...chart, range }] : []);
  }
  /** Tile a picture behind the cells. */
  addBackgroundImage(imageId: number | undefined): void { this.content.background = imageId; }
  getBackgroundImageId(): number | undefined { return this.content.background; }

  // ---- Tables -------------------------------------------------------------------------------

  addTable(definition: TableDefinition): Table {
    const name = (definition.displayName ?? definition.name).toLowerCase();
    if (this.workbook.tableNames().has(name)) throw new Error(`The workbook already has a table named ${definition.name}`);
    const table = Table.create(this, definition);
    this.content.tables.push(table);
    return table;
  }
  getTable(name: string): Table | undefined {
    return this.content.tables.find((table) => table.name === name || table.displayName === name);
  }
  getTables(): Table[] { return this.content.tables; }
  /** Turn a table into plain cells. Its values stay, and formulas that used it refer to the cells. */
  removeTable(name: string): void {
    const { tables } = this.content;
    const table = this.getTable(name);
    if (!table) return;
    this.workbook.followTables([table]);
    this.content.tables = tables.filter((other) => other !== table);
    this.workbook.followTables([table]);
  }
  /** The table a cell is in. */
  tableAt(row: number, col: number): Table | undefined {
    return this.content.tables.find((table) => contains(table.range, row, col));
  }
}

function copyLook(from: Row, to: Row): void {
  to.load(from.height, from.customHeight);
  to.styleId = from.styleId;
  for (const cell of from.cells) if (cell?.styleId) to.getCell(cell.col).styleId = cell.styleId;
}
