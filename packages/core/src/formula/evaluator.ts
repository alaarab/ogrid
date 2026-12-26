/**
 * Formula evaluator  -  walks an AST and computes the result.
 */

import type {
  ASTNode,
  IFormulaContext,
  IEvaluator,
  IFormulaFunction,
  IFormulaLimits,
  BinaryOp,
  BinaryOpNode,
} from './types';
import { FormulaError } from './types';
import { asArray, mapArrays } from './arrays';
import { areasOf, intersectionOf, isLeftOut, resolveReference, spanOf, valueNode } from './references';
import { countDaysFrom1904 } from './dateSystem';
import { dateToSerial } from './functions/date/shared';
import { textToNumber } from './textNumbers';
import { MAX_FORMULA_DEPTH, MAX_FORMULA_STEPS, MAX_RANGE_CELLS, MAX_TEXT_LENGTH } from './limits';

/** Coerce a value to number following Excel semantics. */
export function toNumber(val: unknown): number | FormulaError {
  if (Array.isArray(val)) val = val[0]?.[0];
  if (val instanceof FormulaError) return val;
  if (val === null || val === undefined) return 0;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : new FormulaError('#NUM!', 'Non-finite number');
  if (val instanceof Date) return dateToSerial(val);
  // Only text people write for a number, a date or a time converts. Number() alone would also accept
  // whitespace (" " -> 0), hex ("0x10") and "Infinity", which Excel rejects.
  const text = String(val).trim();
  if (text.length > MAX_TEXT_LENGTH || !NUMERIC_TEXT_RE.test(text)) {
    return textToNumber(text) ?? new FormulaError('#VALUE!', 'Cannot convert text to number');
  }
  const number = Number(text);
  return Number.isFinite(number) ? number : new FormulaError('#NUM!', 'Non-finite number');
}

/** A date as its serial number, which is what a date cell holds in Excel. Any other value is unchanged. */
export function serialValue(val: unknown): unknown {
  return val instanceof Date ? dateToSerial(val) : val;
}

const NUMERIC_TEXT_RE = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;

/** All digits of a number, or like 1.5E-07 when that takes more than 20 characters. */
function numberText(value: number): string {
  const size = Math.abs(value);
  if (size === 0 || size >= 1e-5) {
    const text = String(value);
    if (text.length <= 20 || size >= 1) return text.replace('e', 'E');
  }
  const [digits = '', exponent] = size.toExponential().split('e');
  const zeros = -Number(exponent) - 1;
  const significant = digits.replace('.', '');
  const text = zeros + significant.length > 18 ? `${digits}E-${String(zeros + 1).padStart(2, '0')}` : `0.${'0'.repeat(zeros)}${significant}`;
  return value < 0 ? `-${text}` : text;
}

/** Coerce a value to string. */
export function toText(val: unknown): string {
  if (Array.isArray(val)) val = val[0]?.[0];
  if (val === null || val === undefined) return '';
  if (val instanceof FormulaError) return val.toString();
  if (val instanceof Date) return toText(dateToSerial(val));
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (typeof val === 'number' && Number.isFinite(val)) return numberText(Number(val.toPrecision(15)));
  return String(val);
}

/** Coerce a value to boolean following Excel semantics. */
export function toBoolean(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    if (val.toUpperCase() === 'TRUE') return true;
    if (val.toUpperCase() === 'FALSE') return false;
    return val.length > 0;
  }
  return val !== null && val !== undefined;
}

/** Strict coercion for logical formula functions; keep the public toBoolean helper compatible. */
export function logicalValue(val: unknown): boolean | FormulaError {
  if (val instanceof FormulaError) return val;
  if (val === null || val === undefined) return false;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string' && /^(TRUE|FALSE)$/i.test(val)) return val.toUpperCase() === 'TRUE';
  return new FormulaError('#VALUE!', 'Invalid logical value');
}

export function compareValues(left: unknown, right: unknown): number {
  if (Array.isArray(left)) left = left[0]?.[0];
  if (Array.isArray(right)) right = right[0]?.[0];
  if (left instanceof Date) left = dateToSerial(left);
  if (right instanceof Date) right = dateToSerial(right);
  const blank = (value: unknown) => value === null || value === undefined;
  const empty = (value: unknown) => typeof value === 'string' ? '' : typeof value === 'boolean' ? false : 0;
  if (blank(left)) left = empty(right);
  if (blank(right)) right = empty(left);
  const rank = (value: unknown) => typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : 2;
  if (typeof left !== typeof right) return rank(left) - rank(right);
  if (typeof left === 'string' && typeof right === 'string') {
    left = left.toLowerCase(); right = right.toLowerCase();
    if (left !== right) return textOrder.compare(left as string, right as string) || ((left as string) < (right as string) ? -1 : 1);
  }
  return left === right ? 0 : (left as number) < (right as number) ? -1 : 1;
}

/** For SORT: errors after everything else, and blank cells last in either order. */
export function compareForSort(left: unknown, right: unknown, order: number): number {
  const rank = (value: unknown) => value === null || value === undefined || value === '' ? 2 : value instanceof FormulaError ? 1 : 0;
  const a = rank(left), b = rank(right);
  if (a === 2 || b === 2) return a === b ? 0 : a - b;
  return order * (a || b ? a - b : compareValues(left, right));
}

/** Puts é between e and f. */
const textOrder = /* @__PURE__ */ new Intl.Collator('en');

/** Excel looks at 15 digits, so 0.1+0.2 equals 0.3. */
function isSameNumber(a: number, b: number): boolean {
  return a === b || (Math.abs(a - b) <= Math.abs(a) * 1e-14 && a.toPrecision(15) === b.toPrecision(15));
}

/** Evaluate each arg, expanding ranges into flat arrays. */
export function flattenArgs(
  args: ASTNode[],
  context: IFormulaContext,
  evaluator: IEvaluator,
  skipReferenceBooleans = false
): unknown[] {
  const result: unknown[] = [];
  for (const arg of args.flatMap(areasOf)) {
    if (arg.kind === 'range') {
      const values = context.getRangeValues({ start: arg.start, end: arg.end });
      for (const row of values) {
        for (const val of row) {
          if (!skipReferenceBooleans || typeof val !== 'boolean') result.push(skipReferenceBooleans && val instanceof Date ? toNumber(val) : val);
        }
      }
    } else {
      const value = evaluator.evaluate(arg, context);
      if (Array.isArray(value)) {
        for (const row of value as unknown[][]) for (const cell of row) {
          if (!skipReferenceBooleans || typeof cell !== 'boolean') result.push(skipReferenceBooleans && cell instanceof Date ? toNumber(cell) : cell);
        }
      } else if (!skipReferenceBooleans || arg.kind !== 'cellRef' || typeof value !== 'boolean') result.push(skipReferenceBooleans && value instanceof Date ? toNumber(value) : value);
    }
  }
  return result;
}

/**
 * Evaluate an argument AST node that may be absent under noUncheckedIndexedAccess.
 * The evaluator enforces minArgs before invoking a function, so a missing required
 * argument is unreachable at runtime; this returns a FormulaError for type safety
 * (callers already propagate FormulaError results).
 */
export function evalArg(
  evaluator: IEvaluator,
  node: ASTNode | undefined,
  context: IFormulaContext
): unknown {
  if (node === undefined) return new FormulaError('#ERROR!', 'Missing argument');
  return evaluator.evaluate(node, context);
}

type TakesOne = (index: number) => boolean;
const each: TakesOne = () => true, first: TakesOne = (i) => i === 0, second: TakesOne = (i) => i === 1, firstTwo: TakesOne = (i) => i < 2;

/** The arguments of built-in functions that are one value, see `IFormulaFunction.oneValue`. */
const ONE_VALUE = new Map<string, TakesOne>((
  'ABS ACOS ACOSH ACOT ACOTH ASIN ASINH ATAN ATANH ATAN2 COS COSH COT COTH CSC CSCH DEGREES EXP INT LN LOG LOG10 MOD POWER RADIANS ROUND ROUNDDOWN ROUNDUP SIGN SIN SINH SQRT TAN TANH TRUNC CEILING FLOOR MROUND ' +
  'LEFT RIGHT MID LEN LOWER UPPER PROPER TRIM CLEAN REPT SUBSTITUTE REPLACE FIND SEARCH TEXT VALUE CHAR CODE UNICHAR UNICODE EXACT NOT ISNUMBER ISTEXT ISBLANK ISERROR ISERR ISNA ISLOGICAL YEAR MONTH DAY HOUR MINUTE SECOND DATE TIME ' +
  'CEILING.MATH FLOOR.MATH EVEN ODD QUOTIENT FACT COMBIN PERMUT ISODD ISEVEN ISNONTEXT WEEKDAY WEEKNUM ISOWEEKNUM DAYS DAYS360 DATEDIF EDATE EOMONTH YEARFRAC DATEVALUE TIMEVALUE NUMBERVALUE FIXED DOLLAR ADDRESS PMT PV FV NPER SLN'
).split(' ').map((name): [string, TakesOne] => [name, each]).concat([
  ['VLOOKUP', (i) => i === 0 || i === 2], ['HLOOKUP', (i) => i === 0 || i === 2], ['LOOKUP', first], ['MATCH', first], ['XMATCH', first], ['XLOOKUP', first],
  ['INDEX', (i) => i > 0], ['LARGE', second], ['SMALL', second], ['RANK', first], ['TEXTBEFORE', (i) => i !== 1], ['TEXTAFTER', (i) => i !== 1],
  ['PERCENTILE', second], ['PERCENTILE.INC', second], ['QUARTILE', second], ['QUARTILE.INC', second], ['NETWORKDAYS', firstTwo], ['WORKDAY', firstTwo],
  ['COUNTIF', second], ['SUMIF', second], ['AVERAGEIF', second], ['COUNTIFS', (i) => i % 2 === 1],
  ...['SUMIFS', 'AVERAGEIFS', 'MAXIFS', 'MINIFS'].map((name): [string, TakesOne] => [name, (i) => i > 0 && i % 2 === 0]),
]));

/** Whether argument `index` of a function is one value. */
export function takesOneValue(name: string, fn: Pick<IFormulaFunction, 'oneValue'> | undefined, index: number): boolean {
  return takesOneOf(name, fn)?.(index) ?? false;
}
function takesOneOf(name: string, fn: Pick<IFormulaFunction, 'oneValue'> | undefined): TakesOne | undefined {
  const own = fn?.oneValue;
  if (own === undefined) return ONE_VALUE.get(name);
  return own === true ? each : (index) => own.includes(index);
}

/** Replace LET-bound names in `node`, respecting shadowing by nested LETs. */
function substituteNames(node: ASTNode, bindings: ReadonlyMap<string, ASTNode>): ASTNode {
  if (bindings.size === 0) return node;
  switch (node.kind) {
    case 'name':
      return bindings.get(node.name) ?? node;
    case 'binaryOp':
      return { ...node, left: substituteNames(node.left, bindings), right: substituteNames(node.right, bindings) };
    case 'unaryOp':
      return { ...node, operand: substituteNames(node.operand, bindings) };
    case 'areas':
      return { ...node, areas: node.areas.map((area) => substituteNames(area, bindings)) };
    case 'functionCall': {
      if (node.name !== 'LET') return { ...node, args: node.args.map(arg => substituteNames(arg, bindings)) };
      // A nested LET's own name shadows the outer binding after its value.
      const scope = new Map(bindings);
      const args: ASTNode[] = [];
      for (let i = 0; i < node.args.length; i++) {
        const arg = node.args[i];
        if (arg === undefined) continue;
        const next = node.args[i + 1];
        if (arg.kind === 'name' && i % 2 === 0 && next !== undefined && i < node.args.length - 1) {
          args.push(arg, substituteNames(next, scope));
          scope.delete(arg.name);
          i++;
        } else args.push(substituteNames(arg, scope));
      }
      return { ...node, args };
    }
    default:
      return node;
  }
}

/** Functions that take one reference at a time and answer with an array when OFFSET or INDIRECT gives them several. */
const TAKES_REFERENCES = /* @__PURE__ */ new Set(['SUMIF', 'SUMIFS', 'COUNTIF', 'COUNTIFS', 'AVERAGEIF', 'AVERAGEIFS', 'MAXIFS', 'MINIFS', 'COUNTBLANK', 'SUBTOTAL', 'N', 'T']);

/** `A1:INDEX(..)` and `A1:C3 INDEX(..)`, see `FunctionCallNode`. */
const isOperator = (name: string) => name === ':' || name === ' ';

/** Rows whose text has been found short enough. */
const checkedRows = new WeakSet<unknown[][]>();

export class FormulaEvaluator implements IEvaluator {
  private depth = 0;
  private steps = 0;
  private functions: Map<string, IFormulaFunction>;
  /** Whether a formula had a function that isn't here. */
  lacksFunctions = false;

  private readonly maxRangeCells: number;
  private readonly maxWork: number;

  constructor(builtInFunctions: Map<string, IFormulaFunction>, limits?: IFormulaLimits, private readonly date1904 = false) {
    this.functions = new Map(builtInFunctions);
    this.maxRangeCells = limits?.maxRangeCells ?? MAX_RANGE_CELLS;
    this.maxWork = limits?.maxWork ?? MAX_FORMULA_STEPS;
  }

  registerFunction(name: string, fn: IFormulaFunction): void {
    this.functions.set(name.toUpperCase(), fn);
  }

  hasFunction(name: string): boolean {
    return name === 'LET' || isOperator(name) || this.functions.has(name.toUpperCase());
  }

  getFunction(name: string): IFormulaFunction | undefined {
    return this.functions.get(name);
  }

  /** How many calls and operators are waiting for each other now, in all formulas together. */
  get level(): number { return this.waiting + this.depth; }
  private waiting = 0;

  /** The value of a cell's formula. Another formula can be waiting for it, and each has its own limits. */
  calculate(node: ASTNode, context: IFormulaContext): unknown {
    const { depth, steps, waiting } = this;
    this.waiting += depth;
    this.depth = 0;
    try {
      return this.evaluate(node, context);
    } finally {
      [this.depth, this.steps, this.waiting] = [depth, steps, waiting];
      if (depth) countDaysFrom1904(this.date1904);
    }
  }

  evaluate(node: ASTNode, context: IFormulaContext, prepare?: (context: IFormulaContext) => ASTNode | void): unknown {
    const isFirst = this.depth === 0;
    if (isFirst) {
      this.steps = 0;
      let rangeCells = 0;
      let work = 0;
      const { maxRangeCells, maxWork } = this;
      const consumeWork = (steps: number) => {
        work += steps;
        if (work > maxWork) throw new FormulaError('#VALUE!', 'Formula work limit exceeded');
      };
      const original = context;
      // A range read again, as by COUNTIF(A:A,A:A), is the same cells and counts once.
      const known = new Map<string, unknown[][]>();
      const readRange = (range: Parameters<IFormulaContext['getRangeValues']>[0], preserveShape = false): unknown[][] => {
        const { start, end } = range;
        const key = `${start.col},${start.row},${end.col},${end.row},${preserveShape},${start.sheet ?? ''}`;
        const before = known.get(key);
        if (before) { consumeWork(1); return before; }
        const data = preserveShape && original.getArrayRangeValues ? original.getArrayRangeValues(range) : original.getRangeValues(range);
        const cells = data.length * (data[0]?.length ?? 0);
        // The engine hands the same rows to every formula that reads a range.
        if (!checkedRows.has(data)) {
          for (const row of data) for (const value of row) {
            if (typeof value === 'string' && value.length > MAX_TEXT_LENGTH) throw new FormulaError('#VALUE!', 'Cell text too long');
          }
          checkedRows.add(data);
        }
        rangeCells += cells;
        if (rangeCells > maxRangeCells) throw new FormulaError('#VALUE!', 'Range too large');
        consumeWork(cells);
        known.set(key, data);
        return data;
      };
      context = {
        ...original,
        consumeWork,
        resolve: (each, eachContext) => this.resolve(each, eachContext),
        maxArrayCells: maxRangeCells,
        getSpillValues: original.getSpillValues && (address => {
          const value = original.getSpillValues?.(address);
          if (Array.isArray(value)) {
            const cells = value.reduce((sum, row) => sum + row.length, 0);
            rangeCells += cells;
            if (rangeCells > maxRangeCells) throw new FormulaError('#VALUE!', 'Range too large');
            consumeWork(cells);
          }
          return value;
        }),
        getCellValue: (address, fresh) => {
          const value = original.getCellValue(address, fresh);
          consumeWork(typeof value === 'string' ? value.length + 1 : 1);
          return value;
        },
        getRangeValues: range => readRange(range),
        getArrayRangeValues: range => readRange(range, true),
      };
    }
    if (this.depth >= MAX_FORMULA_DEPTH || ++this.steps > this.maxWork) return new FormulaError('#VALUE!', 'Formula evaluation limit exceeded');
    this.depth++;
    if (isFirst) countDaysFrom1904(this.date1904);
    try {
      const result = this.evaluateNode(prepare?.(context) || node, context);
      if (typeof result === 'number' && !Number.isFinite(result)) return new FormulaError('#NUM!', 'Non-finite result');
      if (typeof result === 'string' && result.length > MAX_TEXT_LENGTH) return new FormulaError('#VALUE!', 'Text result too long');
      return result;
    } catch (error) {
      if (error instanceof FormulaError) return error;
      throw error;
    } finally {
      this.depth--;
      if (isFirst) countDaysFrom1904(false);
    }
  }

  private evaluateNode(node: ASTNode, context: IFormulaContext): unknown {
    switch (node.kind) {
      case 'number':
        return node.value;
      case 'string':
        return node.value;
      case 'boolean':
      case 'value':
        return node.value;
      case 'error':
        return node.error;

      case 'cellRef': {
        const val = context.getCellValue(node.address);
        return val;
      }

      case 'range':
        return (context.getArrayRangeValues ?? context.getRangeValues)({ start: node.start, end: node.end });

      case 'areas':
        return new FormulaError('#VALUE!', 'Several references where one is expected');

      case 'spillRef':
        return context.getSpillValues?.(node.address) ?? new FormulaError('#REF!', 'Cell has no spill range');

      case 'functionCall':
        return this.evaluateFunction(node.name, node.args, context);

      case 'binaryOp':
        return this.evaluateOperators(node, context);

      case 'unaryOp':
        return this.evaluateUnaryOp(node.op, node.operand, context);

      case 'name':
        // LET substitutes bound names before evaluating; one left here is unbound.
        return new FormulaError('#NAME?', `Unknown name: ${node.name}`);
    }
  }

  /**
   * LET(name1, value1, ..., calculation). Each value is evaluated once, in
   * order, and its name is substituted into the later arguments: references
   * (cells, ranges) stay references so SUM(r) and friends still see a range;
   * any other result becomes a literal. Returns the calculation.
   */
  private bindNames(args: ASTNode[], context: IFormulaContext): ASTNode {
    if (args.length < 3 || args.length % 2 === 0) throw new FormulaError('#VALUE!', 'LET requires name/value pairs and a calculation');
    const bindings = new Map<string, ASTNode>();
    for (let i = 0; i < args.length - 1; i += 2) {
      const nameNode = args[i];
      const valueArg = args[i + 1];
      if (nameNode?.kind !== 'name' || valueArg === undefined) throw new FormulaError('#VALUE!', 'LET names must be identifiers');
      const value = resolveReference(substituteNames(valueArg, bindings), context);
      let bound = value;
      if (value.kind !== 'range' && value.kind !== 'cellRef') {
        bound = valueNode(this.evaluate(value, context));
      }
      bindings.set(nameNode.name, bound);
    }
    const calculation = args[args.length - 1];
    if (calculation === undefined) throw new FormulaError('#VALUE!', 'LET requires a calculation');
    return substituteNames(calculation, bindings);
  }

  private evaluateFunction(
    name: string,
    args: ASTNode[],
    context: IFormulaContext
  ): unknown {
    // Function names are already uppercased at parse time (tokenizer preserves source case,
    // but the parser stores them uppercase via FunctionCallNode). For safety, uppercase here
    // but cache the result to avoid repeated allocations.
    // LET binds names at parse time, so it is part of the evaluator, not the registry.
    if (name === 'LET') return this.evaluate(this.bindNames(args, context), context);
    if (isOperator(name)) return this.evaluate(this.resolve({ kind: 'functionCall', name, args }, context), context);
    const fn = this.functions.get(name);
    if (!fn) {
      this.lacksFunctions = true;
      return new FormulaError('#NAME?', `Unknown function: ${name}`);
    }

    if (args.length < fn.minArgs) {
      return new FormulaError('#ERROR!', `${name} requires at least ${fn.minArgs} argument(s)`);
    }
    if (fn.maxArgs >= 0 && args.length > fn.maxArgs) {
      return new FormulaError('#ERROR!', `${name} accepts at most ${fn.maxArgs} argument(s)`);
    }

    const takesOne = takesOneOf(name, fn);
    if (TAKES_REFERENCES.has(name)) {
      // One result for each of the references that OFFSET(A1,{0,1},0) stands for.
      const references = args.map((arg, i) => takesOne?.(i) ? undefined : this.referencesOf(arg, context));
      args = args.map((arg, i) => references[i]?.length === 1 && references[i]?.[0]?.length === 1 ? references[i]?.[0]?.[0] ?? arg : arg);
      if (references.some((rows) => rows && (rows.length > 1 || (rows[0]?.length ?? 0) > 1))) {
        const lists = args.map((arg, i) => references[i] ?? (takesOne?.(i) ? this.evaluate(arg, context) : undefined));
        return this.evaluateEach(fn, args, lists, (i) => references[i] !== undefined || (takesOne?.(i) ?? false), context, (cell, i) => references[i] ? cell as ASTNode : valueNode(cell));
      }
    }
    if (!takesOne) return fn.evaluate(args, context, this);
    const values = args.map((arg, i) => takesOne(i) ? this.evaluate(arg, context) : undefined);
    if (values.some(Array.isArray)) return this.evaluateEach(fn, args, values, takesOne, context);
    // Keep the original AST for functions such as ISBLANK that distinguish
    // cell references from literals, but reuse the values already read.
    return fn.evaluate(args, context, {
      evaluate: (arg, argContext) => {
        const index = args.indexOf(arg);
        return index >= 0 && takesOne(index) && argContext === context ? values[index] : this.evaluate(arg, argContext);
      },
    });
  }

  /** Calls a function once for each value of the arrays among `values`. */
  private evaluateEach(fn: IFormulaFunction, args: ASTNode[], values: unknown[], takesOne: TakesOne, context: IFormulaContext, nodeOf: (cell: unknown, index: number) => ASTNode = valueNode): unknown {
    // The other arguments are the same every time.
    const nodes = args.map((arg, i) => {
      if (takesOne(i)) return arg;
      const node = resolveReference(arg, context);
      return node.kind === 'range' || node.kind === 'cellRef' || node.kind === 'areas' || isLeftOut(node) ? node : valueNode(this.evaluate(node, context));
    });
    return mapArrays(values, context, (cells) => {
      try {
        const result = fn.evaluate(nodes.map((node, i) => !takesOne(i) || isLeftOut(node) ? node : cells[i] instanceof FormulaError ? { kind: 'error', error: cells[i] } : nodeOf(cells[i], i)), context, this);
        const one = Array.isArray(result) ? result[0]?.[0] : result;
        return typeof one === 'number' && !Number.isFinite(one) ? new FormulaError('#NUM!', 'Non-finite result') : one;
      } catch (error) {
        if (error instanceof FormulaError) return error;
        throw error;
      }
    });
  }

  /** The references that a call of OFFSET or INDIRECT stands for, by row and column. With arrays as arguments they are several. */
  private referencesOf(node: ASTNode, context: IFormulaContext): ASTNode[][] | undefined {
    if (node.kind !== 'functionCall' || (node.name !== 'OFFSET' && node.name !== 'INDIRECT')) return undefined;
    const { name, args } = node;
    const fn = this.functions.get(name);
    if (!fn?.reference || args.length < fn.minArgs || args.length > fn.maxArgs) return undefined;
    const from = name === 'OFFSET' ? 1 : 0;
    const values = args.map((arg, i) => i < from ? undefined : this.evaluate(arg, context));
    return asArray(mapArrays(values, context, (cells) => {
      try {
        return resolveReference(fn.reference?.(args.map((arg, i) => i < from || isLeftOut(arg) ? arg : valueNode(cells[i])), context, this), context);
      } catch (error) {
        if (error instanceof FormulaError) return { kind: 'error', error };
        throw error;
      }
    })) as ASTNode[][];
  }

  /** The cells a function call stands for, as OFFSET does, or else a node that gives its value. */
  private resolve(node: ASTNode, context: IFormulaContext): ASTNode {
    if (node.kind !== 'functionCall') return node;
    if (node.name === 'LET') return resolveReference(this.bindNames(node.args, context), context);
    if (isOperator(node.name)) {
      const [a, b] = node.args.map((arg) => resolveReference(arg, context));
      const found = a && b && (node.name === ':' ? spanOf : intersectionOf)(a, b);
      return found ?? { kind: 'error', error: new FormulaError('#VALUE!', 'Not a range') };
    }
    const fn = this.functions.get(node.name);
    if (!fn?.reference || node.args.length < fn.minArgs || (fn.maxArgs >= 0 && node.args.length > fn.maxArgs)) return node;
    const takesOne = takesOneOf(node.name, fn);
    if (takesOne) {
      const values = node.args.map((arg, i) => takesOne(i) ? this.evaluate(arg, context) : undefined);
      if (values.some(Array.isArray)) return valueNode(this.evaluateEach(fn, node.args, values, takesOne, context));
      return fn.reference(node.args.map((arg, i) => takesOne(i) && !isLeftOut(arg) ? valueNode(values[i]) : arg), context, this);
    }
    return fn.reference(node.args, context, this);
  }

  /** One operator after another, so that a sum may have more terms than a formula may have levels. */
  private evaluateOperators(node: BinaryOpNode, context: IFormulaContext): unknown {
    const operators: BinaryOpNode[] = [];
    let first: ASTNode = node;
    while (first.kind === 'binaryOp') { operators.push(first); first = first.left; }
    let value = this.evaluate(first, context);
    for (const { op, right } of operators.reverse()) {
      value = this.evaluateBinaryOp(op, value, this.evaluate(right, context), context);
      if (typeof value === 'string' && value.length > MAX_TEXT_LENGTH) value = new FormulaError('#VALUE!', 'Text result too long');
      if (++this.steps > this.maxWork) throw new FormulaError('#VALUE!', 'Formula evaluation limit exceeded');
    }
    return value;
  }

  private evaluateBinaryOp(op: BinaryOp, leftValue: unknown, rightValue: unknown, context: IFormulaContext): unknown {
    return mapArrays([leftValue, rightValue], context, ([lVal, rVal]) => {
      if (lVal instanceof FormulaError) return lVal;
      if (rVal instanceof FormulaError) return rVal;
      if (op === '&') return toText(lVal) + toText(rVal);
      if (op === '>' || op === '<' || op === '>=' || op === '<=' || op === '=' || op === '<>') return this.compare(op, lVal, rVal);
    const lNum = toNumber(lVal);
    if (lNum instanceof FormulaError) return lNum;
    const rNum = toNumber(rVal);
    if (rNum instanceof FormulaError) return rNum;

    let result: number;
    switch (op) {
      // What is left of two equal numbers is 0, not a bit of rounding.
      case '+': result = isSameNumber(lNum, -rNum) ? 0 : lNum + rNum; break;
      case '-': result = isSameNumber(lNum, rNum) ? 0 : lNum - rNum; break;
      case '*': result = lNum * rNum; break;
      case '/':
        if (rNum === 0) return new FormulaError('#DIV/0!');
        result = lNum / rNum;
        break;
      case '^':
        if (lNum === 0 && rNum <= 0) return new FormulaError(rNum ? '#DIV/0!' : '#NUM!', '0 has no such power');
        result = lNum ** rNum;
        break;
      // Postfix percent. The parser encodes `X%` as binaryOp('%', X, 100),
      // so this is a division: 50% -> 50 / 100 -> 0.5 (matching Excel).
      case '%': result = lNum / rNum; break;
      default:
        return new FormulaError('#ERROR!', `Unknown operator: ${op}`);
    }
    // Overflow and NaN (e.g. (-8)^(1/3)) surface as #NUM!, as in Excel.
    if (!Number.isFinite(result)) return new FormulaError('#NUM!', 'Result is not a finite number');
    return result;
    });
  }

  private evaluateUnaryOp(
    op: '+' | '-' | '@',
    operand: ASTNode,
    context: IFormulaContext
  ): unknown {
    if (op === '@') operand = resolveReference(operand, context) ?? operand;
    if (op === '@' && operand.kind === 'range') {
      const minRow = Math.min(operand.start.row, operand.end.row), maxRow = Math.max(operand.start.row, operand.end.row);
      const minCol = Math.min(operand.start.col, operand.end.col), maxCol = Math.max(operand.start.col, operand.end.col);
      const row = minRow === maxRow ? minRow : context.currentCell?.row;
      const col = minCol === maxCol ? minCol : context.currentCell?.col;
      if (row === undefined || col === undefined || row < minRow || row > maxRow || col < minCol || col > maxCol) return new FormulaError('#VALUE!', 'No implicit intersection');
      return context.getCellValue({ ...operand.start, row, col });
    }
    const val = this.evaluate(operand, context);
    if (op === '@') return asArray(val)[0]?.[0];
    // It says nothing, and text stays text.
    if (op === '+') return val;
    return mapArrays([val], context, ([value]) => {
      const num = toNumber(value);
      if (num instanceof FormulaError) return num;
      return -num;
    });
  }

  private compare(op: BinaryOp, left: unknown, right: unknown): boolean {
    const a = serialValue(left), b = serialValue(right);
    return this.numCompare(op, typeof a === 'number' && typeof b === 'number' && isSameNumber(a, b) ? 0 : compareValues(a, b), 0);
  }

  private numCompare(op: BinaryOp, a: number, b: number): boolean {
    switch (op) {
      case '>': return a > b;
      case '<': return a < b;
      case '>=': return a >= b;
      case '<=': return a <= b;
      case '=': return a === b;
      case '<>': return a !== b;
      default: return false;
    }
  }

}
