// The workbook: its sheets, and what they share.

import { DefinedNames } from './definedNames';
import { SheetContent } from './sheetContent';
import type { Steps } from './steps';
import { StyleTable } from './styles';
import { followMove, type Move } from './structure';
import type { Table } from './tables';
import type { ColorValue, WorkbookImage, WorkbookView, WorksheetProperties, WorksheetState, WorksheetView, PageSetup, HeaderFooter } from './types';
import { Worksheet } from './worksheet';

/** The file a workbook was read from: sheets nobody opened yet, and parts to carry along. */
export interface WorkbookSource {
  /** Whether parts outside the worksheets also have references to move. */
  readonly hasMoveParts?: boolean;
  /** Apply pending moves to source sheets and carried XML. */
  applyMoves?(workbook: Workbook): void;
  /** Fill a sheet's content from its part, if it has one. */
  read(content: SheetContent): Steps;
  tabColor(worksheet: Worksheet): ColorValue | undefined;
  /** Names of the tables on each sheet part. */
  tableNames(part: string): string[];
  /** Read the tables on a sheet, but not the sheet. */
  tables(sheet: Worksheet): Table[];
  /** Whether a sheet part has a formula, found without reading the sheet. */
  hasFormulas(part: string): Steps<boolean>;
}

/** A tab that isn't a worksheet, such as a chart that fills a sheet. It is carried along. */
export interface OtherSheet { id: number; name: string; state: WorksheetState; part: string | undefined }

/** A picture, and where the source file has it. */
export type StoredImage = WorkbookImage & { part?: string };

export interface AddWorksheetOptions {
  state?: WorksheetState;
  properties?: WorksheetProperties;
  views?: WorksheetView[];
  pageSetup?: PageSetup;
  headerFooter?: HeaderFooter;
}

/** How Excel calculates the workbook. */
export interface CalculationProperties {
  /** Calculate everything when the file is opened. */
  fullCalcOnLoad?: boolean;
  /** Calculate formulas that depend on themselves again and again, instead of calling it an error. */
  iterate?: boolean;
  /** How often at most: 100 unless given. */
  iterateCount?: number;
  /** Stop when no value changes by more than this: 0.001 unless given. */
  iterateDelta?: number;
}

/** Facts about the document, as in Excel's File > Info. */
export interface DocumentProperties {
  title?: string;
  subject?: string;
  creator?: string;
  keywords?: string;
  description?: string;
  lastModifiedBy?: string;
  category?: string;
  manager?: string;
  company?: string;
  language?: string;
  contentStatus?: string;
  revision?: number;
  created?: Date;
  modified?: Date;
  lastPrinted?: Date;
}

export class Workbook implements DocumentProperties {
  title?: string;
  subject?: string;
  creator?: string;
  keywords?: string;
  description?: string;
  lastModifiedBy?: string;
  category?: string;
  manager?: string;
  company?: string;
  language?: string;
  contentStatus?: string;
  revision?: number;
  created?: Date;
  modified?: Date;
  lastPrinted?: Date;
  /** `date1904`: days are counted from 1904, as old Mac files do. */
  properties: { date1904?: boolean } = {};
  calcProperties: CalculationProperties = {};
  views: WorkbookView[] = [];
  readonly definedNames = new DefinedNames(this);
  /** XML of the theme, which says what theme colors and fonts look like. */
  theme: string | undefined;
  /** @internal */ styles = new StyleTable();
  /** @internal */ images: StoredImage[] = [];
  /** @internal */ source: WorkbookSource | undefined;
  /** @internal Moves still needed by unopened worksheets or source XML. */ moves: Move[] = [];
  /** @internal Export decisions that outlive the moves themselves. */ moveKinds = new Set<Move['kind']>();
  /** @internal Updated source parts, shared until the next set of moves is applied. */ movedParts: ReadonlyMap<string, string> = new Map();
  private nextSheetId = 1;
  /** @internal Every tab in order, those that aren't worksheets included. */ tabs: Array<Worksheet | OtherSheet> = [];
  private get sheets(): Worksheet[] { return this.tabs.filter((tab) => tab instanceof Worksheet); }

  // ---- Sheets -------------------------------------------------------------------

  /** Sheets in tab order. */
  get worksheets(): Worksheet[] { return this.sheets; }
  /** By name (case doesn't matter, as in Excel) or by id. */
  getWorksheet(which: string | number): Worksheet | undefined {
    if (typeof which === 'number') return this.sheets.find((sheet) => sheet.id === which);
    const wanted = which.toLowerCase();
    return this.sheets.find((sheet) => sheet.name.toLowerCase() === wanted);
  }
  eachSheet(callback: (sheet: Worksheet, id: number) => void): void {
    for (const sheet of this.worksheets) callback(sheet, sheet.id);
  }

  addWorksheet(name?: string, { state, ...settings }: AddWorksheetOptions = {}): Worksheet {
    const id = this.nextSheetId;
    let title = name;
    for (let n = id; title === undefined; n++) if (!this.getWorksheet(`Sheet${n}`)) title = `Sheet${n}`;
    this.checkName(title);
    this.nextSheetId++;
    const sheet = new Worksheet(this, id, title);
    sheet.movesSeen = this.moves.length;
    sheet.opened = Object.assign(new SheetContent(sheet), settings);
    if (state) sheet.state = state;
    this.tabs.push(sheet);
    return sheet;
  }

  /** Remove a sheet. Formulas that used it show #REF!, as in Excel. */
  removeWorksheet(which: string | number | Worksheet): void {
    const sheet = which instanceof Worksheet ? which : this.getWorksheet(which);
    if (!sheet || !this.tabs.includes(sheet)) return;
    this.reorder(this.tabs.filter((other) => other !== sheet));
    this.definedNames.entries = this.definedNames.entries.filter((entry) => entry.sheetId !== sheet.id);
    const tables = this.tablesOf(sheet);
    this.move({ kind: 'remove', sheetId: sheet.id, sheet: sheet.name });
    for (const table of tables) this.move({ kind: 'table', sheetId: sheet.id, sheet: sheet.name, table, to: undefined, range: undefined, columns: [] });
  }

  /** Put a sheet's tab at a zero-based position among the worksheets. */
  moveWorksheet(which: string | number | Worksheet, position: number): void {
    const sheet = which instanceof Worksheet ? which : this.getWorksheet(which);
    if (!sheet || !this.tabs.includes(sheet)) throw new Error(`No worksheet ${which}`);
    const rest = this.tabs.filter((other) => other !== sheet);
    const next = rest.filter((other) => other instanceof Worksheet)[position];
    rest.splice(next ? rest.indexOf(next) : rest.length, 0, sheet);
    this.reorder(rest);
  }
  /** Views name tabs by position; let them go on naming the same ones. */
  private reorder(tabs: Array<Worksheet | OtherSheet>): void {
    const before = this.tabs;
    const place = (index: number | undefined) => {
      if (index === undefined) return undefined;
      const at = tabs.indexOf(before[index] as Worksheet);
      return at < 0 ? Math.max(0, Math.min(index, tabs.length - 1)) : at;
    };
    this.views = this.views.map((view) => ({ ...view, activeTab: place(view.activeTab), firstSheet: place(view.firstSheet) }));
    this.tabs = tabs;
  }

  /** @internal Add a tab of a file. */
  attach(id: number, name: string, part: string | undefined, state: WorksheetState = 'visible', isWorksheet = true): void {
    this.nextSheetId = Math.max(this.nextSheetId, id + 1);
    if (isWorksheet) this.tabs.push(Object.assign(new Worksheet(this, id, name, part), { state }));
    else this.tabs.push({ id, name, state, part });
  }
  /** @internal */
  peekTabColor(sheet: Worksheet): ColorValue | undefined {
    return sheet.part === undefined ? undefined : this.source?.tabColor(sheet);
  }

  /** @internal Throws when Excel would not accept the name. */
  checkName(name: string, renamed?: Worksheet): void {
    if (typeof name !== 'string' || !name.trim()) throw new Error('A worksheet needs a name');
    if (name.length > 31) throw new Error(`Worksheet name ${name} is longer than 31 characters`);
    if (/[*?:\\/[\]]/.test(name)) throw new Error(`Worksheet name ${name} cannot include any of: * ? : \\ / [ ]`);
    if (/^'|'$/.test(name)) throw new Error(`Worksheet name ${name} cannot start or end with a single quote`);
    if (name.toLowerCase() === 'history') throw new Error('Excel reserves the worksheet name History');
    if (this.tabs.some((sheet) => sheet !== renamed && sheet.name.toLowerCase() === name.toLowerCase())) throw new Error(`Worksheet name already exists: ${name}`);
  }

  /** @internal Names of all tables, in lower case, sheets that aren't open included. */
  tableNames(): Set<string> {
    return new Set(this.sheets.flatMap((sheet) => this.tablesOf(sheet)).map((name) => name.toLowerCase()));
  }
  private tablesOf(sheet: Worksheet): string[] {
    if (sheet.opened) return sheet.opened.tables.map((table) => table.displayName);
    return sheet.part === undefined ? [] : this.source?.tableNames(sheet.part) ?? [];
  }

  /** @internal All tables. Those of sheets that aren't open are only for looking at. */
  allTables(): Table[] {
    return this.sheets.flatMap((sheet) => sheet.opened?.tables ?? this.source?.tables(sheet) ?? []);
  }

  /** @internal Carry new names of tables and their columns to the formulas that use them. */
  followTables(tables: readonly Table[]): void {
    for (const table of tables) {
      const move = table.changes();
      if (move) this.move(move);
    }
  }

  /** @internal Carry a change of rows, columns or sheet names to everything that refers to them. */
  move(move: Move): void {
    // Even a field omitted by a CSV limit can refer to the cells being moved.
    for (const sheet of this.sheets) sheet.materializeCsv();
    // Bound the history copied into every subsequent snapshot, even between saves.
    if (this.moves.length >= 100) this.source?.applyMoves?.(this);
    // Opened first: a sheet read afterwards would find the move among those it missed.
    const own = this.sheets.find((sheet) => sheet.id === move.sheetId);
    const tables = move.kind === 'shift' ? own?.content.tables ?? [] : [];
    const sheets = this.sheets;
    this.moveKinds.add(move.kind);
    if (this.source && (this.source.hasMoveParts || sheets.some((sheet) => !sheet.opened))) this.moves.push(move);
    else if (this.moves.length) this.clearMoves();
    for (const sheet of sheets) if (sheet.opened) sheet.follow(move);
    const follow = (formula: string) => followMove(formula, undefined, move);
    this.definedNames.update((entry) => follow(entry.formula));
    for (const sheet of this.sheets) sheet.builtInNames = sheet.builtInNames.map((entry) => ({ ...entry, formula: follow(entry.formula) }));
    const isName = move.kind === 'rename' || (move.kind === 'table' && move.to !== undefined && move.columns.every(({ to }) => to !== undefined));
    if (!isName) this.calcProperties = { ...this.calcProperties, fullCalcOnLoad: true };
    this.followTables(tables);
  }

  /** @internal All remaining source parts have caught up. */
  clearMoves(): void {
    this.moves = [];
    for (const sheet of this.sheets) sheet.movesSeen = 0;
  }

  // ---- Pictures --------------------------------------------------------------------

  /** Add a picture to place on sheets with `worksheet.addImage`. Returns its id. */
  addImage(image: WorkbookImage): number {
    return this.images.push({ ...image }) - 1;
  }
  getImage(id: number): WorkbookImage | undefined { return this.images[id]; }

  // ---- Copy -------------------------------------------------------------------------

  /** An independent copy. Sheets that aren't open cost nothing, and both sides go on using one style table, which only grows. */
  clone(): Workbook {
    const copy = new Workbook();
    const definedNames = new DefinedNames(copy);
    definedNames.entries = this.definedNames.entries.map((entry) => ({ ...entry }));
    const tabs = this.tabs.map((sheet) => {
      if (!(sheet instanceof Worksheet)) return sheet;
      const next = sheet.twin(copy);
      next.state = sheet.state;
      next.fullSize = sheet.fullSize;
      next.restoreCsv = sheet.restoreCsv;
      next.csvCell = sheet.csvCell;
      if (sheet.csvEdits) next.csvEdits = new Set(sheet.csvEdits);
      next.builtInNames = [...sheet.builtInNames];
      next.opened = sheet.opened?.copyTo(next);
      return next;
    });
    return Object.assign(copy, this, {
      definedNames, tabs, properties: { ...this.properties }, calcProperties: { ...this.calcProperties },
      views: this.views.map((view) => ({ ...view })), images: [...this.images], moves: [...this.moves], moveKinds: new Set(this.moveKinds),
    });
  }
}
