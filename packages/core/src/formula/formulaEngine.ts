/**
 * FormulaEngine  -  orchestrates parser, evaluator, dependency graph, and formula storage.
 */

import { isWhole, SHEET_COLS, SHEET_ROWS } from './wholeReferences';
import type {
  IFormulaEngineConfig,
  IRecalcResult,
  IFormulaFunction,
  IFormulaContext,
  IGridDataAccessor,
  CellKey,
  ICellAddress,
  ICellRange,
  ASTNode,
  RangeNode,
  IAuditEntry,
  IAuditTrail,
  ISpillRange,
  IDetachedEvaluationOptions,
  IFormulaCellChange,
  IKnownFormula,
  IFormulaShift,
  IFormulaTable,
} from './types';
import { areasOf, isReference } from './references';
import { areaOf } from './arguments';
import { lookupResultCell } from './functions/lookup';
import { SpillStore } from './spillStore';
import { FormulaError } from './types';
import { tokenize } from './tokenizer';
import { parse } from './parser';
import { FormulaEvaluator, takesOneValue } from './evaluator';
import { DependencyGraph } from './dependencyGraph';
import type { IRangeDependency } from './dependencyGraph';
import { createBuiltInFunctions } from './functions';
import { MAX_FORMULA_DEPTH, MAX_RANGE_CELLS } from './limits';
export { MAX_RANGE_CELLS } from './limits';
import { toCellKey, fromCellKey } from './cellAddressUtils';

/** Shared empty cycle set, so recalcCells can default without allocating. */
const NOT_COMPUTED = Symbol('not computed');
const EMPTY_CYCLIC: ReadonlySet<CellKey> = Object.freeze(new Set<CellKey>());

/**
 * Functions whose references are computed at evaluation time, so the
 * dependency graph can't see them. Formulas using them recalc on every change.
 */
const DYNAMIC_REFERENCE_FUNCTIONS = new Set(['INDIRECT', 'OFFSET', ':']);
/** These can leave out hidden rows. */
const VISIBLE_ROW_FUNCTIONS = new Set(['SUBTOTAL', 'AGGREGATE']);
const VOLATILE_FUNCTIONS: ReadonlySet<string> = new Set([...DYNAMIC_REFERENCE_FUNCTIONS, 'RAND', 'RANDBETWEEN', 'RANDARRAY', 'NOW', 'TODAY']);

/** Empty text in the data is a blank cell. It is only text when a formula comes to it, and then it can't be added up. */
function dataValue(accessor: IGridDataAccessor | undefined, col: number, row: number): unknown {
  const value = accessor?.getCellValue(col, row);
  return value === '' && !accessor?.hasEmptyText ? null : value;
}

/** Upper bound on range cells expanded when listing audit precedents. */
const MAX_AUDIT_RANGE_CELLS = 10_000;

interface EngineContext extends IFormulaContext {
  /** Cells found to depend on themselves through INDIRECT or OFFSET. */
  circular: ReadonlySet<CellKey>;
  /** Formulas that have their value in this pass, so that none is calculated twice. */
  evaluated: Set<CellKey>;
  getFreshCellValue(address: ICellAddress): unknown;
  getFreshRangeValues(range: ICellRange): unknown[][];
  getFreshArrayRangeValues(range: ICellRange): unknown[][];
}

const REF_ERROR_NODE: ASTNode = { kind: 'error', error: /* @__PURE__ */ new FormulaError('#REF!', 'Reference out of range') };

/** These answer about where cells are and not about what is in them. */
const POSITION_FUNCTIONS = new Set(['ROW', 'ROWS', 'COLUMN', 'COLUMNS', 'AREAS']);

/** What these answer can change when rows or columns come or go, also when they read the same cells as before. */
const PLACE_FUNCTIONS: ReadonlySet<string> = new Set([...POSITION_FUNCTIONS, ...VISIBLE_ROW_FUNCTIONS, 'CELL', 'FORMULATEXT', 'INFO', 'SHEET', 'SHEETS']);
/** With a third argument these go on past the end of it, if the first is longer. */
const EXTENDING_FUNCTIONS: ReadonlySet<string> = new Set(['SUMIF', 'AVERAGEIF', 'LOOKUP']);

/**
 * Whether a call only takes the place of its argument `index`, so that a
 * formula can name its own cell there: =ROW(A1), =SUM(B1:OFFSET(B4,-1,0)) in
 * B4 and =SUM(C1:INDEX(C:C,ROW()-1)) in column C.
 */
const takesPlace = (name: string, index: number, isEndOfRange: boolean) =>
  POSITION_FUNCTIONS.has(name) || (index === 0 && (name === 'OFFSET' || (isEndOfRange && name === 'INDEX')));

/** A formula led to a cell that has to be calculated before it, because too many are waiting for each other already. */
class CalculateFirst extends Error {
  constructor(readonly key: CellKey) { super('Another cell comes first'); }
}

function cellUpdate(cellKey: CellKey, oldValue: unknown, newValue: unknown): IRecalcResult['updatedCells'][number] {
  return { cellKey, ...fromCellKey(cellKey), oldValue, newValue };
}

function shiftAddress(a: ICellAddress, dCol: number, dRow: number): ICellAddress | null {
  const col = a.absCol ? a.col : a.col + dCol;
  const row = a.absRow ? a.row : a.row + dRow;
  if (col < 0 || row < 0 || col >= SHEET_COLS || row >= SHEET_ROWS) return null;
  return col === a.col && row === a.row ? a : { ...a, col, row };
}

/** Copy of `node` with relative references moved by (dCol, dRow); off-sheet references become #REF!. */
function shiftReferences(node: ASTNode, dCol: number, dRow: number): ASTNode {
  if (dCol === 0 && dRow === 0) return node;
  switch (node.kind) {
    case 'spillRef':
    case 'cellRef': {
      const address = shiftAddress(node.address, dCol, dRow);
      return address ? { ...node, address } : REF_ERROR_NODE;
    }
    case 'range': {
      const start = shiftAddress(node.start, dCol, dRow);
      const end = shiftAddress(node.end, dCol, dRow);
      return start && end ? { ...node, start, end } : REF_ERROR_NODE;
    }
    case 'functionCall':
      return { ...node, args: node.args.map((a) => shiftReferences(a, dCol, dRow)) };
    case 'binaryOp':
      return { ...node, left: shiftReferences(node.left, dCol, dRow), right: shiftReferences(node.right, dCol, dRow) };
    case 'unaryOp':
      return { ...node, operand: shiftReferences(node.operand, dCol, dRow) };
    case 'areas':
      return { ...node, areas: node.areas.map((area) => shiftReferences(area, dCol, dRow)) };
    default:
      return node;
  }
}

/** Formulas on a sheet mean that sheet where they name none. */
function placeOnSheet(node: ASTNode, sheet: string): ASTNode {
  const place = (address: ICellAddress): ICellAddress => address.sheet === undefined ? { ...address, sheet } : address;
  switch (node.kind) {
    case 'spillRef':
    case 'cellRef':
      return { ...node, address: place(node.address) };
    case 'range':
      return { ...node, start: place(node.start), end: place(node.end) };
    case 'functionCall':
      return { ...node, args: node.args.map((arg) => placeOnSheet(arg, sheet)) };
    case 'unaryOp':
      return { ...node, operand: placeOnSheet(node.operand, sheet) };
    case 'areas':
      return { ...node, areas: node.areas.map((area) => placeOnSheet(area, sheet)) };
    case 'binaryOp': {
      // A long sum is deep on its left.
      const terms: Array<{ node: typeof node; right: ASTNode }> = [];
      let left: ASTNode = node;
      for (; left.kind === 'binaryOp'; left = left.left) terms.push({ node: left, right: placeOnSheet(left.right, sheet) });
      return terms.reduceRight<ASTNode>((sum, term) => ({ ...term.node, left: sum, right: term.right }), placeOnSheet(left, sheet));
    }
    default:
      return node;
  }
}

interface FormulaDependencies {
  cells: Set<CellKey>;
  ranges: IRangeDependency[];
  volatile: boolean;
  dynamicReferences: boolean;
  sheets: Set<string>;
  /** INDIRECT can come to any sheet. */
  anySheet: boolean;
  visibleRows: boolean;
}

/** Operators and elementwise functions broadcast to the largest input on each axis. */
function lookupVectorFits(vector: ASTNode, length: number): boolean {
  const stack = [vector];
  for (let node = stack.pop(); node; node = stack.pop()) {
    switch (node.kind) {
      case 'range':
        if (Math.abs(node.end.row - node.start.row) >= length || Math.abs(node.end.col - node.start.col) >= length) return false;
        break;
      case 'value':
        if (Array.isArray(node.value) && (node.value.length > length || node.value[0]?.length > length)) return false;
        break;
      case 'binaryOp': stack.push(node.left, node.right); break;
      case 'unaryOp': stack.push(node.operand); break;
      case 'functionCall': {
        const { name, args } = node;
        if (!args.length || !args.every((_, i) => takesOneValue(name, undefined, i))) return false;
        stack.push(...args);
        break;
      }
      case 'spillRef': case 'name': case 'areas': return false;
    }
  }
  return true;
}

/**
 * Extract all cell and range references from an AST node (for dependency
 * tracking). Ranges stay ranges: expanding `A1:A100000` into 100k keys made a
 * single formula freeze the page.
 */
function extractDependencies(node: ASTNode): FormulaDependencies {
  const cells = new Set<CellKey>();
  const ranges: IRangeDependency[] = [];
  let volatile = false;
  let dynamicReferences = false;
  const sheets = new Set<string>();
  let anySheet = false;
  let visibleRows = false;
  /** Calls such as INDEX in A1:INDEX(..). */
  const rangeEnds = new Set<ASTNode>();

  const stack = [node];
  while (stack.length) {
    const n = stack.pop();
    if (!n) break;
    switch (n.kind) {
      case 'spillRef':
      case 'cellRef':
        cells.add(toCellKey(n.address.col, n.address.row, n.address.sheet));
        if (n.address.sheet !== undefined) sheets.add(n.address.sheet);
        break;
      case 'range': {
        const minRow = Math.min(n.start.row, n.end.row);
        const maxRow = Math.max(n.start.row, n.end.row);
        const minCol = Math.min(n.start.col, n.end.col);
        const maxCol = Math.max(n.start.col, n.end.col);
        if (n.start.sheet !== undefined) sheets.add(n.start.sheet);
        if (minRow === maxRow && minCol === maxCol) {
          cells.add(toCellKey(minCol, minRow, n.start.sheet));
        } else {
          ranges.push({ sheet: n.start.sheet, minRow, maxRow, minCol, maxCol });
        }
        break;
      }
      case 'functionCall':
        if (VOLATILE_FUNCTIONS.has(n.name)) volatile = true;
        if (DYNAMIC_REFERENCE_FUNCTIONS.has(n.name)) dynamicReferences = true;
        if (n.name === 'INDIRECT') anySheet = true;
        if (VISIBLE_ROW_FUNCTIONS.has(n.name)) visibleRows = true;
        for (const [i, arg] of n.args.entries()) {
          if (takesPlace(n.name, i, rangeEnds.has(n)) && areasOf(arg).every((area) => area.kind === 'cellRef' || area.kind === 'range')) {
            for (const area of areasOf(arg)) {
              const { sheet } = area.kind === 'cellRef' ? area.address : (area as RangeNode).start;
              if (sheet !== undefined) sheets.add(sheet);
            }
          } else {
            if (n.name === ':') rangeEnds.add(arg);
            stack.push(arg);
          }
        }
        if (n.name === 'LOOKUP' && n.args[1] && n.args[2] && isReference(n.args[2])) {
          const vector = n.args[1], result = areaOf(n.args[2]);
          const source = vector.kind === 'value' && Array.isArray(vector.value)
            ? { rows: vector.value.length, cols: vector.value[0]?.length ?? 0 }
            : areaOf(vector);
          if (!result || (!source && !lookupVectorFits(vector, Math.max(result.rows, result.cols)))) {
            // A calculation decides which cells the result vector can reach.
            dynamicReferences = true;
            volatile = true;
          } else if (source && (result.rows === 1 || result.cols === 1)) {
            const length = Math.max(source.rows, source.cols);
            if (length > Math.max(result.rows, result.cols)) {
              const end = lookupResultCell(result, source.cols > source.rows, length - 1);
              // The extra cells can invalidate LOOKUP without necessarily being read.
              const start = lookupResultCell(result, source.cols > source.rows, Math.max(result.rows, result.cols));
              ranges.push({ sheet: end.sheet, invalidateOnly: true, minRow: start.row, minCol: start.col, maxRow: end.row, maxCol: end.col });
            }
          }
        } else if (n.name === 'SUMIF' || n.name === 'AVERAGEIF') {
          // The third argument is as large as the first, whatever it says.
          const [range, , target] = n.args;
          const at = target?.kind === 'range' ? target.start : target?.kind === 'cellRef' ? target.address : undefined;
          if (at && range?.kind === 'range') {
            stack.push({ ...range, start: at, end: { ...at, row: at.row + Math.abs(range.end.row - range.start.row), col: at.col + Math.abs(range.end.col - range.start.col) } });
          }
        }
        break;
      case 'binaryOp':
        stack.push(n.left, n.right);
        break;
      case 'unaryOp':
        stack.push(n.operand);
        break;
      case 'areas':
        stack.push(...n.areas);
        break;
      // number, string, boolean, error  -  no dependencies
    }
  }

  return { cells, ranges, volatile, dynamicReferences, sheets, anySheet, visibleRows };
}

/** Cells of ranges kept while formulas are calculated. */
const MAX_SHARED_CELLS = 5_000_000;

/** For an engine whose formulas are all on named sheets, or on one that has no accessor. */
const NO_CELLS: IGridDataAccessor = { getCellValue: () => undefined, getRowCount: () => 0, getColumnCount: () => 0 };

/** Where the formulas of a sheet are. */
interface FormulaCells {
  /** By column and row, with their value (`NOT_COMPUTED` until it has one), for reading ranges quickly. */
  byCol: Map<number, Map<number, unknown>>;
  /** The farthest there was, so that a range can go past the data. */
  maxRow: number;
  maxCol: number;
}
const NO_FORMULAS: Readonly<FormulaCells> = { byCol: new Map(), maxRow: -1, maxCol: -1 };

/**
 * Calculates formulas and keeps their results. They are those of a grid, which
 * passes an accessor for its cells, or of the sheets that `registerSheet`
 * makes known: then every method takes the name of the sheet as well, and one
 * engine knows how the formulas of a whole workbook depend on each other.
 */
export class FormulaEngine {
  private readonly spills = new SpillStore();
  private readonly pendingSpillUpdates: IRecalcResult['updatedCells'] = [];
  private readonly pendingSpillChanges = new Set<CellKey>();
  private readonly formulas = new Map<CellKey, string>();
  private readonly parsedFormulas = new Map<CellKey, ASTNode>();
  private readonly values = new Map<CellKey, unknown>();
  private readonly depGraph = new DependencyGraph();
  private readonly evaluator: FormulaEvaluator;
  private readonly maxRangeCells: number;
  private readonly namedRanges = new Map<string, string>();
  private readonly sheetAccessors = new Map<string, IGridDataAccessor>();
  /** Sheet names in lower case, with how the engine calls each: `data!A1` is on the sheet "Data". */
  private readonly sheetIds = new Map<string, string>();
  /** Formula cells using INDIRECT/OFFSET; recalculated on every change. */
  private readonly dynamicReferenceCells = new Set<CellKey>();
  private readonly volatileCells = new Set<CellKey>();
  private readonly visibleRowCells = new Set<CellKey>();
  /** Formulas that stand for other cells when there are other sheets: SUM(Jan:Mar!B2), or names of one sheet. */
  private readonly sheetSetCells = new Set<CellKey>();
  /** Formulas that use names. */
  private readonly nameCells = new Set<CellKey>();
  /** The functions that aren't of this engine. */
  private readonly ownFunctions = new Set<string>();
  /** Formulas that depend on themselves, as of when they were last calculated. */
  private readonly circularCells = new Set<CellKey>();
  /** Whether sheets came or went, or their names changed, since those formulas were read. */
  private hasOtherSheets = false;
  /** Sheets named in any formula so far, or undefined once INDIRECT can come to all of them. */
  private readSheets: Set<string> | undefined = new Set();
  private lastAccessor?: IGridDataAccessor;
  /** By sheet, '' for the grid's own. */
  private readonly formulaCells = new Map<string, FormulaCells>();
  private readonly blankAsZero: boolean;
  /** Taken in, and not calculated yet. */
  private readonly waiting = new Set<CellKey>();
  /** Formulas that the engine can't calculate, and whose result was given. */
  private readonly fixed = new Set<CellKey>();
  /** One of them had a result that is out of date. */
  private hasStaleFixed = false;
  private readonly sheetNames = new Map<string, ReadonlyMap<string, string>>();
  private readonly iterations: { count: number; maxChange: number } | undefined;
  /** Tables that formulas know. They are only looked at when a formula names one. */
  private tables: () => readonly IFormulaTable[];

  constructor(config?: IFormulaEngineConfig) {
    const builtIns = createBuiltInFunctions();
    if (config?.customFunctions) {
      for (const [name, fn] of Object.entries(config.customFunctions)) {
        builtIns.set(name.toUpperCase(), fn);
        this.ownFunctions.add(name.toUpperCase());
      }
    }
    if (config?.namedRanges) {
      for (const [name, ref] of Object.entries(config.namedRanges)) {
        this.namedRanges.set(name.toUpperCase(), ref);
      }
    }
    this.iterations = config?.iterations;
    this.tables = () => {
      const tables = (typeof config?.tables === 'function' ? config.tables() : config?.tables ?? []).map((table) => table.sheet === undefined ? table : { ...table, sheet: this.sheetId(table.sheet) });
      this.tables = () => tables;
      return tables;
    };
    this.maxRangeCells = config?.limits?.maxRangeCells ?? MAX_RANGE_CELLS;
    this.evaluator = new FormulaEvaluator(builtIns, config?.limits, config?.date1904);
    this.blankAsZero = config?.blankAsZero ?? false;
  }

  /**
   * Set or clear a formula for a cell.
   */
  setFormula(col: number, row: number, formula: string | null, accessor: IGridDataAccessor, sheet?: string): IRecalcResult {
    return this.update([{ col, row, sheet, formula: formula || null }], accessor);
  }

  /**
   * Take in formulas with the results they had, without calculating any. The
   * next `update` calculates those that need it: they have no result, or one
   * that is stale, or they have a new one every time, like NOW(). A formula that
   * the engine can't calculate, for example with a function it doesn't know,
   * keeps its result.
   *
   * With `shift` the results are those from before rows or columns came or went,
   * and the formulas are as they are now, with references that moved along.
   * Formulas that can come to something else since then are calculated.
   */
  take(formulas: readonly IKnownFormula[], accessor: IGridDataAccessor = this.lastAccessor ?? NO_CELLS, shift?: IFormulaShift): void {
    this.lastAccessor = accessor;
    const moved = shift && { ...shift, sheet: shift.sheet === undefined ? undefined : this.sheetId(shift.sheet) };
    const known: Array<{ key: CellKey; result: unknown }> = [];
    for (const { col, row, sheet, formula, result, isStale = false } of formulas) {
      const key = this.keyOf(col, row, sheet);
      this.rememberFormula(key, formula);
      if (result !== undefined) {
        known.push({ key, result });
        if (!this.isKnown(this.parsedFormulas.get(key))) { this.fixed.add(key); this.hasStaleFixed ||= isStale || shift !== undefined; continue; }
        const isOld = isStale || this.volatileCells.has(key) || (moved && (Array.isArray(result) || (result instanceof FormulaError && result.type === '#SPILL!') || this.canDiffer(key, moved)));
        if (!isOld) continue;
      }
      this.waiting.add(key);
    }
    // Known arrays are no change.
    const spilled = new Set(this.pendingSpillChanges);
    for (const { key, result } of known) {
      this.applyResult(key, result, accessor, []);
      // Another formula or a value came in the way of the array.
      if (Array.isArray(result) && !this.spills.ranges.has(key) && !this.fixed.has(key)) this.waiting.add(key);
    }
    this.pendingSpillChanges.clear();
    for (const key of spilled) this.pendingSpillChanges.add(key);
  }

  /** Whether a formula can come to something else after rows or columns came or went. */
  private canDiffer(key: CellKey, { sheet, axis, index, count }: { sheet: string | undefined; axis: 'row' | 'col'; index: number; count: number }): boolean {
    if (this.nameCells.has(key) || this.sheetSetCells.has(key)) return true;
    // Where the new ones are, or the two that are next to each other now.
    const [first, last] = count > 0 ? [index, index + count - 1] : [index - 1, index];
    const own = fromCellKey(key);
    const at = own[axis];
    const ownShift = own.sheet === sheet && at >= index ? count : 0;
    const isIn = (place: number, from: number, to: number) => place >= from && place <= to;
    const ast = this.parsedFormulas.get(key);
    const stack = ast ? [ast] : [];
    for (let node = stack.pop(); node; node = stack.pop()) {
      switch (node.kind) {
        case 'number': case 'string': case 'boolean': break;
        case 'cellRef':
          // It can be what is left of a range.
          if (count < 0 && node.address.sheet === sheet && isIn(node.address[axis], first, last)) return true;
          break;
        case 'range': {
          const from = Math.min(node.start[axis], node.end[axis]), to = Math.max(node.start[axis], node.end[axis]);
          const isThere = node.start.sheet === sheet;
          if (isThere && to >= first && from <= last) return true;
          // Where one value is wanted, it is the one in the same row or column as the formula.
          const shift = isThere && to >= index ? count : 0;
          if (shift !== ownShift && (isIn(at, from, to) || isIn(at - ownShift, from - shift, to - shift))) return true;
          break;
        }
        case 'functionCall':
          if (PLACE_FUNCTIONS.has(node.name) || this.ownFunctions.has(node.name) || (EXTENDING_FUNCTIONS.has(node.name) && node.args.length > 2)) return true;
          stack.push(...node.args);
          break;
        case 'binaryOp': stack.push(node.left, node.right); break;
        case 'unaryOp': stack.push(node.operand); break;
        case 'areas': stack.push(...node.areas); break;
        default: return true;
      }
    }
    return false;
  }

  /** Whether there are formulas from `take` that still have to be calculated. */
  get isWaiting(): boolean {
    return this.waiting.size > 0;
  }

  /**
   * Cells changed: formulas were set or removed, or there are other values.
   * Calculates the new formulas and all that depends on the cells, each once.
   */
  update(cells: readonly IFormulaCellChange[], accessor: IGridDataAccessor = this.lastAccessor ?? NO_CELLS): IRecalcResult {
    this.lastAccessor = accessor;
    const updatedCells: IRecalcResult['updatedCells'] = [];
    const calculate = new Set([...this.waiting, ...this.readForSheets()]);
    this.waiting.clear();
    const changed: CellKey[] = [...calculate];
    for (const { col, row, sheet, formula } of cells) {
      const key = this.keyOf(col, row, sheet);
      changed.push(key);
      if (formula) {
        this.rememberFormula(key, formula);
        calculate.add(key);
      } else if (formula !== undefined && this.formulas.has(key)) {
        const oldValue = this.values.get(key);
        this.applyResult(key, undefined, accessor, updatedCells);
        this.forgetFormula(key);
        calculate.delete(key);
        this.depGraph.removeDependencies(key);
        if (oldValue !== undefined) updatedCells.push(cellUpdate(key, oldValue, undefined));
      }
    }
    for (const key of this.pendingSpillChanges) changed.push(key);
    const plan = this.depGraph.getRecalcPlanBatch(changed, new Set([...calculate, ...this.volatileCells, ...this.spills.affected(changed), ...this.spills.affected(this.pendingSpillChanges, true)]));
    if (plan.order.length === 0 && updatedCells.length === 0) return { updatedCells };
    this.recalcCells(plan.order, accessor, updatedCells, plan.cyclic);
    return this.recalcResult(updatedCells);
  }

  /** Rows were hidden or shown, which SUBTOTAL and AGGREGATE can take into account. */
  onRowVisibilityChanged(accessor: IGridDataAccessor = this.lastAccessor ?? NO_CELLS): IRecalcResult {
    const cells = this.dynamicReferenceCells.size ? [...this.visibleRowCells, ...this.dynamicReferenceCells] : this.visibleRowCells;
    return this.recalculate(cells, accessor);
  }

  /** Calculate these formulas again, and what depends on them. */
  private recalculate(cells: Iterable<CellKey>, accessor: IGridDataAccessor): IRecalcResult {
    this.lastAccessor = accessor;
    const plan = this.depGraph.getRecalcPlanBatch([], cells);
    if (!plan.order.length) return { updatedCells: [] };
    const updatedCells: IRecalcResult['updatedCells'] = [];
    this.recalcCells(plan.order, accessor, updatedCells, plan.cyclic);
    return this.recalcResult(updatedCells);
  }

  /**
   * Notify the engine that a non-formula cell's value changed.
   * Pass `sheet` when the cell belongs to a registered sheet rather than the main grid.
   */
  onCellChanged(col: number, row: number, accessor: IGridDataAccessor, sheet?: string): IRecalcResult {
    return this.update([{ col, row, sheet }], accessor);
  }

  /**
   * Batch notify: multiple cells changed. A cell with `sheet` belongs to that
   * registered sheet rather than the main grid.
   */
  onCellsChanged(cells: Array<{ col: number; row: number; sheet?: string }>, accessor: IGridDataAccessor): IRecalcResult {
    return this.update(cells.map(({ col, row, sheet }) => ({ col, row, sheet })), accessor);
  }

  /**
   * Get the current computed value for a cell.
   */
  getValue(col: number, row: number, sheet?: string): unknown | undefined {
    const key = this.keyOf(col, row, sheet);
    return this.spills.owners.has(key) ? this.spills.getValue(key) : this.values.get(key);
  }

  /** Spill containing this cell, including its editable formula anchor. */
  getSpillRange(col: number, row: number, sheet?: string): ISpillRange | undefined {
    return this.spills.getRange(this.keyOf(col, row, sheet));
  }

  /**
   * Get the formula string for a cell.
   */
  getFormula(col: number, row: number, sheet?: string): string | undefined {
    return this.formulas.get(this.keyOf(col, row, sheet));
  }

  /**
   * Check if a cell has a formula.
   */
  hasFormula(col: number, row: number, sheet?: string): boolean {
    return this.formulas.has(this.keyOf(col, row, sheet));
  }

  /**
   * Register a custom function at runtime.
   */
  registerFunction(name: string, fn: IFormulaFunction): void {
    this.evaluator.registerFunction(name, fn);
    this.ownFunctions.add(name.toUpperCase());
  }

  /**
   * Add functions when there are formulas already. Returns the formulas that
   * couldn't be calculated without them. They keep what they came to until
   * something changes, or until they are given to `take` without a result.
   */
  addFunctions(functions: Record<string, IFormulaFunction>): Array<{ col: number; row: number; sheet?: string; formula: string }> {
    const isUnknown = (key: CellKey) => !this.isKnown(this.parsedFormulas.get(key));
    const unknown = [...this.formulas.keys()].filter(isUnknown);
    for (const [name, fn] of Object.entries(functions)) this.registerFunction(name, fn);
    this.evaluator.lacksFunctions = this.hasStaleFixed = false;
    const known = unknown.filter((key) => !isUnknown(key));
    for (const key of known) this.fixed.delete(key);
    return known.map((key) => ({ ...fromCellKey(key), formula: this.formulas.get(key) ?? '' }));
  }

  /** Whether a formula needs a function that isn't here, to come to anything or to be up to date. */
  get lacksFunctions(): boolean {
    return this.evaluator.lacksFunctions || this.hasStaleFixed;
  }

  /**
   * Full recalculation of all formulas.
   */
  recalcAll(accessor: IGridDataAccessor = this.lastAccessor ?? NO_CELLS): IRecalcResult {
    this.readForSheets();
    return this.recalculate(this.formulas.keys(), accessor);
  }

  /**
   * An evaluator for formulas that live in no cell (conditional formats,
   * validation rules). Each formula is written for `anchor`; evaluating it
   * for another cell shifts its relative references by the distance from the
   * anchor, as copying the formula there would (`$` parts stay). Reads the
   * engine's current values; stores nothing. Make a new evaluator after the
   * data or formulas change: it caches parsed formulas and volatile results.
   */
  createDetachedEvaluator(gridAccessor: IGridDataAccessor, options?: IDetachedEvaluationOptions): (formula: string, anchor: { col: number; row: number }, cell: { col: number; row: number }) => unknown {
    const baseContext = this.createContext(gridAccessor);
    const home = options?.home === undefined ? undefined : this.sheetId(options.home);
    const accessor = this.accessorOf(home, gridAccessor);
    const proposed = options?.proposed;
    const changes = new Map([...(options?.changes ?? []), ...(proposed ? [proposed] : [])].map(change => [toCellKey(change.col, change.row, home), {
      ...change, ast: typeof change.value === 'string' && change.value.startsWith('=') ? this.parseFormula(change.value, home) : undefined,
    }] as const));
    const sheet = options?.sheet && home === undefined ? this.sheetId(options.sheet) : undefined;
    const localAddress = (addr: ICellAddress): ICellAddress => sheet && addr.sheet === sheet ? { ...addr, sheet: undefined } : addr;
    const dependencies = (ast: ASTNode) => {
      const deps = extractDependencies(ast);
      if (sheet) {
        deps.cells = new Set([...deps.cells].map(key => { const addr = localAddress({ ...fromCellKey(key), absCol: false, absRow: false }); return toCellKey(addr.col, addr.row, addr.sheet); }));
        for (const range of deps.ranges) if (range.sheet === sheet) range.sheet = undefined;
      }
      return deps;
    };
    const parsed = new Map<string, ASTNode>();
    const proposals = [...changes].flatMap(([key, change]) => {
      if (!change.ast) return [];
      parsed.set(String(change.value), change.ast);
      const deps = dependencies(change.ast);
      this.noteSheets(deps);
      return [{ key, deps }];
    });
    // A cycle can pass through a sheet named only by a proposed formula.
    if (proposals.length) accessor.prepareFormulas?.();
    const graph = proposals.length && changes.size > 1 ? new DependencyGraph() : this.depGraph;
    if (graph !== this.depGraph) {
      for (const [key, ast] of this.parsedFormulas) if (!changes.has(key)) {
        const deps = dependencies(ast);
        graph.setDependencies(key, deps.cells, deps.ranges);
      }
      for (const { key, deps } of proposals) graph.setDependencies(key, deps.cells, deps.ranges);
    }
    const circular = proposals.some(({ key, deps }) => graph.wouldCreateCycle(key, deps.cells, deps.ranges));
    const localValues = new Map<string, unknown>();
    const localSpills = new SpillStore();
    const active = new Set<string>();
    const rawAccessor: IGridDataAccessor = { ...accessor, isCellOccupied: (col, row) => !changes.has(toCellKey(col, row, home)) && !!accessor.isCellOccupied?.(col, row), getCellValue: (col, row) => {
      const key = toCellKey(col, row, home);
      return changes.has(key) ? changes.get(key)?.value : accessor.getCellValue(col, row);
    } };
    let budgeted: IFormulaContext;
    const readCell = (address: ICellAddress): unknown => {
      const addr = localAddress(address);
      const key = toCellKey(addr.col, addr.row, addr.sheet);
      if (active.has(key)) return new FormulaError('#CIRC!');
      const change = changes.get(key);
      if (!change && this.fixed.has(key)) return this.values.get(key);
      const ast = change ? change.ast : this.parsedFormulas.get(key);
      if (change && !ast) return change.value;
      const source = addr.sheet === home ? rawAccessor : this.sheetAccessors.get(addr.sheet ?? '');
      if (!source) return new FormulaError('#REF!');
      if (ast) {
        if (localValues.has(key)) return localValues.get(key);
        active.add(key);
        try {
          const result = this.evaluator.evaluate(ast, { ...budgeted, currentCell: addr });
          const value = localSpills.put(key, result, source, child => changes.get(child)?.ast != null || (!changes.has(child) && this.formulas.has(child)));
          localValues.set(key, value);
          return value;
        } finally { active.delete(key); }
      }
      const owner = localSpills.owners.get(key) ?? this.spills.owners.get(key);
      if (owner) {
        if (this.fixed.has(owner) && !changes.has(owner)) return this.spills.getValue(key);
        const origin = fromCellKey(owner);
        readCell({ ...origin, absCol: false, absRow: false });
        if (localSpills.owners.has(key)) return localSpills.getValue(key);
      }
      return addr.sheet === home ? accessor.getCellValue(addr.col, addr.row) : dataValue(source, addr.col, addr.row);
    };
    const readRange = (range: ICellRange, preserveShape = false): unknown[][] => {
      const { sheet } = localAddress(range.start);
      const source = sheet === home ? accessor : this.sheetAccessors.get(sheet ?? '');
      if (!source) return [[new FormulaError('#REF!')]];
      const minRow = Math.min(range.start.row, range.end.row), minCol = Math.min(range.start.col, range.end.col);
      let maxRow = Math.max(range.start.row, range.end.row), maxCol = Math.max(range.start.col, range.end.col);
      if (!preserveShape || isWhole(range)) {
        const extent = preserveShape ? this.usedExtent(accessor) : this.spillExtent(sheet);
        for (const spill of localSpills.ranges.values()) {
          if (!preserveShape && spill.sheet !== sheet) continue;
          extent.row = Math.max(extent.row, spill.endRow); extent.col = Math.max(extent.col, spill.endCol);
        }
        maxRow = Math.min(maxRow, Math.max(source.getRowCount() - 1, extent.row));
        maxCol = Math.min(maxCol, Math.max(source.getColumnCount() - 1, extent.col));
      }
      if ((maxRow - minRow + 1) * (maxCol - minCol + 1) > this.maxRangeCells) throw new FormulaError('#VALUE!', 'Range too large');
      const values: unknown[][] = [];
      for (let r = minRow; r <= maxRow; r++) {
        const row: unknown[] = [];
        for (let c = minCol; c <= maxCol; c++) row.push(readCell({ ...range.start, row: r, col: c }));
        values.push(row);
      }
      return values;
    };
    const spillRange = (address: ICellAddress): ICellRange | FormulaError => {
      const addr = localAddress(address);
      const key = toCellKey(addr.col, addr.row, addr.sheet);
      if (!changes.has(key) && (this.fixed.has(key) || !this.parsedFormulas.has(key))) return baseContext.getSpillRange?.(addr) ?? new FormulaError('#REF!');
      const value = readCell(addr);
      if (value instanceof FormulaError) return value;
      const spill = localSpills.ranges.get(key);
      return spill ? { start: { ...address, col: spill.anchorCol, row: address.row }, end: { ...address, col: spill.endCol, row: address.row + spill.endRow - spill.anchorRow } } : new FormulaError('#REF!', 'Cell has no spill range');
    };
    const context: IFormulaContext = changes.size ? {
      ...baseContext, getCellValue: readCell, getRangeValues: range => readRange(range), getArrayRangeValues: range => readRange(range, true),
      getSpillRange: spillRange, getSpillValues: addr => { const range = spillRange(addr); return range instanceof FormulaError ? range : readRange(range, true); },
      getCellFormula: address => { const addr = localAddress(address), key = toCellKey(addr.col, addr.row, addr.sheet); return changes.has(key) ? changes.get(key)?.ast ? String(changes.get(key)?.value) : undefined : baseContext.getCellFormula?.(addr); },
    } : baseContext;
    return (formula, anchor, cell) => {
      if (circular) return new FormulaError('#CIRC!', 'Circular reference detected');
      let ast = parsed.get(formula);
      if (!ast) {
        ast = this.parseFormula(formula, home);
        parsed.set(formula, ast);
        this.noteSheets(extractDependencies(ast));
        accessor.prepareFormulas?.();
      }
      const shifted = shiftReferences(ast, cell.col - anchor.col, cell.row - anchor.row);
      try {
        const prepare = changes.size ? (ctx: IFormulaContext) => {
          // All nested formulas share the rule's work limit and reference resolver.
          budgeted = ctx;
          const read = (key: CellKey) => readCell({ ...fromCellKey(key), absCol: false, absRow: false });
          for (const { key } of proposals) read(key);
          // A spill can reach cells that had no owner before this edit.
          if (this.spills.ranges.size) {
            const plan = this.depGraph.getRecalcPlanBatch([...changes.keys()], this.dynamicReferenceCells);
            for (const key of plan.order) if (this.spills.ranges.has(key)) read(key);
          }
          // Checking the proposed formula itself uses the value just calculated.
          if (proposals.length && cell.col === anchor.col && cell.row === anchor.row) {
            const key = toCellKey(cell.col, cell.row, home);
            if (changes.get(key)?.value === formula && localValues.has(key)) return { kind: 'value' as const, value: localSpills.arrays.get(key) ?? localValues.get(key) };
          }
        } : undefined;
        const result = this.evaluator.evaluate(shifted, { ...context, currentCell: { col: cell.col, row: cell.row, absCol: false, absRow: false, sheet: home } }, prepare);
        return Array.isArray(result) && !options?.preserveArrays ? result[0]?.[0] ?? null : result;
      } catch (err) {
        if (err instanceof FormulaError) return err;
        return new FormulaError('#VALUE!', err instanceof Error ? err.message : String(err));
      }
    };
  }

  /**
   * Clear all formulas and cached values.
   */
  clear(): void {
    this.spills.clear();
    this.pendingSpillChanges.clear();
    this.pendingSpillUpdates.length = 0;
    this.formulas.clear();
    this.parsedFormulas.clear();
    this.fixed.clear();
    this.waiting.clear();
    this.values.clear();
    this.depGraph.clear();
    this.dynamicReferenceCells.clear();
    this.sheetSetCells.clear();
    this.nameCells.clear();
    this.circularCells.clear();
    this.volatileCells.clear();
    this.visibleRowCells.clear();
    this.readSheets = new Set();
    this.formulaCells.clear();
  }

  /** How many cells have a formula. */
  get formulaCount(): number {
    return this.formulas.size;
  }

  /**
   * Get all formula entries for serialization.
   */
  getAllFormulas(): Array<{ col: number; row: number; formula: string; sheet?: string }> {
    return [...this.formulas].map(([key, formula]) => ({ ...fromCellKey(key), formula }));
  }

  /**
   * Whether the engine knows every function, name and sheet of a formula, so
   * that it can say what it comes to.
   */
  canCalculate(formula: string, sheet?: string): boolean {
    return this.isKnown(this.parseFormula(formula, sheet));
  }

  private isKnown(formula: ASTNode | undefined): boolean {
    const stack = formula ? [formula] : [];
    const isKnownSheet = (name: string | undefined) => name === undefined || this.sheetAccessors.has(name);
    for (let node = stack.pop(); node; node = stack.pop()) {
      switch (node.kind) {
        case 'error':
          if (node.error.type === '#NAME?' || node.error.type === '#ERROR!') return false;
          break;
        case 'spillRef':
        case 'cellRef': if (!isKnownSheet(node.address.sheet)) return false; break;
        case 'range': if (!isKnownSheet(node.start.sheet)) return false; break;
        case 'functionCall':
          if (!this.evaluator.hasFunction(node.name)) return false;
          stack.push(...node.args);
          break;
        case 'binaryOp': stack.push(node.left, node.right); break;
        case 'unaryOp': stack.push(node.operand); break;
        case 'areas': stack.push(...node.areas); break;
      }
    }
    return true;
  }

  /** The sheets that formulas have named so far. Undefined when there can be any, because of INDIRECT. */
  get sheetsRead(): ReadonlySet<string> | undefined {
    return this.readSheets;
  }

  /**
   * Bulk-load formulas. Recalculates everything.
   */
  loadFormulas(
    formulas: ReadonlyArray<IFormulaCellChange & { formula: string }>,
    accessor: IGridDataAccessor = this.lastAccessor ?? NO_CELLS
  ): IRecalcResult {
    const previousValues = new Map(this.values);
    for (const key of this.spills.owners.keys()) previousValues.set(key, this.spills.getValue(key));
    this.clear();

    // Also report cells that a formula or an array has left (host undo and
    // structure edits use this path).
    const result = this.update(formulas, accessor);
    const updates = new Map(result.updatedCells.map(cell => [cell.cellKey, { ...cell, oldValue: previousValues.get(cell.cellKey) }]));
    for (const [key, oldValue] of previousValues) {
      if (!updates.has(key)) updates.set(key, cellUpdate(key, oldValue, this.spills.owners.has(key) ? this.spills.getValue(key) : this.values.get(key)));
    }
    return { spillRanges: [], ...result, updatedCells: [...updates.values()] };
  }

  // --- Named Ranges ---

  /**
   * Define a named range (e.g. "Revenue"  to  "A1:A10").
   */
  defineNamedRange(name: string, ref: string): void {
    this.namedRanges.set(name.toUpperCase(), ref);
    this.refreshNamedRanges();
  }

  /**
   * Remove a named range by name.
   */
  removeNamedRange(name: string): void {
    this.namedRanges.delete(name.toUpperCase());
    this.refreshNamedRanges();
  }

  /**
   * Get all named ranges as a Map (name  to  ref).
   */
  getNamedRanges(): ReadonlyMap<string, string> {
    return this.namedRanges;
  }

  private refreshNamedRanges(): void {
    for (const [key, formula] of this.formulas) this.rememberFormula(key, formula, true);
    if (this.lastAccessor) this.recalcAll(this.lastAccessor);
  }

  // --- Sheet Accessors ---

  /**
   * Register a data accessor for a named sheet (for cross-sheet references, or
   * for formulas on it). `namedRanges` are the names that its formulas know,
   * when they aren't the engine's own.
   */
  registerSheet(name: string, accessor: IGridDataAccessor, namedRanges?: Record<string, string>): void {
    const id = this.sheetId(name);
    if (namedRanges || this.sheetNames.has(id) || !this.sheetAccessors.has(id)) this.hasOtherSheets = true;
    this.sheetAccessors.set(id, accessor);
    if (namedRanges) this.sheetNames.set(id, new Map(Object.entries(namedRanges).map(([key, ref]) => [key.toUpperCase(), ref])));
    else this.sheetNames.delete(id);
  }

  /**
   * Unregister a sheet accessor.
   */
  unregisterSheet(name: string): void {
    this.sheetAccessors.delete(this.sheetId(name));
    this.sheetNames.delete(this.sheetId(name));
    this.hasOtherSheets = true;
  }

  /** Read the formulas again that stand for other cells now that there are other sheets. Returns those that have to be calculated. */
  private readForSheets(): CellKey[] {
    if (!this.hasOtherSheets) return [];
    this.hasOtherSheets = false;
    const cells = [...this.sheetSetCells].filter((key) => !this.fixed.has(key));
    for (const key of cells) this.rememberFormula(key, this.formulas.get(key) ?? '');
    return cells;
  }

  /**
   * Recalculate every formula that reads from sheet `name`, plus their
   * dependents. Call after registering, replacing or unregistering a sheet,
   * or when its data changed and the changed cells aren't known.
   * `accessor` is the main grid's accessor.
   */
  onSheetChanged(name: string, accessor: IGridDataAccessor): IRecalcResult {
    const sheet = this.sheetId(name);
    const readers = new Set(this.readForSheets());
    for (const key of this.parsedFormulas.keys()) {
      if (this.volatileCells.has(key) || this.readsSheet(key, sheet)) readers.add(key);
    }
    return this.recalculate(readers, accessor);
  }

  // --- Formula Auditing ---

  /**
   * Get all cells that a cell depends on (deep, transitive precedents).
   */
  getPrecedents(col: number, row: number, sheet?: string): IAuditEntry[] {
    const key = this.keyOf(col, row, sheet);
    const result: IAuditEntry[] = [];
    const visited = new Set<CellKey>();
    const queue: CellKey[] = [];

    const enqueuePrecedents = (cell: CellKey): void => {
      for (const dep of this.depGraph.getDependencies(cell)) {
        if (!visited.has(dep)) {
          visited.add(dep);
          queue.push(dep);
        }
      }
      // Range references are expanded cell by cell, up to a bound, so audits
      // of huge ranges stay responsive.
      for (const range of this.depGraph.getRangeDependencies(cell)) {
        const cellCount = (range.maxRow - range.minRow + 1) * (range.maxCol - range.minCol + 1);
        if (cellCount > MAX_AUDIT_RANGE_CELLS) continue;
        for (let r = range.minRow; r <= range.maxRow; r++) {
          for (let c = range.minCol; c <= range.maxCol; c++) {
            const dep = toCellKey(c, r, range.sheet);
            if (!visited.has(dep)) {
              visited.add(dep);
              queue.push(dep);
            }
          }
        }
      }
    };

    // Seed with direct dependencies, then BFS
    enqueuePrecedents(key);
    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      if (current === undefined) continue;
      const parsed = fromCellKey(current);
      result.push({
        cellKey: current,
        col: parsed.col,
        row: parsed.row,
        formula: this.formulas.get(current),
        value: this.auditedValue(current),
      });
      enqueuePrecedents(current);
    }

    return result;
  }

  /**
   * Get all cells that depend on this cell (deep, transitive dependents).
   */
  getDependents(col: number, row: number, sheet?: string): IAuditEntry[] {
    const key = this.keyOf(col, row, sheet);
    const result: IAuditEntry[] = [];
    const visited = new Set<CellKey>();
    const queue: CellKey[] = [];

    // Seed with direct dependents
    const directDeps = this.depGraph.getDependents(key);
    for (const dep of directDeps) {
      if (!visited.has(dep)) {
        visited.add(dep);
        queue.push(dep);
      }
    }

    // BFS
    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      if (current === undefined) continue;
      const parsed = fromCellKey(current);
      result.push({
        cellKey: current,
        col: parsed.col,
        row: parsed.row,
        formula: this.formulas.get(current),
        value: this.auditedValue(current),
      });

      const deps = this.depGraph.getDependents(current);
      for (const dep of deps) {
        if (!visited.has(dep)) {
          visited.add(dep);
          queue.push(dep);
        }
      }
    }

    return result;
  }

  /**
   * Get a full audit trail for a cell: target + precedents + dependents.
   */
  getAuditTrail(col: number, row: number, sheet?: string): IAuditTrail {
    const key = this.keyOf(col, row, sheet);
    const target: IAuditEntry = {
      cellKey: key,
      col,
      row,
      formula: this.formulas.get(key),
      value: this.auditedValue(key),
    };

    return {
      target,
      precedents: this.getPrecedents(col, row, sheet),
      dependents: this.getDependents(col, row, sheet),
    };
  }

  // --- Private methods ---

  private auditedValue(key: CellKey): unknown {
    if (this.spills.owners.has(key)) return this.spills.getValue(key);
    if (this.values.has(key)) return this.values.get(key);
    const { col, row, sheet } = fromCellKey(key);
    return (sheet ? this.sheetAccessors.get(sheet) : this.lastAccessor)?.getCellValue(col, row);
  }

  /** Only a live recalculation supplies a cycle set and can update stored values. */
  private createContext(accessor: IGridDataAccessor, cyclic?: ReadonlySet<CellKey>): EngineContext {
    // Capture a single Date for all NOW()/TODAY() calls in this recalc cycle
    const contextNow = new Date();
    const evaluated = new Set<CellKey>();
    const active = new Set<CellKey>();
    const circular = new Set<CellKey>();
    const read = new Set<string>();
    const shared = new Map<string, unknown[][]>();
    let keptCells = 0;
    const calculate = (key: CellKey, ast: ASTNode): void => {
      active.add(key);
      let value: unknown;
      try {
        value = this.safeEvaluate(ast, { ...context, getCellValue: context.getFreshCellValue, getRangeValues: context.getFreshRangeValues, getArrayRangeValues: context.getFreshArrayRangeValues }, key);
      } finally { active.delete(key); }
      evaluated.add(key);
      this.applyResult(key, value, accessor);
    };
    /** Cells that wait for the next one in the line. */
    const waiting = new Set<CellKey>();
    /** A cell that formulas lead to can lead to the next, and so on for a whole column. Those far down that line go first. */
    const calculateInTurn = (key: CellKey): void => {
      const line = [key];
      while (line.length) {
        const next = line[line.length - 1] as CellKey;
        const ast = this.parsedFormulas.get(next);
        waiting.delete(next);
        if (!ast || evaluated.has(next)) { line.pop(); continue; }
        try {
          calculate(next, ast);
        } catch (error) {
          if (!(error instanceof CalculateFirst)) throw error;
          waiting.add(next);
          if (waiting.has(error.key)) {
            // It waits for itself.
            evaluated.add(error.key);
            this.applyResult(error.key, new FormulaError('#CIRC!', 'Dynamic circular reference'), accessor);
          } else line.push(error.key);
        }
      }
    };
    const readCell = (addr: ICellAddress, fresh = false): unknown => {
        const key = toCellKey(addr.col, addr.row, addr.sheet);
        const ast = this.parsedFormulas.get(key);
        if (cyclic && ast && !this.fixed.has(key) && (fresh || this.dynamicReferenceCells.has(key) || !this.values.has(key)) && !cyclic.has(key) && !this.circularCells.has(key) && !evaluated.has(key)) {
          if (active.has(key)) {
            // Everything since is part of the cycle, also a cell that would make a value of the error.
            let isInCycle = false;
            for (const each of active) { isInCycle ||= each === key; if (isInCycle) circular.add(each); }
            return new FormulaError('#CIRC!', 'Dynamic circular reference');
          }
          if (active.size) {
            if (waiting.has(key) || this.evaluator.level > MAX_FORMULA_DEPTH / 2) throw new CalculateFirst(key);
            calculate(key, ast);
          } else calculateInTurn(key);
        }
        if (this.spills.owners.has(key)) return this.spills.getValue(key);
        if (this.values.has(key)) return this.values.get(key);
        // Use sheet accessor if sheet is specified
        if (addr.sheet) {
          const sheetAccessor = this.sheetAccessors.get(addr.sheet);
          if (!sheetAccessor) return new FormulaError('#REF!', `Unknown sheet: ${addr.sheet}`);
          return dataValue(sheetAccessor, addr.col, addr.row);
        }
        return dataValue(accessor, addr.col, addr.row);
    };
    const readRange = (range: ICellRange, fresh = false, preserveShape = false): unknown[][] => {
        const result: unknown[][] = [];
        const sheet = range.start.sheet;
        const rangeAccessor = sheet
          ? this.sheetAccessors.get(sheet)
          : accessor;
        if (sheet && !rangeAccessor) {
          // Unknown sheet  -  return single-cell array with error
          return [[new FormulaError('#REF!', `Unknown sheet: ${sheet}`)]];
        }
        const minRow = Math.min(range.start.row, range.end.row);
        const minCol = Math.min(range.start.col, range.end.col);
        let maxRow = Math.max(range.start.row, range.end.row);
        let maxCol = Math.max(range.start.col, range.end.col);
        // Only materialise data/formula cells; logical dimensions stay in the AST.
        if (preserveShape && isWhole(range)) {
          const extent = this.usedExtent(accessor);
          maxRow = Math.min(maxRow, extent.row); maxCol = Math.min(maxCol, extent.col);
        }
        if (!preserveShape) {
        const extent = this.spillExtent(sheet);
        maxRow = Math.min(maxRow, Math.max((rangeAccessor?.getRowCount() ?? 0) - 1, extent.row));
        maxCol = Math.min(maxCol, Math.max((rangeAccessor?.getColumnCount() ?? 0) - 1, extent.col));
        }
        if (maxRow < minRow || maxCol < minCol) return [];
        const size = (maxRow - minRow + 1) * (maxCol - minCol + 1);
        if (size > this.maxRangeCells) throw new FormulaError('#VALUE!', 'Range too large');
        const formulaCells = this.formulaCells.get(sheet ?? '');
        const formulaRows = Array.from({ length: maxCol - minCol + 1 }, (_, offset) => formulaCells?.byCol.get(minCol + offset));
        // Without spills or OFFSET/INDIRECT, a computed value can be read as it is.
        const direct = !fresh && this.spills.owners.size === 0 && this.dynamicReferenceCells.size === 0;
        // Formulas are calculated after what they read, so all that read a range find the same values in it.
        // Those that find out later what they read ask for fresh values, and a new spill starts another pass.
        // The ranges of a running total are read once each and aren't kept.
        const key = !fresh && size >= 100 && !cyclic?.size ? `${minCol},${minRow},${maxCol},${maxRow},${sheet ?? ''}` : '';
        const kept = key ? shared.get(key) : undefined;
        if (kept) return kept;
        for (let r = minRow; r <= maxRow; r++) {
          const row: unknown[] = new Array(maxCol - minCol + 1);
          for (let c = minCol; c <= maxCol; c++) {
            if (direct) {
              const value = formulaRows[c - minCol]?.get(r);
              if (value !== undefined && value !== NOT_COMPUTED) { row[c - minCol] = value; continue; }
            }
            row[c - minCol] = formulaRows[c - minCol]?.has(r) || (this.spills.owners.size > 0 && this.spills.owners.has(toCellKey(c, r, sheet)))
              ? readCell({ col: c, row: r, absCol: false, absRow: false, sheet }, fresh)
              : dataValue(rangeAccessor, c, r);
          }
          result.push(row);
        }
        if (key) {
          if (!read.has(key)) read.add(key);
          else if (keptCells + size <= MAX_SHARED_CELLS) { shared.set(key, result); keptCells += size; }
        }
        return result;
    };
    const context: EngineContext = {
      circular, evaluated,
      getCellValue: readCell,
      getRangeValues: range => readRange(range),
      getArrayRangeValues: range => readRange(range, false, true),
      getFreshCellValue: addr => readCell(addr, true),
      getFreshRangeValues: range => readRange(range, true),
      getFreshArrayRangeValues: range => readRange(range, true, true),
      parseReference: (text, currentCell) => {
        const node = this.parseFormula(text, currentCell?.sheet, currentCell);
        const { sheet } = node.kind === 'range' ? node.start : node.kind === 'cellRef' ? node.address : {} as Partial<ICellAddress>;
        if (sheet !== undefined && !this.sheetAccessors.has(sheet)) return undefined;
        return node.kind === 'cellRef' || node.kind === 'range' || node.kind === 'spillRef' ? node : undefined;
      },
      getSpillRange: addr => {
        const key = toCellKey(addr.col, addr.row, addr.sheet);
        const value = readCell(addr);
        if (value instanceof FormulaError) return value;
        const spill = this.spills.ranges.get(key) ?? (addr.sheet ? this.sheetAccessors.get(addr.sheet)?.getSpillRange?.(addr.col, addr.row) : undefined);
        if (!spill || spill.anchorCol !== addr.col || spill.anchorRow !== addr.row) return new FormulaError('#REF!', 'Cell has no spill range');
        return { start: { ...addr, col: spill.anchorCol, row: spill.anchorRow }, end: { ...addr, col: spill.endCol, row: spill.endRow } };
      },
      getSpillValues: addr => {
        const range = context.getSpillRange?.(addr);
        if (!range || range instanceof FormulaError) return range ?? new FormulaError('#REF!', 'Cell has no spill range');
        return this.spills.arrays.get(toCellKey(addr.col, addr.row, addr.sheet)) ?? readRange(range, false, true);
      },
      now: () => contextNow,
      getCellFormula: (addr: ICellAddress): string | undefined => {
        const key = toCellKey(addr.col, addr.row, addr.sheet);
        return this.formulas.get(key);
      },
      isRowHidden: (row: number, sheet?: string): boolean => {
        const rowAccessor = sheet ? this.sheetAccessors.get(sheet) : accessor;
        return rowAccessor?.isRowHidden?.(row) ?? false;
      },
      isRowFiltered: (row, sheet) => (sheet ? this.sheetAccessors.get(sheet) : accessor)?.isRowFiltered?.(row) ?? false,
    };
    return context;
  }

  private recalcCells(
    order: CellKey[],
    accessor: IGridDataAccessor,
    updatedCells: IRecalcResult['updatedCells'],
    cyclic: ReadonlySet<CellKey> = EMPTY_CYCLIC
  ): void {
    let pending = order;
    let cycleCells = cyclic;
    for (let round = 0; round <= this.formulas.size + 1; round++) {
      const context = this.createContext(accessor, cycleCells);
      const oldValues = new Map(pending.map(key => [key, this.values.get(key)]));
      const cycle = [...cycleCells].filter((key) => this.parsedFormulas.has(key) && !this.fixed.has(key));
      for (const key of pending) this.circularCells.delete(key);
      for (const key of cycle) this.circularCells.add(key);
      for (const key of cycle) {
        // A calculation that goes on starts from where it was, or from 0.
        if (!this.iterations) this.applyResult(key, new FormulaError('#CIRC!', 'Circular reference detected'), accessor);
        else if (typeof this.values.get(key) !== 'number') this.applyResult(key, 0, accessor);
      }
      let isIterated = false;
      for (const key of pending) {
        const ast = this.parsedFormulas.get(key);
        if (!ast || this.fixed.has(key)) continue;
        const oldValue = oldValues.get(key);
        if (this.iterations && cycleCells.has(key) && !isIterated) {
          this.iterate(cycle, context, accessor, this.iterations);
          isIterated = true;
        }
        const update = cellUpdate(key, oldValue, undefined);
        updatedCells.push(update);
        // One that INDIRECT or OFFSET led to can have its value already.
        if (!cycleCells.has(key) && !context.evaluated.has(key)) {
          const result = this.safeEvaluate(ast, context, key);
          context.evaluated.add(key);
          this.applyResult(key, result, accessor, updatedCells);
        }
        update.newValue = this.values.get(key);
      }
      const changed = [...this.pendingSpillChanges];
      this.pendingSpillChanges.clear();
      if (!changed.length) break;
      const plan = this.depGraph.getRecalcPlanBatch(changed, new Set([...this.spills.affected(changed, true), ...this.dynamicReferenceCells]));
      pending = plan.order;
      cycleCells = plan.cyclic;
      if (!pending.length) break;
    }
  }

  /** Calculate cells that depend on each other again and again, from the top left as Excel does. */
  private iterate(cycle: CellKey[], context: IFormulaContext, accessor: IGridDataAccessor, { count, maxChange }: { count: number; maxChange: number }): void {
    const cells = cycle.map((key) => ({ key, ...fromCellKey(key) })).sort((a, b) => a.row - b.row || a.col - b.col);
    for (let pass = 0; pass < count; pass++) {
      let change = 0;
      for (const { key } of cells) {
        const before = this.values.get(key);
        this.applyResult(key, this.safeEvaluate(this.parsedFormulas.get(key) as ASTNode, context, key), accessor);
        const after = this.values.get(key);
        if (typeof before === 'number' && typeof after === 'number') change = Math.max(change, Math.abs(after - before));
        else if (!Object.is(before, after)) change = Number.POSITIVE_INFINITY;
      }
      if (change < maxChange) break;
    }
  }

  private recalcResult(updatedCells: IRecalcResult['updatedCells']): IRecalcResult {
    // Multiple dependency waves can touch the same cell. Report its first old
    // value and final new value, never intermediate caches.
    const cells = new Map<CellKey, IRecalcResult['updatedCells'][number]>();
    for (const cell of [...this.pendingSpillUpdates.splice(0), ...updatedCells]) {
      const previous = cells.get(cell.cellKey);
      cells.set(cell.cellKey, previous ? { ...cell, oldValue: previous.oldValue } : cell);
    }
    return { updatedCells: [...cells.values()], spillRanges: [...this.spills.ranges.values()] };
  }

  private sheetId(name: string): string {
    const key = name.toLowerCase();
    const known = this.sheetIds.get(key);
    if (known !== undefined) return known;
    this.sheetIds.set(key, name);
    return name;
  }

  /** In the order they were registered in. */
  private sheetsBetween(first: string, last: string): string[] {
    const sheets = [...this.sheetAccessors.keys()];
    const [a, b] = [sheets.indexOf(first), sheets.indexOf(last)];
    return a < 0 || b < 0 ? [] : sheets.slice(Math.min(a, b), Math.max(a, b) + 1);
  }

  /** Last row and column any sheet uses. The whole columns of `(A:A=1)*(Data!B:B)` have to be as long as each other. */
  private usedExtent(accessor: IGridDataAccessor): { col: number; row: number } {
    const extent = { col: -1, row: -1 };
    // A sheet that no formula mentions may not even have been read.
    const sheets = this.readSheets ? new Set([...this.readSheets, ...this.formulaCells.keys()]) : this.sheetAccessors.keys();
    for (const sheet of new Set([undefined, ...sheets])) {
      const each = this.accessorOf(sheet, accessor);
      const formulas = this.spillExtent(sheet);
      extent.row = Math.max(extent.row, formulas.row, each.getRowCount() - 1);
      extent.col = Math.max(extent.col, formulas.col, each.getColumnCount() - 1);
    }
    return extent;
  }

  private spillExtent(sheet?: string): { col: number; row: number } {
    let { maxCol: col, maxRow: row } = this.formulaCells.get(sheet ?? '') ?? NO_FORMULAS;
    for (const range of this.spills.ranges.values()) {
      if (range.sheet !== sheet) continue;
      col = Math.max(col, range.endCol); row = Math.max(row, range.endRow);
    }
    return { col, row };
  }

  private accessorOf(sheet: string | undefined, accessor: IGridDataAccessor): IGridDataAccessor {
    return sheet === undefined ? accessor : this.sheetAccessors.get(sheet) ?? NO_CELLS;
  }

  private keyOf(col: number, row: number, sheet: string | undefined): CellKey {
    return toCellKey(col, row, sheet && this.sheetId(sheet));
  }

  private applyResult(key: CellKey, result: unknown, accessor: IGridDataAccessor, updates: IRecalcResult['updatedCells'] = this.pendingSpillUpdates): void {
    const old = new Map(this.spills.children(key).map(child => [child, this.spills.getValue(child)]));
    this.spills.remove(key);
    for (const child of old.keys()) if (!this.formulas.has(child)) this.depGraph.removeDependencies(child);
    const cell = fromCellKey(key);
    let value = this.spills.put(key, result, this.accessorOf(cell.sheet, accessor), child => this.formulas.has(child));
    const range = this.spills.ranges.get(key);
    if (range && this.readsCells(key, range)) {
      this.spills.remove(key);
      value = new FormulaError('#CIRC!', 'A spilled range covers cells its formula reads');
    }
    this.values.set(key, value);
    const rows = this.formulaCells.get(cell.sheet ?? '')?.byCol.get(cell.col);
    if (rows?.has(cell.row)) rows.set(cell.row, value);
    const children = this.spills.children(key);
    for (const child of children) this.depGraph.setDependencies(child, new Set([key]));
    for (const child of new Set([...old.keys(), ...children])) {
      const oldValue = old.get(child), newValue = this.spills.getValue(child);
      if (!Object.is(oldValue, newValue)) {
        this.pendingSpillChanges.add(child);
        updates.push(cellUpdate(child, oldValue, newValue));
      }
    }
  }

  /** `onSheetSet` is told when the formula would be another one with other sheets, or other names on them. */
  private parseFormula(formula: string, sheet?: string, place?: { col: number; row: number }, onSheetSet?: () => void, onName?: () => void): ASTNode {
    // Strip leading '=' if present
    const expression = formula.startsWith('=') ? formula.slice(1) : formula;
    try {
      const id = sheet && this.sheetId(sheet);
      const { tables } = this;
      const node = parse(tokenize(expression), {
        names: id && this.sheetNames.get(id) || this.namedRanges,
        get tables() { return tables(); },
        sheetId: (name) => this.sheetId(name),
        ...(onName ? { onName } : {}),
        sheetsBetween: (first, last) => { onSheetSet?.(); return this.sheetsBetween(first, last); },
        namesOn: (name) => { onSheetSet?.(); return this.sheetNames.get(name) ?? this.namedRanges; },
        ...(place ? { cell: { col: place.col, row: place.row, absCol: false, absRow: false, ...(id ? { sheet: id } : {}) } } : {}),
      });
      return id ? placeOnSheet(node, id) : node;
    } catch (err) {
      const error = err instanceof FormulaError
        ? err
        : new FormulaError('#ERROR!', String(err));
      return { kind: 'error', error };
    }
  }

  /**
   * Evaluate without letting a throwing custom function or a runtime error
   * (e.g. out-of-memory RangeError) escape and leave the engine half-updated.
   */
  private safeEvaluate(ast: ASTNode, context: IFormulaContext, key?: CellKey): unknown {
    try {
      const address = key === undefined ? undefined : fromCellKey(key);
      if (key && this.dynamicReferenceCells.has(key) && 'getFreshCellValue' in context) {
        const freshContext = context as EngineContext;
        context = { ...context, getCellValue: freshContext.getFreshCellValue, getRangeValues: freshContext.getFreshRangeValues, getArrayRangeValues: freshContext.getFreshArrayRangeValues };
      }
      const result = this.evaluator.calculate(ast, address ? { ...context, currentCell: { ...address, absCol: false, absRow: false } } : context);
      if (key && (context as Partial<EngineContext>).circular?.has(key)) return new FormulaError('#CIRC!', 'Dynamic circular reference');
      if (Array.isArray(result)) {
        const cells = result.reduce((sum, row) => sum + (Array.isArray(row) ? row.length : this.maxRangeCells + 1), 0);
        if (cells > this.maxRangeCells) return new FormulaError('#VALUE!', 'Array too large');
        return this.blankAsZero ? result.map((row: unknown[]) => row.map((value) => value ?? 0)) : result;
      }
      return this.blankAsZero ? result ?? 0 : result;
    } catch (err) {
      if (err instanceof FormulaError) return err;
      if (err instanceof CalculateFirst) throw err;
      return new FormulaError('#VALUE!', err instanceof Error ? err.message : String(err));
    }
  }

  /** Take in a formula, in place of any that the cell had. Its value stays until it is calculated. */
  private rememberFormula(key: CellKey, formula: string, reparse = false): void {
    const { col, row, sheet } = fromCellKey(key);
    let dependsOnSheets = false, usesNames = false;
    const ast = this.parseFormula(formula, sheet, { col, row }, () => { dependsOnSheets = true; }, () => { usesNames = true; });
    if (dependsOnSheets) this.sheetSetCells.add(key);
    else this.sheetSetCells.delete(key);
    if (usesNames) this.nameCells.add(key);
    else this.nameCells.delete(key);
    const deps = extractDependencies(ast);
    this.formulas.set(key, formula);
    this.parsedFormulas.set(key, ast);
    if (!reparse || (this.fixed.has(key) && this.isKnown(ast))) this.fixed.delete(key);
    this.depGraph.setDependencies(key, deps.cells, deps.ranges);
    if (deps.dynamicReferences) this.dynamicReferenceCells.add(key);
    else this.dynamicReferenceCells.delete(key);
    if (deps.volatile) this.volatileCells.add(key);
    else this.volatileCells.delete(key);
    if (deps.visibleRows) this.visibleRowCells.add(key);
    else this.visibleRowCells.delete(key);
    this.noteSheets(deps);
    let cells = this.formulaCells.get(sheet ?? '');
    if (!cells) this.formulaCells.set(sheet ?? '', cells = { byCol: new Map(), maxRow: -1, maxCol: -1 });
    cells.maxRow = Math.max(cells.maxRow, row);
    cells.maxCol = Math.max(cells.maxCol, col);
    let rows = cells.byCol.get(col);
    if (!rows) cells.byCol.set(col, rows = new Map());
    if (!rows.has(row)) rows.set(row, NOT_COMPUTED);
  }

  private noteSheets({ sheets, anySheet }: FormulaDependencies): void {
    if (anySheet) this.readSheets = undefined;
    for (const sheet of sheets) this.readSheets?.add(sheet);
  }

  private forgetFormula(key: CellKey): void {
    this.formulas.delete(key);
    this.parsedFormulas.delete(key);
    this.fixed.delete(key);
    this.waiting.delete(key);
    this.values.delete(key);
    this.dynamicReferenceCells.delete(key);
    this.sheetSetCells.delete(key);
    this.nameCells.delete(key);
    this.circularCells.delete(key);
    this.volatileCells.delete(key);
    this.visibleRowCells.delete(key);
    const { col, row, sheet } = fromCellKey(key);
    const byCol = this.formulaCells.get(sheet ?? '')?.byCol;
    const rows = byCol?.get(col);
    if (rows?.delete(row) && rows.size === 0) byCol?.delete(col);
  }

  /** Whether the formula at `key` references one of these cells. */
  private readsCells(key: CellKey, { anchorCol, anchorRow, endCol, endRow, sheet: own }: ISpillRange): boolean {
    for (const dep of this.depGraph.getDependencies(key)) {
      const { col, row, sheet } = fromCellKey(dep);
      if (sheet === own && col >= anchorCol && col <= endCol && row >= anchorRow && row <= endRow) return true;
    }
    return this.depGraph.getRangeDependencies(key).some((range) => range.sheet === own && range.minCol <= endCol && range.maxCol >= anchorCol && range.minRow <= endRow && range.maxRow >= anchorRow);
  }

  /** Whether the formula at `key` references a cell or range on sheet `name`. */
  private readsSheet(key: CellKey, name: string): boolean {
    for (const dep of this.depGraph.getDependencies(key)) {
      if (fromCellKey(dep).sheet === name) return true;
    }
    for (const range of this.depGraph.getRangeDependencies(key)) {
      if (range.sheet === name) return true;
    }
    return false;
  }
}
