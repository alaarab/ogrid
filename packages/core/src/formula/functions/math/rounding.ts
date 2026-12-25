import { define, type Args } from '../../arguments';
import { FormulaError, type IFormulaFunction } from '../../types';

/** 15 digits, as Excel has, so that 1.005*100 is 100.5. */
export function decimal(value: number): number {
  return Number(value.toPrecision(15));
}

/** Rounds the size of a number, so that -2.5 becomes -3 where Math.round has -2. */
export function roundTo(value: number, digits: number, round: (size: number) => number = Math.round): number {
  const factor = 10 ** digits;
  const scaled = decimal(Math.abs(value) * factor);
  // It has no digits there, and the product can be too large for a number.
  if (value === 0 || (digits > 0 && !(scaled < 1e15))) return value;
  // Or too small for one, which still rounds up.
  const rounded = round(scaled || Number.MIN_VALUE);
  const size = rounded && rounded / factor;
  return value < 0 ? -size : size;
}

const toDigits = (round: (size: number) => number) => (args: Args) => roundTo(args.number(0), args.whole(1), round);

/** CEILING and FLOOR(number, significance). */
function toSignificance(round: (n: number) => number, zero: (args: Args) => unknown): IFormulaFunction {
  return define(2, 2, (args) => {
    const number = args.number(0), significance = args.number(1);
    if (significance === 0) return zero(args);
    if (number > 0 && significance < 0) return new FormulaError('#NUM!', 'A positive number needs a positive significance');
    return decimal(round(decimal(number / significance)) * significance);
  });
}

/** Away from zero to the next integer that `accept` takes. */
function parity(accept: (n: number) => boolean): IFormulaFunction {
  return define(1, 1, (args) => {
    const number = args.number(0);
    let size = Math.ceil(decimal(Math.abs(number)));
    if (!accept(size)) size++;
    return number < 0 ? -size : size;
  });
}

/**
 * CEILING.MATH / FLOOR.MATH(number, [significance=1], [mode=0]). The sign of
 * significance is ignored. For negative numbers a non-zero mode rounds away
 * from zero (CEILING.MATH) or toward zero (FLOOR.MATH) instead.
 */
function toMultiple(round: (n: number) => number): IFormulaFunction {
  return define(1, 3, (args) => {
    const number = args.number(0), significance = Math.abs(args.number(1, 1)), mode = args.number(2);
    if (significance === 0) return 0;
    const sign = number < 0 && mode !== 0 ? -1 : 1;
    return sign * decimal(round(decimal(sign * number / significance)) * significance) || 0; // no negative zero
  });
}

export function registerMathRoundingFunctions(registry: Map<string, IFormulaFunction>): void {
  registry.set('ROUND', define(2, 2, toDigits(Math.round)));
  registry.set('ROUNDUP', define(2, 2, toDigits(Math.ceil)));
  registry.set('ROUNDDOWN', define(2, 2, toDigits(Math.floor)));
  registry.set('TRUNC', define(1, 2, toDigits(Math.floor)));
  registry.set('INT', define(1, 1, (args) => Math.floor(args.number(0))));
  registry.set('CEILING', toSignificance(Math.ceil, () => 0));
  registry.set('FLOOR', toSignificance(Math.floor, (args) => args.number(0) === 0 ? 0 : new FormulaError('#DIV/0!', 'FLOOR to a significance of 0')));
  registry.set('CEILING.MATH', toMultiple(Math.ceil));
  registry.set('FLOOR.MATH', toMultiple(Math.floor));
  registry.set('EVEN', parity((n) => n % 2 === 0));
  registry.set('ODD', parity((n) => n % 2 === 1));
  registry.set('MROUND', define(2, 2, (args) => {
    const number = args.strictNumber(0), multiple = args.strictNumber(1);
    if (multiple === 0) return 0;
    if (number * multiple < 0) return new FormulaError('#NUM!', 'MROUND: number and multiple must have the same sign');
    return decimal(Math.round(decimal(number / multiple)) * multiple);
  }));
}
