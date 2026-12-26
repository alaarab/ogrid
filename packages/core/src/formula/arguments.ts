import { toNumber, toText, logicalValue, serialValue } from './evaluator';
import { areasOf, isLeftOut, resolveReference, valueNode } from './references';
import { FormulaError, type ASTNode, type ICellRange, type IEvaluator, type IFormulaContext, type IFormulaFunction } from './types';

/** Cells an argument refers to. `start` is the upper left one. */
export interface ICellArea extends ICellRange { rows: number; cols: number }

/** An argument as rows of values. For a reference, `values` stops where the sheet's data does; `rows` and `cols` don't. */
export interface ITable { values: unknown[][]; rows: number; cols: number; area?: ICellArea }

/** Reads the arguments of one call. An argument that is an error, or can't be what it has to be, throws a FormulaError. The evaluator returns that. */
export class Args {
  constructor(private readonly nodes: readonly ASTNode[], readonly context: IFormulaContext, private readonly evaluator: IEvaluator) {}

  get count(): number { return this.nodes.length; }

  given(index: number): boolean { return !isLeftOut(this.nodes[index]); }

  /** Whatever it is, also an error or an array. */
  raw(index: number): unknown {
    const node = this.nodes[index];
    return node && this.evaluator.evaluate(node, this.context);
  }

  /** The reference, where it is one. */
  node(index: number): ASTNode {
    return resolveReference(this.nodes[index], this.context) ?? valueNode(undefined);
  }

  /** Whether an array of several values in place of one is an error. If not, its first value counts. */
  expectsOne = false;

  /** One value, dates as numbers. */
  value(index: number): unknown {
    const raw = this.raw(index);
    if (this.expectsOne && Array.isArray(raw) && (raw.length > 1 || raw[0]?.length > 1)) throw new FormulaError('#VALUE!', 'One value is expected and not an array');
    const value = serialValue(Array.isArray(raw) ? raw[0]?.[0] : raw);
    if (value instanceof FormulaError) throw value;
    return value;
  }

  number(index: number, fallback = 0): number {
    return this.given(index) ? orThrow(toNumber(this.value(index))) : fallback;
  }

  /** The same for a function from Excel's Analysis ToolPak. Those don't take TRUE for 1. */
  strictNumber(index: number, fallback = 0): number {
    if (typeof this.value(index) === 'boolean') throw new FormulaError('#VALUE!', 'A number is expected');
    return this.number(index, fallback);
  }

  whole(index: number, fallback = 0): number { return Math.trunc(this.number(index, fallback)); }

  flag(index: number, fallback = false): boolean {
    return this.given(index) ? orThrow(logicalValue(this.value(index))) : fallback;
  }

  text(index: number): string { return toText(this.value(index)); }

  /** Undefined when the argument isn't a reference. */
  area(index: number): ICellArea | undefined { return areaOf(this.node(index)); }

  range(index: number): ICellArea {
    const node = this.node(index);
    if (node.kind === 'error') throw node.error;
    const area = areaOf(node);
    if (!area) throw new FormulaError('#VALUE!', 'A cell range is expected');
    return area;
  }

  table(index: number): ITable {
    const node = this.node(index);
    const area = areaOf(node);
    if (area) {
      // INDEX can do without the values, which can include the cell of the formula itself.
      let values: unknown[][] | undefined;
      const read = () => values ??= this.context.getRangeValues(area);
      return { get values() { return read(); }, rows: area.rows, cols: area.cols, area };
    }
    const values = this.arrayOf(node);
    return { values, rows: values.length, cols: values[0]?.length ?? 0 };
  }

  /** As many rows and columns as the argument has, to go with a computed array of that size. */
  matrix(index: number): unknown[][] { return this.arrayOf(this.node(index)); }

  /** Every value from argument `first` up to `end`. `isTyped` is false for what cells and arrays hold. */
  each(first: number, end: number, visit: (value: unknown, isTyped: boolean) => void): void {
    for (let i = first; i < Math.min(end, this.count); i++) {
      for (const part of areasOf(this.node(i))) {
        const node = resolveReference(part, this.context);
        const area = areaOf(node);
        const value = area ? this.context.getRangeValues(area) : this.evaluator.evaluate(node, this.context);
        if (Array.isArray(value)) for (const row of value as unknown[][]) for (const cell of row) visit(cell, false);
        else visit(value, true);
      }
    }
  }

  /** The numbers SUM takes: text and TRUE count when they are typed into the formula, not when a cell or an array holds them. */
  numbers(first = 0, end = Number.POSITIVE_INFINITY): number[] {
    const numbers: number[] = [];
    this.each(first, end, (raw, isTyped) => {
      const value = serialValue(raw);
      if (value instanceof FormulaError) throw value;
      if (typeof value === 'number') numbers.push(value);
      else if (isTyped) numbers.push(orThrow(toNumber(value)));
    });
    return numbers;
  }

  private arrayOf(node: ASTNode): unknown[][] {
    const value = this.evaluator.evaluate(node, this.context);
    if (value instanceof FormulaError) throw value;
    return Array.isArray(value) ? value : [[value]];
  }
}

export function areaOf(node: ASTNode): ICellArea | undefined {
  if (node.kind === 'cellRef') return { start: node.address, end: node.address, rows: 1, cols: 1 };
  if (node.kind !== 'range') return undefined;
  const { start: a, end: b } = node;
  const start = { ...a, row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) };
  const end = { ...a, row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) };
  return { start, end, rows: end.row - start.row + 1, cols: end.col - start.col + 1 };
}

export function orThrow<T>(value: T | FormulaError): T {
  if (value instanceof FormulaError) throw value;
  return value;
}

export function define(minArgs: number, maxArgs: number, run: (args: Args) => unknown): IFormulaFunction {
  return { minArgs, maxArgs, evaluate: (nodes, context, evaluator) => run(new Args(nodes, context, evaluator)) };
}

/** A function that can answer with cells instead of their values, so SUM(OFFSET(..)) and COUNTIF(INDEX(..), ..) read a range. */
export function defineReference(minArgs: number, maxArgs: number, run: (args: Args) => ASTNode): IFormulaFunction {
  return {
    minArgs, maxArgs,
    reference: (nodes, context, evaluator) => run(new Args(nodes, context, evaluator)),
    evaluate: (nodes, context, evaluator) => evaluator.evaluate(run(new Args(nodes, context, evaluator)), context),
  };
}
