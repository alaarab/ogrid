// Calculates the formulas of a workbook. One engine has those of all sheets,
// so that a change reaches every formula that depends on it, also through
// sheets that aren't open.
//
// Opening a file calculates nothing: formulas come with the results the file
// has for them. The sheets that nobody opened take part as soon as there is
// something to calculate that could depend on them.
//
// Places are those on the sheet, counted from zero.

import type { ISpillRange } from '@alaarab/ogrid-core';
import { FormulaEngine, FormulaError, type FormulaErrorType, type IFormulaCellChange, type IFormulaFunction, type IFormulaShift, type IGridDataAccessor, type IKnownFormula } from '@alaarab/ogrid-core/formula';
import { dateToSerial } from '@alaarab/ogrid-core/number-format';
import { cellInput, formulaResult, isBlank, isFormulaText, isKeptText, withoutMark } from './cellValues';
import { FileFormulas, formulaNames, formulaTables } from './fileFormulas';
import type { SheetState } from './sheetState';
import { ERROR_CODES, type Workbook, type Worksheet } from './workbook';
import { encodeRange, MAX_COLUMN, MAX_ROW, parseRanges, type Range } from './workbook/address';
import { DateValue, FormulaValue, type Cell, type Stored } from './workbook/cells';
import { RangeIndex } from './workbook/rangeIndex';
import { runThrough, type Steps } from './workbook/steps';

/** Cells an array formula of a file can fill. Those of a larger one keep the values they have. */
const MAX_BLOCK = 100_000;
/** Formulas handed to the engine at a time. */
const BATCH = 500;

export interface Place { sheet: string; col: number; row: number }

/** The cells an array formula fills. */
export function arrayBlock(stored: Stored | undefined): Range | undefined {
  const [range] = stored instanceof FormulaValue && stored.array !== undefined ? parseRanges(stored.array) : [];
  return range;
}
/** Whether a cell has a formula to calculate. A what-if table has none, and the largest arrays stay as they are. */
export function isCalculated(stored: Stored | undefined): stored is FormulaValue {
  if (!(stored instanceof FormulaValue) || stored.source === '') return false;
  const block = arrayBlock(stored);
  return !block || (block.bottom - block.top + 1) * (block.right - block.left + 1) <= MAX_BLOCK;
}

/** A cell's value as formulas read it. */
function cellValueOf(stored: Stored | undefined): unknown {
  if (stored === undefined || stored === null || typeof stored !== 'object') return stored ?? null;
  if (stored instanceof FormulaValue) return cellValueOf(stored.result);
  if (stored instanceof DateValue) return stored.date;
  return 'error' in stored ? new FormulaError(stored.error as FormulaErrorType) : stored.richText.map((run) => run.text).join('');
}
/** The same for a value in the grid, where the code of an error stands for the error. */
const typedValue = (value: unknown): unknown => typeof value === 'string' && value.startsWith('#') && ERROR_CODES.has(value) ? new FormulaError(value as FormulaErrorType) : value;

const boxOf = ({ anchorCol, anchorRow, endCol, endRow }: ISpillRange): Range => ({ top: anchorRow + 1, left: anchorCol + 1, bottom: endRow + 1, right: endCol + 1 });
const sizeOf = ({ top, left, bottom, right }: Range) => ({ rows: bottom - top + 1, cols: right - left + 1 });
const keyOf = ({ sheet, col, row }: { sheet?: string | undefined; col: number; row: number }) => `${col},${row},${sheet ?? ''}`;

/** A sheet whose formulas take part. */
interface KnownSheet {
  worksheet: Worksheet;
  formulas: FileFormulas;
  /** What the array formulas of the file fill, their own cells included. */
  arrays: RangeIndex<Range>;
  /** Cells with formulas, and how many of them the engine has. */
  cells: Cell[];
  done: number;
  isIn: boolean;
}

/** Rows or columns that came or went since the results in a workbook were right. */
export interface ShiftSince {
  shift: IFormulaShift;
  /** Sheets whose results were right then, in lower case. */
  upToDate: ReadonlySet<string>;
}

export interface CalculatorOptions {
  /** The sheet as it is in the grid, once it is open there. */
  stateOf: (sheet: string) => SheetState | undefined;
  /** The results in the workbook may be out of date. */
  isStale: boolean;
  /** Then only these are, as far as is known. */
  since?: ShiftSince | undefined;
  /** Besides those of the engine. */
  functions?: Record<string, IFormulaFunction> | undefined;
  /** Whether the functions that few workbooks use are among them. */
  hasMoreFunctions: boolean;
  /** Formulas came to something else because rows were filtered. */
  onFiltered: () => void;
}

export class Calculator {
  readonly engine: FormulaEngine;
  /** By name. The document makes a new calculator when its sheets change. */
  private readonly sheets: ReadonlyMap<string, Worksheet>;
  private readonly known = new Map<string, KnownSheet>();
  private readonly accessors = new Map<string, IGridDataAccessor>();
  /** Sheets that aren't open, read on the side so that they are saved as they are. */
  private readonly twins = new Map<string, Worksheet>();
  /** Omitted CSV formulas discovered during an evaluation join the next calculation pass. */
  private readonly csvFormulas = new Map<string, IFormulaCellChange>();
  private readonly damaged = new Set<string>();
  /** Which rows the filters of the grid hide on each sheet. The file has filters of its own. */
  private readonly rowFilters = new Map<string, (row: number) => boolean>();
  /** Everything that isn't as in the workbook any more. Sheets that come in later have to know. */
  private readonly changed = new Map<string, Place>();
  private readonly date1904: boolean;
  /** Changes every time there are other results. */
  version = 0;

  constructor(private readonly workbook: Workbook, private readonly options: CalculatorOptions) {
    this.date1904 = workbook.properties.date1904 === true;
    this.sheets = new Map(workbook.worksheets.map((sheet) => [sheet.name, sheet]));
    const { iterate, iterateCount = 100, iterateDelta = 0.001 } = workbook.calcProperties;
    this.engine = new FormulaEngine({
      blankAsZero: true, date1904: this.date1904, ...(iterate ? { iterations: { count: iterateCount, maxChange: iterateDelta } } : {}), ...(options.functions ? { customFunctions: options.functions } : {}),
      tables: () => formulaTables(workbook), namedRanges: formulaNames(workbook),
    });
    const withOwnNames = new Set([...workbook.definedNames].map(({ sheetId }) => sheetId));
    for (const sheet of workbook.worksheets) {
      this.engine.registerSheet(sheet.name, this.accessor(sheet.name), withOwnNames.has(sheet.id) ? formulaNames(workbook, sheet) : undefined);
    }
  }

  private isSame(a: unknown, b: unknown): boolean {
    if (a instanceof FormulaError && b instanceof FormulaError) return a.type === b.type;
    // Excel has a date as the number of its day.
    const plain = (value: unknown) => value instanceof Date ? dateToSerial(value, this.date1904) : value;
    return Object.is(plain(a), plain(b));
  }

  // ---- Reading the sheets -------------------------------------------------------

  /** The sheet if it is open, otherwise one that has the same. */
  private worksheet(name: string): Worksheet {
    const sheet = this.sheets.get(name);
    if (!sheet) throw new FormulaError('#REF!', `No sheet ${name}`);
    if (sheet.opened) return sheet;
    let twin = this.twins.get(name);
    if (!twin) this.twins.set(name, twin = sheet.twin());
    return twin;
  }
  /** Open a sheet with what was read of it already. */
  openWorksheet(sheet: Worksheet): void {
    const twin = this.twins.get(sheet.name);
    if (twin?.opened) sheet.openAs(twin);
    this.twins.delete(sheet.name);
  }
  private readable(name: string): Worksheet {
    const sheet = this.worksheet(name);
    try {
      void sheet.content;
      return sheet;
    } catch {
      throw new FormulaError('#REF!', `The sheet ${name} is damaged`);
    }
  }

  /** Whether a cell only shows what an array formula of the file came to. */
  private isFilled(name: string, col: number, row: number): boolean {
    const known = this.known.get(name);
    const block = known?.arrays.at(row + 1, col + 1);
    if (!known || !block || (block.top === row + 1 && block.left === col + 1)) return false;
    return known.isIn || this.engine.hasFormula(block.left - 1, block.top - 1, name);
  }

  /** The cells of a sheet as they are now, for the engine and for the grid. What formulas come to is the engine's business. */
  accessor(name: string): IGridDataAccessor {
    const made = this.accessors.get(name);
    if (made) return made;
    const { stateOf } = this.options;
    const csv = this.sheets.get(name);
    const csvRows = Math.min(MAX_ROW, csv?.fullSize?.rowCount ?? 0);
    const csvColumns = Math.min(MAX_COLUMN, csv?.fullSize?.columnCount ?? 0);
    const stored = (col: number, row: number) => {
      const sheet = this.readable(name);
      const cell = sheet.findCell(row + 1, col + 1);
      // A cell that was only looked at is blank here while the CSV has a value for it.
      if (cell && (cell.stored !== null || !sheet.csvCell || sheet.csvEdits?.has(cell.address))) return cell.stored;
      const value = sheet.csvCell?.(row, col);
      if (isCalculated(value) && !this.engine.hasFormula(col, row, name)) {
        const place = { sheet: name, col, row };
        const formulas = this.known.get(name)?.formulas ?? new FileFormulas(sheet);
        this.csvFormulas.set(keyOf(place), { ...place, formula: formulas.read(value, row + 1, col + 1) });
      }
      return value;
    };
    const accessor: IGridDataAccessor = {
      prepareFormulas: () => { runThrough(this.prepare()); },
      getCellValue: (col, row) => {
        const state = stateOf(name);
        const columnId = state?.columns[col]?.columnId;
        const cells = columnId === undefined ? undefined : state?.rows[row - state.offset];
        if (state && cells && columnId !== undefined) {
          const value = cells[columnId];
          if (!isBlank(value) && !(isFormulaText(value) && state.formulaAt(row - state.offset, columnId))) return isKeptText(value) ? withoutMark(value) : typedValue(value);
          // It was emptied. What had nothing to show before can still be empty text, or covered by a merged block.
          if (isBlank(value) && !isBlank(state.initialRows[row - state.offset]?.[columnId])) return null;
        }
        return this.isFilled(name, col, row) ? null : cellValueOf(stored(col, row));
      },
      isCellMerged: (col, row) => stateOf(name)?.isMerged(row, col) ?? this.readable(name).content.merges.at(row + 1, col + 1) !== undefined,
      ...(csv?.csvCell ? { isCellOccupied: (col: number, row: number) => csv.csvCell?.(row, col) instanceof FormulaValue } : {}),
      getFixedArray: (col, row) => {
        const formula = stored(col, row);
        const block = arrayBlock(formula);
        const state = stateOf(name);
        // A formula somebody typed over it is one of today's.
        if (!isCalculated(formula) || !block || formula.dynamic || state?.isChanged(row - state.offset, col)) return undefined;
        const size = sizeOf(block);
        // Excel doesn't let people change some cells of the block. Here it gives them up when they do.
        for (let r = 0; r < size.rows; r++) for (let c = 0; c < size.cols; c++) {
          if (!r && !c) continue;
          const place = { sheet: name, row: row + r, col: col + c };
          if (!isBlank(accessor.getCellValue(place.col, place.row)) || accessor.isCellMerged?.(place.col, place.row) || this.typedFormula(place) !== undefined) return { rows: 1, cols: 1 };
        }
        return size;
      },
      getSpillRange: (col, row) => {
        const block = this.known.has(name) ? undefined : arrayBlock(stored(col, row));
        return block && { anchorCol: block.left - 1, anchorRow: block.top - 1, endCol: block.right - 1, endRow: block.bottom - 1 };
      },
      getRowCount: () => Math.max(this.readable(name).rowCount, stateOf(name)?.lastRow ?? 0, csvRows),
      getColumnCount: () => Math.max(this.readable(name).columnCount, stateOf(name)?.columns.length ?? 0, csvColumns),
      hasEmptyText: true,
      isRowHidden: (row) => this.readable(name).findRow(row + 1)?.hidden === true || this.rowFilters.get(name)?.(row) === true,
      isRowFiltered: (row) => accessor.isRowHidden?.(row) === true && (this.rowFilters.get(name)?.(row) === true || this.readable(name).filteredRanges.some(({ top, bottom }) => row + 1 > top && row < bottom)),
      setRowFilter: (isFiltered) => this.filterRows(name, isFiltered),
    };
    this.accessors.set(name, accessor);
    return accessor;
  }

  // ---- Taking in formulas ---------------------------------------------------------

  // All of this can stop halfway, when a page loses interest. Then whoever needs it goes on from there.

  /** Take in the formulas of a sheet that opens. */
  *open(name: string): Steps {
    yield* this.take(name);
    // Formulas of other sheets that this one reads can come to something else as well.
    if (this.engine.isWaiting || this.changed.size || this.options.since) yield* this.settle();
  }
  /** Take in the formulas on other sheets that a change could reach, so that the first one doesn't have to wait for them. */
  *prepare(): Steps {
    if (yield* this.takeRead()) this.catchUp();
  }
  /** Take in all of them, so that every result can be saved. */
  *openAll(): Steps {
    for (const { name, opened, part } of this.workbook.worksheets) {
      const { source } = this.workbook;
      if (opened || part === undefined || !source || (yield* source.hasFormulas(part))) yield* this.take(name);
    }
    yield* this.settle();
  }

  /** Have the formulas of the sheets that others read, and of those that these read. Returns whether there were any. */
  private *takeRead(): Steps<boolean> {
    let hasNew = false;
    for (;;) {
      const read = this.engine.sheetsRead;
      const next = this.workbook.worksheets.find(({ name }) => !this.known.get(name)?.isIn && !this.damaged.has(name) && (!read || read.has(name)));
      if (!next) return hasNew;
      yield* this.take(next.name);
      hasNew = true;
    }
  }

  /** Hand the formulas of a sheet to the engine, with the results they have. */
  private *take(name: string): Steps {
    if (this.damaged.has(name) || this.known.get(name)?.isIn) return;
    const worksheet = this.worksheet(name);
    try {
      yield* worksheet.readSteps();
    } catch {
      this.giveUp(name);
      return;
    }
    let known = this.known.get(name);
    if (!known) this.known.set(name, known = this.look(worksheet));
    while (known.done < known.cells.length) {
      const cells = known.cells.slice(known.done, known.done + BATCH);
      known.done += cells.length;
      this.hand(name, known, cells);
      yield;
    }
    if (known.isIn) return;
    known.isIn = true;
    const state = this.options.stateOf(name);
    for (const { row, col } of state?.changedCells() ?? []) this.note({ sheet: name, col, row: row + (state?.offset ?? 0) });
  }

  private look(worksheet: Worksheet): KnownSheet {
    const cells: Cell[] = [];
    const arrays = new RangeIndex<Range>((range) => range);
    for (const row of worksheet.content.rows.list()) for (const cell of row.cells) {
      if (!cell || !isCalculated(cell.stored)) continue;
      cells.push(cell);
      const block = arrayBlock(cell.stored);
      if (block) arrays.add(block);
    }
    return { worksheet, formulas: new FileFormulas(worksheet), arrays, cells, done: 0, isIn: false };
  }

  private hand(sheet: string, { worksheet, formulas }: KnownSheet, cells: readonly Cell[]): void {
    const state = this.options.stateOf(sheet);
    const { since } = this.options;
    const isStale = this.options.isStale && !since?.upToDate.has(sheet.toLowerCase());
    const known: IKnownFormula[] = [];
    for (const cell of cells) {
      const stored = cell.stored as FormulaValue;
      const [col, row] = [cell.col - 1, cell.row - 1];
      if (state?.isChanged(row - state.offset, col)) continue;
      // The grid has worked out the text already.
      const formula = state?.formulaAt(row - state.offset, state.columns[col]?.columnId ?? '') ?? formulas.read(stored, cell.row, cell.col);
      const result = stored.result === null ? undefined : storedResult(worksheet, stored);
      known.push({ sheet, col, row, formula, result, isStale });
    }
    this.engine.take(known, undefined, since?.shift);
  }

  /** Do without a damaged sheet. Formulas that read it keep the results they have in the file. */
  private giveUp(name: string): void {
    const { engine } = this;
    this.damaged.add(name);
    engine.unregisterSheet(name);
    const formulas = engine.getAllFormulas().filter(({ formula, sheet }) => !engine.canCalculate(formula, sheet));
    if (!formulas.length) return;
    engine.take(formulas.map((each) => ({ ...each, result: this.fileResult({ ...each, sheet: each.sheet ?? '' }) })));
    // An edit can have come first, and then they read the damaged sheet.
    this.run(formulas.map(({ sheet, col, row }) => ({ sheet, col, row })));
  }
  /** The result the file has for a formula that nobody changed. */
  private fileResult(place: Place): unknown {
    const worksheet = this.known.get(place.sheet)?.worksheet;
    const stored = worksheet?.findCell(place.row + 1, place.col + 1)?.stored;
    return worksheet && stored instanceof FormulaValue && stored.result !== null && this.typedFormula(place) === undefined ? storedResult(worksheet, stored) : undefined;
  }

  /** Whether a formula needs functions that aren't here. */
  get lacksFunctions(): boolean { return this.engine.lacksFunctions; }
  addFunctions(functions: Record<string, IFormulaFunction>): void {
    if (this.options.hasMoreFunctions) return;
    this.options.hasMoreFunctions = true;
    const formulas = this.engine.addFunctions({ ...functions, ...this.options.functions });
    // Results from the file are right as long as nothing changed.
    const needed = this.options.isStale || this.changed.size ? formulas : formulas.filter((place) => this.fileResult({ ...place, sheet: place.sheet ?? '' }) === undefined);
    if (!needed.length) return;
    this.engine.take(needed);
    this.run([]);
  }

  private note(place: { sheet?: string | undefined; col: number; row: number }): void {
    this.changed.set(keyOf(place), { sheet: place.sheet ?? '', col: place.col, row: place.row });
  }

  /** Calculate what waits for it, once everything is in that it could depend on. */
  private *settle(): Steps {
    yield* this.takeRead();
    this.catchUp();
    // Formulas that were typed can read further sheets.
    if (yield* this.takeRead()) this.catchUp();
  }
  private catchUp(): void {
    // What changed before a sheet came in is news to its formulas.
    this.run([...this.changed.values()].map((place) => ({ ...place, formula: this.engine.hasFormula(place.col, place.row, place.sheet) ? undefined : this.typedFormula(place) })));
  }

  private run(cells: IFormulaCellChange[]): void {
    this.refill(cells);
    do {
      for (const { sheet, col, row, oldValue, newValue } of this.engine.update(cells).updatedCells) {
        if (oldValue !== undefined && !this.isSame(oldValue, newValue)) this.note({ sheet, col, row });
      }
      if (!this.csvFormulas.size) break;
      cells = [...this.csvFormulas.values()];
      this.csvFormulas.clear();
    } while (cells.length);
    this.version++;
  }

  /** Have array formulas of the file look again at what they can fill, as one of their cells was filled in or emptied. */
  private refill(cells: readonly IFormulaCellChange[]): void {
    const formulas = new Map<string, IKnownFormula>();
    for (const { sheet = '', col, row } of cells) {
      const known = this.known.get(sheet);
      const block = known?.arrays.at(row + 1, col + 1);
      if (!known || !block) continue;
      const anchor = { sheet, col: block.left - 1, row: block.top - 1 };
      const formula = this.engine.getFormula(anchor.col, anchor.row, sheet);
      if (formula === undefined || this.typedFormula(anchor) !== undefined) continue;
      formulas.set(keyOf(anchor), { ...anchor, formula, result: this.engine.canCalculate(formula, sheet) ? undefined : this.fileResult(anchor) });
    }
    if (formulas.size) this.engine.take([...formulas.values()]);
  }

  // ---- Changes ----------------------------------------------------------------------

  /** The formula somebody put in a cell. Undefined when the cell is as it was in the workbook. */
  private typedFormula({ sheet, col, row }: Place): string | null | undefined {
    const state = this.options.stateOf(sheet);
    if (!state?.isChanged(row - state.offset, col)) return undefined;
    return state.formulaAt(row - state.offset, state.columns[col]?.columnId ?? '') ?? null;
  }

  /** Cells of open sheets have another value or formula. */
  update(places: readonly Place[]): void {
    if (!places.length) return;
    this.run(places.map((place): IFormulaCellChange => {
      this.note(place);
      const state = this.options.stateOf(place.sheet);
      return { ...place, formula: state?.formulaAt(place.row - state.offset, state.columns[place.col]?.columnId ?? '') ?? null };
    }));
    if (runThrough(this.takeRead())) this.catchUp();
  }
  /** Cells became part of a merged block, or left one. That can be in the way of an array. */
  updateMerged(places: Place[]): void {
    this.run(places);
  }

  private filterRows(sheet: string, isFiltered: ((row: number) => boolean) | undefined): void {
    if (this.rowFilters.get(sheet) === isFiltered) return;
    if (isFiltered) this.rowFilters.set(sheet, isFiltered);
    else this.rowFilters.delete(sheet);
    if (!this.engine.onRowVisibilityChanged().updatedCells.length) return;
    this.version++;
    this.options.onFiltered();
  }

  // ---- Results ------------------------------------------------------------------------

  /** What a cell shows: what its formula or that of an array came to, or its value. */
  valueAt({ sheet, col, row }: Place): unknown {
    return this.engine.getValue(col, row, sheet) ?? this.accessor(sheet).getCellValue(col, row);
  }

  /**
   * Put the results into a copy of the workbook: after a change all that came
   * out different, otherwise only those that the file doesn't have.
   */
  writeTo(workbook: Workbook, isChanged: boolean): void {
    const { engine, rowFilters } = this;
    if (rowFilters.size) {
      // Those of the grid aren't saved, so what is saved can't depend on them.
      const filters = [...rowFilters];
      rowFilters.clear();
      engine.onRowVisibilityChanged();
      this.writeTo(workbook, isChanged);
      for (const [sheet, isFiltered] of filters) rowFilters.set(sheet, isFiltered);
      engine.onRowVisibilityChanged();
      return;
    }
    if (isChanged) for (const [name, known] of this.known) this.emptyArrays(name, known, workbook);
    for (const place of engine.getAllFormulas()) {
      const { sheet = '', col, row, formula } = place;
      const state = this.options.stateOf(sheet);
      const own = state?.isChanged(row - state.offset, col) ? undefined : this.known.get(sheet)?.worksheet.findCell(row + 1, col + 1)?.stored;
      if (own instanceof FormulaValue) {
        // Excel can work out what the engine can't, but it wouldn't if the file said what that came to.
        if (own.result === null ? !engine.canCalculate(formula, sheet) : !isChanged || this.isAsStored(sheet, own, { col, row })) continue;
      }
      const target = this.target(workbook, sheet);
      const cell = target?.findCell(row + 1, col + 1);
      if (!target || !(cell?.stored instanceof FormulaValue)) continue;
      cell.result = formulaResult(engine.getValue(col, row, sheet));
      const spill = engine.getSpillRange(col, row, sheet);
      if (spill) this.writeArray(target, cell, sheet, boxOf(spill));
      // It stays an array formula, but has no claim on other cells any more.
      else if (cell.stored.array !== undefined) {
        cell.stored = cell.stored.with({ array: cell.address });
        target.content.arrayRanges = undefined;
      }
    }
  }

  /**
   * Put the results into a copy of the workbook, in which rows or columns are
   * about to come or go. Returns the sheets that have right ones then. Arrays
   * are left out: they are calculated again.
   */
  keepResults(workbook: Workbook, isChanged: boolean): Set<string> | undefined {
    const { engine } = this;
    if (engine.isWaiting || workbook.calcProperties.iterate) return undefined;
    const areAllRight = !isChanged && !this.options.isStale && this.changed.size === 0;
    const upToDate = new Set(workbook.worksheets.map(({ name }) => name).filter((name) => !this.damaged.has(name) && (areAllRight || this.known.get(name)?.isIn)));
    for (const { sheet = '', col, row } of engine.getAllFormulas()) {
      if (!upToDate.has(sheet)) continue;
      const target = workbook.getWorksheet(sheet);
      const own = target?.opened ? target.findCell(row + 1, col + 1) : this.known.get(sheet)?.worksheet.findCell(row + 1, col + 1);
      if (!(own?.stored instanceof FormulaValue) || own.stored.array !== undefined) continue;
      const value = engine.getSpillRange(col, row, sheet) ? undefined : engine.getValue(col, row, sheet);
      if (value !== undefined && own.stored.result !== null && this.isSame(value, cellValueOf(own.stored.result))) continue;
      // A sheet that is still as in the file stays so.
      if (!target?.opened) { upToDate.delete(sheet); continue; }
      own.result = formulaResult(value);
      // Then it is calculated again.
      if (!this.isSame(value, cellValueOf(own.stored.result))) own.result = undefined;
    }
    return new Set([...upToDate].map((name) => name.toLowerCase()));
  }

  /** Whether a formula still comes to what the file has for it, in all the cells it fills. */
  private isAsStored(sheet: string, own: FormulaValue, { col, row }: { col: number; row: number }): boolean {
    const { engine } = this;
    if (!this.isSame(engine.getValue(col, row, sheet), cellValueOf(own.result))) return false;
    const block = arrayBlock(own);
    const spill = engine.getSpillRange(col, row, sheet);
    const now = spill ? sizeOf(boxOf(spill)) : { rows: 1, cols: 1 };
    const { rows, cols } = block ? sizeOf(block) : { rows: 1, cols: 1 };
    if (rows !== now.rows || cols !== now.cols) return false;
    const worksheet = this.known.get(sheet)?.worksheet;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if ((r || c) && !this.isSame(engine.getValue(col + c, row + r, sheet), cellValueOf(worksheet?.findCell(row + r + 1, col + c + 1)?.stored) ?? '')) return false;
    }
    return true;
  }

  /** The sheet in a copy of the workbook, opened there only now that something on it is different. */
  private target(workbook: Workbook, sheet: string): Worksheet | undefined {
    const target = workbook.getWorksheet(sheet);
    const known = this.known.get(sheet)?.worksheet;
    if (target && !target.opened && known) target.openAs(known);
    return target;
  }

  private writeArray(target: Worksheet, anchor: Cell, sheet: string, block: Range): void {
    const stored = anchor.stored as FormulaValue;
    const array = encodeRange(block);
    // An array formula of the file that nobody edited stays of the kind it was.
    if (stored.array !== array) {
      anchor.stored = stored.with({ array, dynamic: stored.array === undefined || stored.dynamic });
      target.content.arrayRanges = undefined;
    }
    for (let row = block.top; row <= block.bottom; row++) for (let col = block.left; col <= block.right; col++) {
      if (row === anchor.row && col === anchor.col) continue;
      const value = this.engine.getValue(col - 1, row - 1, sheet);
      const cell = target.getCell(row, col);
      if (cell.master === cell && !this.isSame(value, cellValueOf(cell.stored))) cell.setCachedValue(typeof value === 'string' ? value : cellInput(value));
    }
  }

  /** Empty the cells that the file's arrays had filled and today's don't. */
  private emptyArrays(name: string, { worksheet, arrays }: KnownSheet, workbook: Workbook): void {
    const accessor = this.accessor(name);
    for (const { top, left, bottom, right } of arrays) {
      for (const { number, cells } of worksheet.content.rows.within(top, bottom)) {
        for (let col = left; col <= Math.min(right, cells.length); col++) {
          const stored = cells[col - 1]?.stored;
          if (isBlank(stored) || stored instanceof FormulaValue || (number === top && col === left)) continue;
          if (this.engine.getSpillRange(col - 1, number - 1, name) || this.engine.hasFormula(col - 1, number - 1, name) || !isBlank(accessor.getCellValue(col - 1, number - 1))) continue;
          const cell = this.target(workbook, name)?.findCell(number, col);
          if (cell && cell.master === cell) cell.setCachedValue(null);
        }
      }
    }
  }
}

/** The result a file has for a formula, as rows for an array. */
function storedResult(worksheet: Worksheet, stored: FormulaValue): unknown {
  const block = arrayBlock(stored);
  if (!block) return cellValueOf(stored.result);
  const { rows, cols } = sizeOf(block);
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) =>
    r || c ? cellValueOf(worksheet.findCell(block.top + r, block.left + c)?.stored) ?? '' : cellValueOf(stored.result)));
}
