// Everything on a sheet, apart from its name and place in the workbook. It is
// read from the file the first time something asks for it.

import { contains, encodeRange, joinRanges, MAX_ROW, parseRange, parseRanges, subtract, type Address, type Range } from './address';
import { Cell, ColumnRuns, FormulaValue, Row } from './cells';
import type { Drawing } from './drawing';
import { RangeIndex } from './rangeIndex';
import { translateFormula } from './references';
import type { Table } from './tables';
import type {
  CellInput, CellNote, ConditionalFormatting, DataValidation, HeaderFooter, PageBreak, PageSetup, WorksheetProperties, WorksheetProtection, WorksheetView,
} from './types';
import type { Worksheet } from './worksheet';
import type { XmlElement } from './xml';

export class RowStore {
  private byNumber = new Map<number, Row>();
  private order: Row[] = [];
  private sorted = true;

  get(number: number): Row | undefined {
    return this.byNumber.get(number);
  }
  add(row: Row): Row {
    if (row.index <= this.gone) throw new Error(`Row ${row.index} has already been streamed`);
    const last = this.order[this.order.length - 1];
    if (last && last.index > row.index) this.sorted = false;
    this.byNumber.set(row.index, row);
    this.order.push(row);
    return row;
  }
  /** Rows that exist, top to bottom. */
  list(): readonly Row[] {
    if (!this.sorted) {
      this.order.sort((a, b) => a.index - b.index);
      this.sorted = true;
    }
    return this.order;
  }
  /** Rows that exist from one number to another. */
  *within(top: number, bottom: number): Generator<Row, void, undefined> {
    const rows = this.list();
    let [low, high] = [0, rows.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((rows[middle] as Row).index < top) low = middle + 1;
      else high = middle;
    }
    for (let row = rows[low]; row && row.index <= bottom; row = rows[++low]) yield row;
  }
  get last(): number {
    const rows = this.list();
    return rows[rows.length - 1]?.index ?? this.gone;
  }
  /** Last row that was handed over and is no longer here. */
  private gone = 0;
  /** Hand over the rows and forget them. Rows can only be added below them from then on. */
  take(): readonly Row[] {
    const rows = this.list();
    this.gone = this.last;
    this.order = [];
    this.byNumber.clear();
    return rows;
  }
  /** Forget rows at the end that say nothing. Some programs write those in the last places a sheet has. */
  trimEnd(): void {
    const rows = this.list() as Row[];
    while (rows[rows.length - 1]?.isBlank) this.byNumber.delete((rows.pop() as Row).index);
  }
  /** Take a new set of rows, or the same ones after their numbers changed. */
  replace(rows: Row[]): void {
    this.order = rows;
    this.byNumber = new Map(rows.map((row) => [row.index, row]));
    this.sorted = false;
  }
}

/** Merged blocks. */
export class MergeStore {
  private ranges: Range[] = [];
  /** Built when something first asks what is where. */
  private index: RangeIndex<Range> | undefined;
  private extent: { row: number; col: number } | undefined;

  get size(): number { return this.ranges.length; }
  get list(): readonly Range[] { return this.ranges; }
  /** Last row and column any block reaches. */
  get end(): { row: number; col: number } {
    if (!this.extent) {
      this.extent = { row: 0, col: 0 };
      for (const range of this.ranges) this.reach(range);
    }
    return this.extent;
  }
  private reach({ bottom, right }: Range): void {
    if (this.extent) this.extent = { row: Math.max(this.extent.row, bottom), col: Math.max(this.extent.col, right) };
  }
  private get places(): RangeIndex<Range> {
    return (this.index ??= new RangeIndex((range) => range, this.ranges));
  }

  at(row: number, col: number): Range | undefined {
    return this.places.at(row, col);
  }
  /** Whether any block shares a cell with `range`. */
  crosses(range: Range): boolean {
    return this.ranges.length > 0 && !this.places.crossing(range).next().done;
  }
  add(range: Range): void {
    this.ranges.push(range);
    this.index?.add(range);
    this.reach(range);
  }
  removeCrossing(range: Range): void {
    if (!this.crosses(range)) return;
    const removed = new Set(this.places.crossing(range));
    this.replace(this.ranges.filter((other) => !removed.has(other)));
  }
  replace(ranges: Range[]): void {
    this.ranges = ranges;
    this.index = undefined;
    this.extent = undefined;
  }
}

export interface Link {
  /** A web address, a file, or "#Sheet2!A1" for a place in this workbook. */
  target: string;
  tooltip?: string;
  display?: string;
}

export class LinkStore {
  readonly cells = new Map<Cell, Link>();
  /** Links that cover a block of cells. */
  ranges: Array<{ range: Range; link: Link }> = [];

  get(cell: Cell): Link | undefined {
    return this.cells.get(cell) ?? (this.ranges.length ? this.ranges.find(({ range }) => contains(range, cell.row, cell.col))?.link : undefined);
  }
  set(cell: Cell, link: Link): void {
    this.cells.set(cell, link);
  }
  delete(cell: Cell): void {
    this.cells.delete(cell);
    if (!this.ranges.length) return;
    const at = { top: cell.row, bottom: cell.row, left: cell.col, right: cell.col };
    this.ranges = this.ranges.flatMap(({ range, link }) => subtract(range, at).map((rest) => ({ range: rest, link })));
  }
}

export class NoteStore {
  readonly cells = new Map<Cell, CellNote>();

  get(cell: Cell): CellNote | undefined {
    return this.cells.get(cell);
  }
  /** All notes as text, to see whether any changed. */
  print(): string {
    return JSON.stringify([...this.cells].map(([cell, note]) => [cell.row, cell.col, note]));
  }
  set(cell: Cell, note: string | Partial<CellNote> | undefined): void {
    if (note === undefined || note === null) { this.cells.delete(cell); return; }
    const change = typeof note === 'string' ? { texts: [{ text: note }] } : note;
    // New text keeps the box where and how it was.
    this.cells.set(cell, { ...(typeof note === 'string' ? this.cells.get(cell) : {}), ...change, texts: change.texts ?? [] });
  }
}

interface ValidationEntry {
  ranges: Range[];
  /** The cell the rule's formulas are written for. */
  origin: Address;
  rule: DataValidation;
  /** Stored in Excel 2010's extension block. */
  extended?: boolean;
}

/** A rule as it reads for one cell. */
function ruleAt({ rule, origin }: ValidationEntry, row: number, col: number): DataValidation {
  const move = (formula: string | number | Date) => typeof formula === 'string' && !formula.startsWith('"')
    ? translateFormula(formula, row - origin.row, col - origin.col) : formula;
  return { ...rule, ...(rule.formulae ? { formulae: rule.formulae.map(move) } : {}) };
}

/** A rule and the cells it covers. Its formulas are relative to the first cell of `sqref`. */
export interface AppliedValidation { sqref: string; rule: DataValidation; extended?: boolean }

/** The sheet's validation rules. A rule is kept once, however many cells it covers. */
export class DataValidations {
  private rules: ValidationEntry[] = [];
  /** Built when something first asks what is where. */
  private index: RangeIndex<{ range: Range; entry: ValidationEntry }> | undefined;

  /** @internal */
  get entries(): ValidationEntry[] { return this.rules; }
  /** @internal Takes entries nobody else has: taking cells off a rule changes its entry. */
  set entries(entries: ValidationEntry[]) {
    this.rules = entries;
    this.index = undefined;
  }
  private get places(): RangeIndex<{ range: Range; entry: ValidationEntry }> {
    return (this.index ??= new RangeIndex(({ range }) => range, this.rules.flatMap((entry) => entry.ranges.map((range) => ({ range, entry })))));
  }
  private put(entry: ValidationEntry): void {
    this.rules.push(entry);
    for (const range of entry.ranges) this.index?.add({ range, entry });
  }

  get size(): number { return this.rules.length; }

  /** Set the rule for a range or a space-separated list of them, replacing what was there. */
  add(sqref: string, rule: DataValidation): void {
    const ranges = parseRanges(sqref);
    if (!ranges.length) throw new Error(`Invalid range: ${sqref}`);
    this.cut(ranges);
    this.load(ranges, { ...rule });
  }
  /** @internal */
  load(ranges: Range[], rule: DataValidation, extended = false): void {
    const first = ranges[0];
    if (first) this.put({ ranges, origin: { row: first.top, col: first.left }, rule, ...(extended ? { extended } : {}) });
  }
  /** Take the rules off a range, or off the whole sheet: all of them, or those a test picks. */
  remove(sqref?: string, which?: (rule: DataValidation) => boolean): void {
    if (sqref === undefined) this.entries = which ? this.entries.filter(({ rule }) => !which(rule)) : [];
    else this.cut(parseRanges(sqref), which);
  }
  private cut(areas: Range[], which?: (rule: DataValidation) => boolean): void {
    const emptied = new Set<ValidationEntry>();
    for (const area of areas) {
      for (const place of [...this.places.crossing(area)]) {
        const { range, entry } = place;
        if (which && !which(entry.rule)) continue;
        const pieces = subtract(range, area);
        entry.ranges = entry.ranges.flatMap((own) => own === range ? pieces : [own]);
        this.places.remove(place);
        for (const piece of pieces) this.places.add({ range: piece, entry });
        if (!entry.ranges.length) emptied.add(entry);
      }
    }
    if (emptied.size === 1) for (const entry of emptied) this.rules.splice(this.rules.indexOf(entry), 1);
    else if (emptied.size) this.rules = this.rules.filter((entry) => !emptied.has(entry));
  }
  /** The rule for a cell, with its formulas as they read there. */
  find(address: string): DataValidation | undefined {
    const at = parseRanges(address)[0];
    const entry = at && this.places.at(at.top, at.left)?.entry;
    return entry && ruleAt(entry, at.top, at.left);
  }
  /** Group by the rule as it reads at a common origin, including relative formulas. */
  private groups(): Iterable<ValidationEntry[]> {
    const same = new Map<string, ValidationEntry[]>();
    for (const entry of this.entries) {
      const key = JSON.stringify([ruleAt(entry, 1, 1), entry.extended]);
      const group = same.get(key);
      if (group) group.push(entry);
      else same.set(key, [entry]);
    }
    return same.values();
  }
  /** Adjacent fragments of one rule must expand together on insertion. */
  joinedEntries(): ValidationEntry[] {
    return [...this.groups()].flatMap((group) => {
      const first = group[0] as ValidationEntry;
      const ranges = group.flatMap(entry => entry.ranges);
      if (ranges.length < 2) return group;
      const joined = joinRanges(ranges);
      if (joined.length === ranges.length) return group;
      return joined.map(range => ({
        ...first, ranges: [range], origin: { row: range.top, col: range.left }, rule: ruleAt(first, range.top, range.left),
      }));
    });
  }
  /** All rules with the cells they cover. Cells that were given the same rule one by one share it. */
  list(): AppliedValidation[] {
    return [...this.groups()].map((group) => {
      const entry = group[0] as ValidationEntry;
      const ranges = group.length === 1 ? entry.ranges : joinRanges(group.flatMap((item) => item.ranges));
      const { top, left } = ranges[0] as Range;
      return { sqref: ranges.map(encodeRange).join(' '), rule: ruleAt(entry, top, left), ...(entry.extended ? { extended: true } : {}) };
    });
  }
  [Symbol.iterator](): Iterator<AppliedValidation> {
    return this.list()[Symbol.iterator]();
  }
}

/** A piece of the sheet's XML as the file had it. */
export interface Section {
  name: string;
  raw: string;
  /** For pieces this package models: the model it was read into, as text. While that still matches, `raw` is what gets saved. */
  print?: string;
}

export interface SheetSource {
  part: string;
  /** Attributes of the root element: the namespaces its pieces rely on. */
  attrs: Record<string, string>;
  sections: Section[];
}

export class SheetContent {
  readonly rows = new RowStore();
  /** Highest column any cell was made in. */
  width = 0;
  /** A value was set, so results of formulas elsewhere may be out of date. */
  edited = false;
  readonly columns = new ColumnRuns();
  readonly columnKeys = new Map<string, number>();
  readonly columnHeaders = new Map<number, string | string[]>();
  readonly merges = new MergeStore();
  readonly links = new LinkStore();
  readonly notes = new NoteStore();
  readonly validations = new DataValidations();
  /** Conversations (Excel 365 comments) by cell. Their note is what older versions show. */
  readonly threads = new Map<Cell, XmlElement[]>();
  /** Attributes that tie a cell to the workbook's metadata, such as a picture placed in it. */
  readonly cellMetadata = new Map<Cell, Record<string, string>>();
  properties: WorksheetProperties = {};
  views: WorksheetView[] = [];
  pageSetup: PageSetup = {};
  headerFooter: HeaderFooter = {};
  protection: WorksheetProtection | undefined;
  autoFilter: string | undefined;
  /** The filter as the file has it, criteria included. */
  filterNode: XmlElement | undefined;
  rowBreaks: PageBreak[] = [];
  columnBreaks: PageBreak[] = [];
  conditionalFormattings: ConditionalFormatting[] = [];
  drawing: Drawing = { items: [] };
  /** Id of the picture tiled behind the cells. */
  background: number | undefined;
  tables: Table[] = [];
  source: SheetSource | undefined;
  /** What the rules said when read, to see which of the two blocks they are kept in has to change. */
  rulePrints: { formats: string; validations: string } | undefined;
  /** The file's parts for notes: the text, and the drawing with their boxes. */
  noteSource: { comments?: string; boxes?: string; shapes: ReadonlyMap<CellNote, XmlElement>; print: string } | undefined;

  constructor(readonly worksheet: Worksheet) {}

  /** Built on the first edit, so ordinary writes don't have to search every formula. */
  arrayRanges?: RangeIndex<Range>;
  /** A caller can supply a new array's cached result at the anchor, then fill its blank children. */
  private fillingArray?: Range;

  trackArray(ref: string, hasInitialResult = false): void {
    if (!this.arrayRanges) return;
    const range = parseRange(ref);
    if (!range || (range.top === range.bottom && range.left === range.right)) return;
    this.arrayRanges.add(range);
    if (hasInitialResult) this.fillingArray = range;
  }

  releaseArrayAt(cell: Cell, input: CellInput): void {
    if (!this.arrayRanges) {
      this.arrayRanges = new RangeIndex<Range>(range => range);
      for (const row of this.rows.list()) for (const entry of row.cells) {
        const value = entry?.stored;
        if (value instanceof FormulaValue && value.array) this.trackArray(value.array);
      }
    }
    const range = this.arrayRanges.at(cell.row, cell.col);
    if (range && range === this.fillingArray && cell.stored === null && input != null
      && (typeof input !== 'object' || input instanceof Date || 'error' in input)) return;
    this.fillingArray = undefined;
    if (!range) return;
    this.arrayRanges.remove(range);
    const anchor = this.worksheet.findCell(range.top, range.left);
    if (!(anchor?.stored instanceof FormulaValue) || !anchor.stored.array) return;
    this.clearArrayChildren(range);
    anchor.stored = anchor.stored.with({ array: anchor.address });
  }

  clearArrayChildren({ top, bottom, left, right }: Range): void {
    for (const { cells } of this.rows.within(top, bottom)) {
      for (const child of cells.slice(left - 1, right)) {
        if (child && child.stored !== null && !(child.stored instanceof FormulaValue) && child.master === child) child.setCachedValue(null);
      }
    }
  }

  row(number: number): Row {
    if (!Number.isInteger(number) || number < 1 || number > MAX_ROW) throw new RangeError(`Row out of range: ${number}`);
    const existing = this.rows.get(number);
    if (existing) return existing;
    const row = this.rows.add(new Row(this.worksheet, number));
    row.hidden = this.properties.zeroHeight === true;
    return row;
  }

  /** A copy for another worksheet. The two share values, which never change in place. */
  copyTo(worksheet: Worksheet): SheetContent {
    const copy = new SheetContent(worksheet);
    const twins = new Map<Cell, Cell>();
    const linked = this.links.cells.size || this.notes.cells.size || this.cellMetadata.size || this.threads.size;
    copy.width = this.width;
    copy.edited = this.edited;
    for (const row of this.rows.list()) {
      const next = copy.rows.add(new Row(worksheet, row.index));
      next.load(row.height, row.customHeight);
      next.styleId = row.styleId;
      next.hidden = row.hidden;
      next.outlineLevel = row.outlineLevel;
      next.collapsed = row.collapsed;
      next.attrs = row.attrs;
      copyCells(row, next, linked ? twins : undefined);
    }
    copy.columns.runs = this.columns.runs.map((run) => ({ ...run }));
    for (const [key, column] of this.columnKeys) copy.columnKeys.set(key, column);
    for (const [column, header] of this.columnHeaders) copy.columnHeaders.set(column, header);
    copy.merges.replace([...this.merges.list]);
    for (const [cell, link] of this.links.cells) copy.links.cells.set(twins.get(cell) as Cell, link);
    copy.links.ranges = [...this.links.ranges];
    for (const [cell, note] of this.notes.cells) copy.notes.cells.set(twins.get(cell) as Cell, structuredClone(note));
    for (const [cell, thread] of this.threads) copy.threads.set(twins.get(cell) as Cell, thread);
    for (const [cell, attrs] of this.cellMetadata) copy.cellMetadata.set(twins.get(cell) as Cell, attrs);
    copy.validations.entries = this.validations.entries.map((entry) => ({ ...entry, rule: { ...entry.rule } }));
    const { properties, views, pageSetup, headerFooter, protection, rowBreaks, columnBreaks } = this;
    Object.assign(copy, structuredClone({ properties, views, pageSetup, headerFooter, protection, rowBreaks, columnBreaks }));
    copy.autoFilter = this.autoFilter;
    copy.filterNode = this.filterNode;
    // Styles stay the same objects: that is how a rule finds its way back to the file's own entry.
    copy.conditionalFormattings = this.conditionalFormattings.map((block) => ({ ...block, rules: block.rules.map((rule) => ({ ...rule })) }));
    copy.drawing = { ...this.drawing, items: this.drawing.items.map((item) => ({ ...item })) };
    copy.background = this.background;
    copy.tables = this.tables.map((table) => table.copyTo(worksheet));
    copy.source = this.source;
    copy.rulePrints = this.rulePrints;
    if (this.noteSource) {
      // The copy's notes are new objects; their boxes are the same.
      const shapes = new Map<CellNote, XmlElement>();
      for (const [cell, note] of this.notes.cells) {
        const shape = this.noteSource.shapes.get(note);
        if (shape) shapes.set(copy.notes.cells.get(twins.get(cell) as Cell) as CellNote, shape);
      }
      copy.noteSource = { ...this.noteSource, shapes };
    }
    return copy;
  }
}

function copyCells(from: Row, to: Row, twins: Map<Cell, Cell> | undefined): void {
  for (const cell of from.cells) {
    if (!cell) continue;
    const next = new Cell(to, cell.col);
    next.stored = cell.stored;
    next.styleId = cell.styleId;
    to.cells[cell.col - 1] = next;
    twins?.set(cell, next);
  }
}
