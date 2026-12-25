import { define, defineReference, type Args } from '../arguments';
import { FormulaError, type ASTNode, type FormulaErrorType, type FormulaFunctionCategory, type IFormulaFunction } from '../types';

export type Functions = Record<string, IFormulaFunction>;
type Run = (args: Args) => unknown;

/** A property of its own, so that text such as "constructor" finds nothing. */
export const lookUp = <T>(record: Record<string, T>, key: string): T | undefined => Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;

/** The number of arguments follows from the signature. `oneValue` says which of them are one value, not a range or an array. */
export function fn(signature: string, description: string, run: Run, oneValue?: IFormulaFunction['oneValue']): IFormulaFunction {
  const [required = ''] = signature.split('[');
  const count = (text: string) => text.split(',').filter((part) => part.trim()).length;
  return { ...define(count(required), signature.endsWith('...') ? -1 : count(signature), run), signature, description, oneValue };
}

/** A function that can answer with cells, for others that need a range. */
export function ofCells(signature: string, description: string, run: (args: Args) => ASTNode): IFormulaFunction {
  const made = fn(signature, description, run);
  return { ...made, ...defineReference(made.minArgs, made.maxArgs, run) };
}

/** One number after another. An argument that was left out is undefined where it may be, so that defaults apply. */
const numeric = (read: (args: Args, index: number) => number) =>
  (signature: string, description: string, calculate: (...numbers: number[]) => unknown): IFormulaFunction => {
    const made = fn(signature, description, (args) =>
      calculate(...Array.from({ length: args.count }, (_, i) => i < made.minArgs || args.given(i) ? read(args, i) : undefined) as number[]), true);
    return made;
  };

export const ofNumbers = numeric((args, index) => args.number(index));

/** Excel's Analysis ToolPak, where many functions come from, doesn't take TRUE for 1. */
export function strictNumber(args: Args, index: number, fallback?: number): number {
  check(typeof args.value(index) !== 'boolean', '#VALUE!');
  return args.number(index, fallback);
}
export const ofStrictNumbers = numeric(strictNumber);

/** The same function under several names. */
export function named(names: string, made: IFormulaFunction): Functions {
  return Object.fromEntries(names.split(' ').map((name) => [name, made]));
}

export function inCategory(category: FormulaFunctionCategory, functions: Functions): Functions {
  return Object.fromEntries(Object.entries(functions).map(([name, made]) => [name, { ...made, category }]));
}

export function check(isFine: boolean, type: FormulaErrorType = '#NUM!'): asserts isFine {
  if (!isFine) throw new FormulaError(type, 'An argument is out of range or of the wrong kind');
}

/** The result, or #DIV/0!. */
export function divide(a: number, b: number): number {
  check(b !== 0, '#DIV/0!');
  return a / b;
}

export const sum = (numbers: readonly number[]): number => numbers.reduce((total, n) => total + n, 0);
export const mean = (numbers: readonly number[]): number => divide(sum(numbers), numbers.length);
/** Sum of the squared distances from the mean. */
export function deviation(numbers: readonly number[]): number {
  const m = numbers.length ? mean(numbers) : 0;
  return sum(numbers.map((n) => (n - m) ** 2));
}

export const isBlank = (value: unknown): boolean => value === null || value === undefined;

/** Calls another function by name, with argument nodes or the arguments as they are. */
export function sameAs(name: string, signature: string, description: string, oneValue?: IFormulaFunction['oneValue']): IFormulaFunction {
  return {
    ...fn(signature, description, () => undefined, oneValue),
    evaluate: (args, context, evaluator) => evaluator.evaluate({ kind: 'functionCall', name, args }, context),
  };
}
