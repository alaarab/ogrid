import type { Args } from '../arguments';
import type { IFormulaFunction } from '../types';
import { gammaTails } from './numeric';
import { check, fn, named, ofNumbers, ofStrictNumbers, strictNumber, type Functions } from './shared';
import { convert } from './units';

/** Text for a number of at most 10 digits. Those that start with the highest digit are negative (two's complement). */
function fromBase(args: Args, base: number): number {
  const value = args.value(0);
  check(typeof value !== 'boolean', '#VALUE!');
  const text = args.text(0);
  check(text.length <= 10 && [...text].every((digit) => Number.parseInt(digit, base) >= 0));
  const number = text ? Number.parseInt(text, base) : 0, all = base ** 10;
  return number >= all / 2 ? number - all : number;
}

function toBase(args: Args, number: number, base: number): string {
  const all = base ** 10;
  // Hexadecimal has 40 bits, the others 10 digits.
  check(number >= -all / 2 && number < all / 2);
  const text = (number < 0 ? number + all : number).toString(base).toUpperCase();
  if (!args.given(1)) return text;
  const places = Math.trunc(strictNumber(args, 1));
  check(places > 0 && places <= 10 && (number < 0 || text.length <= places));
  return number < 0 ? text : text.padStart(places, '0');
}

const BASES: Array<[name: string, base: number, words: string]> = [['BIN', 2, 'Binary'], ['OCT', 8, 'Octal'], ['DEC', 10, 'Decimal'], ['HEX', 16, 'Hexadecimal']];

/** BIN2DEC, DEC2HEX and the others. */
const conversions: Functions = Object.fromEntries(BASES.flatMap(([from, base, words]) => BASES.filter(([to]) => to !== from).map(([to, target, targetWords]): [string, IFormulaFunction] => {
  const read = (args: Args) => base === 10 ? Math.trunc(strictNumber(args, 0)) : fromBase(args, base);
  return [`${from}2${to}`, target === 10
    ? fn('number', `${words} number to decimal.`, read, true)
    : fn('number, [places]', `${words} number to ${targetWords.toLowerCase()}, with zeros in front up to a number of places.`, (args) => toBase(args, read(args), target), true)];
})));

const BIT_LIMIT = 2 ** 48;
const bits = (n: number) => {
  check(Number.isInteger(n) && n >= 0 && n < BIT_LIMIT);
  return n;
};
const ofBits = (description: string, calculate: (a: bigint, b: bigint) => bigint) =>
  ofNumbers('number1, number2', description, (a, b) => Number(calculate(BigInt(bits(a)), BigInt(bits(b)))));

function shift(number: number, places: number): number {
  const by = Math.trunc(places);
  check(Math.abs(by) <= 53);
  return bits(Math.floor(bits(number) * 2 ** by));
}

const erf = (x: number) => Math.sign(x) * gammaTails(0.5, x * x)[0];
const erfc = (x: number) => x < 0 ? 1 + gammaTails(0.5, x * x)[0] : gammaTails(0.5, x * x)[1];

const EULER = 0.5772156649015329;

/** J for the orders from 0 to n and more, by recurrence from a high order down, where it is stable (Miller). */
function besselJs(x: number, n: number): number[] {
  const start = 2 * Math.ceil((Math.max(n, x) + 30 + 12 * Math.cbrt(Math.max(n, x))) / 2);
  const values = new Array<number>(start + 2).fill(0);
  let next = 0, value = 1e-300, total = 0;
  for (let k = start; k >= 0; k--) {
    values[k] = value;
    if (k % 2 === 0) total += k ? 2 * value : value;
    [value, next] = [2 * k / x * value - next, value];
    if (Math.abs(value) > 1e250) {
      for (let i = k; i <= start; i++) values[i] = (values[i] ?? 0) * 1e-250;
      value *= 1e-250; next *= 1e-250; total *= 1e-250;
    }
  }
  return values.map((each) => each / total);
}

function besselJ(x: number, n: number): number {
  if (Math.abs(x) < 1e-50) return n ? 0 : 1;
  return (x < 0 && n % 2 ? -1 : 1) * (besselJs(Math.abs(x), n)[n] ?? 0);
}

/** Y0 and Y1 as series of J (Neumann), and the higher orders by recurrence. */
function besselY(x: number, n: number): number {
  const j = besselJs(x, n), at = (k: number) => j[k] ?? 0, log = Math.log(x / 2) + EULER;
  let y0 = log * at(0), y1 = (log - 1) * at(1) - at(0) / x;
  for (let k = 1; 2 * k < j.length; k++) {
    const sign = k % 2 ? 1 : -1;
    y0 += 2 * sign * at(2 * k) / k;
    y1 += sign * at(2 * k + 1) * (2 * k + 1) / (k * (k + 1));
  }
  y0 *= 2 / Math.PI; y1 *= 2 / Math.PI;
  for (let k = 0; k < n; k++) [y0, y1] = [y1, 2 * (k + 1) / x * y1 - y0];
  return y0;
}

function besselI(x: number, n: number): number {
  let term = 1;
  for (let k = 1; k <= n; k++) term *= x / 2 / k;
  let total = term;
  for (let k = 1; Math.abs(term) > Math.abs(total) * 1e-17; k++) { term *= x * x / 4 / (k * (k + n)); total += term; }
  return total;
}

/** The integral of e^(-x cosh t) cosh(nt), which even steps give exactly. */
function besselK(x: number, n: number): number {
  const step = Math.min(0.1, 0.6 / Math.sqrt(x));
  const at = (t: number) => (Math.exp(n * t - x * Math.cosh(t)) + Math.exp(-n * t - x * Math.cosh(t))) / 2;
  let total = at(0) / 2;
  for (let t = step, before = 0; ; t += step) {
    const value = at(t);
    total += value;
    if (value <= before && value <= total * 1e-18) return total * step;
    before = value;
  }
}

function ofBessel(kind: string, calculate: (x: number, n: number) => number, isAbove0: boolean): IFormulaFunction {
  return ofStrictNumbers('x, n', `Bessel function ${kind} of order n.`, (x, order) => {
    const n = Math.trunc(order);
    // Beyond this Excel has no result either.
    check(n >= 0 && Math.max(n, Math.abs(x)) < 1e5 && (!isAbove0 || x > 0));
    return calculate(x, n);
  });
}

export const engineering: Functions = {
  ...conversions,
  BITAND: ofBits('Bits that both numbers have.', (a, b) => a & b),
  BITOR: ofBits('Bits that either number has.', (a, b) => a | b),
  BITXOR: ofBits('Bits that only one of the numbers has.', (a, b) => a ^ b),
  BITLSHIFT: ofNumbers('number, shift_amount', 'Number with its bits moved to the left.', shift),
  BITRSHIFT: ofNumbers('number, shift_amount', 'Number with its bits moved to the right.', (number, places) => shift(number, -places)),
  BESSELI: ofBessel('I', besselI, false),
  BESSELJ: ofBessel('J', besselJ, false),
  BESSELK: ofBessel('K', besselK, true),
  BESSELY: ofBessel('Y', besselY, true),
  CONVERT: fn('number, from_unit, to_unit', 'Number in another unit, such as "km" and "mi".', (args) => convert(strictNumber(args, 0), args.text(1), args.text(2)), true),
  DELTA: ofStrictNumbers('number1, [number2]', '1 when two numbers are equal, otherwise 0.', (a, b = 0) => Number(a === b)),
  GESTEP: ofStrictNumbers('number, [step]', '1 when a number is at least step, otherwise 0.', (number, step = 0) => Number(number >= step)),
  ERF: ofStrictNumbers('lower_limit, [upper_limit]', 'Error function, from 0 to a number or between two.', (low, high?: number) => high === undefined ? erf(low) : erf(high) - erf(low)),
  'ERF.PRECISE': ofStrictNumbers('x', 'Error function from 0 to x.', erf),
  ...named('ERFC ERFC.PRECISE', ofStrictNumbers('x', 'Error function from x to infinity.', erfc)),
};
