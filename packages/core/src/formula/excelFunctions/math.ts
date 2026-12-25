import { Args, orThrow } from '../arguments';
import { checkArraySize } from '../arrays';
import { logicalValue, serialValue, toNumber } from '../evaluator';
import { valueNode } from '../references';
import { FormulaError, type ASTNode, type IFormulaFunction } from '../types';
import { check, divide, fn, isBlank, ofNumbers, ofStrictNumbers, sameAs, strictNumber, sum, type Functions } from './shared';
import { pairs } from './statistics';

/** Excel has no SIN and the like from here on. */
const MAX_ANGLE = 2 ** 27;
const ofAngle = (description: string, calculate: (x: number) => number) => ofNumbers('number', description, (x) => {
  check(Math.abs(x) < MAX_ANGLE);
  return calculate(x);
});
const ofRange = (description: string, isFine: (x: number) => boolean, calculate: (x: number) => number) => ofNumbers('number', description, (x) => {
  check(isFine(x));
  return calculate(x);
});
const inverted = (calculate: (x: number) => number) => (x: number) => divide(1, calculate(x));

const ROMAN: Array<[value: number, digits: string]> = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
/** Shorter ways to write a number, each allowed from this form on. */
const SHORT_ROMAN: Array<Array<[value: number, digits: string]>> = [
  [], [[950, 'LM'], [450, 'LD'], [95, 'VC'], [45, 'VL']], [[990, 'XM'], [490, 'XD'], [99, 'IC'], [49, 'IL']], [[995, 'VM'], [495, 'VD']], [[999, 'IM'], [499, 'ID']],
];

function toRoman(number: number, form: number): string {
  let rest = Math.trunc(number), text = '';
  check(rest >= 0 && rest < 4000 && form >= 0 && form <= 4, '#VALUE!');
  const digits = [...ROMAN, ...SHORT_ROMAN.slice(0, form + 1).flat()].sort(([a], [b]) => b - a);
  for (const [value, letters] of digits) for (; rest >= value; rest -= value) text += letters;
  return text;
}

const ROMAN_VALUES: Record<string, number> = { M: 1000, D: 500, C: 100, L: 50, X: 10, V: 5, I: 1 };

function fromRoman(input: string): number {
  const [, minus, text = ''] = /^(-?)([MDCLXVI]*)$/.exec(input.trim().toUpperCase()) ?? [];
  check(minus !== undefined && input.length <= 255, '#VALUE!');
  const values = [...text].map((letter) => ROMAN_VALUES[letter] ?? 0);
  // A smaller digit before a larger one counts against it.
  const total = sum(values.map((value, i) => value < (values[i + 1] ?? 0) ? -value : value));
  return minus && total ? -total : total;
}

function toRadix(value: number, base: number, length = 0): string {
  const number = Math.trunc(value), radix = Math.trunc(base), size = Math.trunc(length);
  check(number >= 0 && number < 2 ** 53 && radix >= 2 && radix <= 36 && size >= 0 && size <= 255);
  return number.toString(radix).toUpperCase().padStart(size, '0');
}

function fromRadix(text: string, base: number): number {
  const radix = Math.trunc(base);
  check(text.length <= 255 && radix >= 2 && radix <= 36);
  return [...text.trim()].reduce((total, letter) => {
    const digit = Number.parseInt(letter, 36);
    check(digit < radix);
    return total * radix + digit;
  }, 0);
}

/** The functions AGGREGATE has numbers for. Those from 14 on also take a place, and arrays. */
const AGGREGATES = 'AVERAGE COUNT COUNTA MAX MIN PRODUCT STDEV.S STDEV.P SUM VAR.S VAR.P MEDIAN MODE.SNGL LARGE SMALL PERCENTILE.INC QUARTILE.INC PERCENTILE.EXC QUARTILE.EXC'.split(' ');

/** The values of a range that the options leave in, and null for the others. */
function visibleCells(args: Args, index: number, option: number): unknown[][] {
  const { area, values } = args.table(index), { context } = args;
  const skipsErrors = option % 4 > 1, skipsHidden = option % 2 === 1, skipsTotals = option < 4;
  return values.map((row, r) => row.map((value, c) => {
    if (skipsErrors && value instanceof FormulaError) return null;
    if (!area) return value;
    const address = { ...area.start, row: area.start.row + r, col: area.start.col + c };
    if (skipsHidden && context.isRowHidden?.(address.row, address.sheet)) return null;
    return skipsTotals && /\b(SUBTOTAL|AGGREGATE)\s*\(/i.test(context.getCellFormula?.(address) ?? '') ? null : value;
  }));
}

const aggregate: IFormulaFunction = {
  ...fn('function_num, options, ref1, [ref2], ...', 'Calculates a total or a statistic that can leave out errors, hidden rows and other totals.', () => undefined, [0, 1]),
  evaluate(nodes, context, evaluator) {
    const read = new Args(nodes, context, evaluator), which = read.whole(0), option = read.whole(1);
    check(which >= 1 && which <= 19 && option >= 0 && option <= 7, '#VALUE!');
    const takesPlace = which > 13;
    check(!takesPlace || read.count === 4, '#VALUE!');
    const args: ASTNode[] = [];
    for (let i = 2; i < (takesPlace ? 3 : read.count); i++) {
      check(takesPlace || read.area(i) !== undefined, '#VALUE!');
      args.push(valueNode(visibleCells(read, i, option)));
    }
    if (takesPlace) args.push(valueNode(read.raw(3)));
    return evaluator.evaluate({ kind: 'functionCall', name: AGGREGATES[which - 1] ?? '', args }, context);
  },
};

const squares = (signature: string, description: string, calculate: (x: number, y: number) => number) => fn(signature, description, (args) => {
  const [xs, ys] = pairs(args);
  check(xs.length > 0, '#DIV/0!');
  return sum(xs.map((x, i) => calculate(x, ys[i] ?? 0)));
});

export const math: Functions = {
  SINH: ofNumbers('number', 'Hyperbolic sine.', Math.sinh),
  COSH: ofNumbers('number', 'Hyperbolic cosine.', Math.cosh),
  TANH: ofNumbers('number', 'Hyperbolic tangent.', Math.tanh),
  ASINH: ofNumbers('number', 'Inverse hyperbolic sine.', Math.asinh),
  ACOSH: ofRange('Inverse hyperbolic cosine.', (x) => x >= 1, Math.acosh),
  ATANH: ofRange('Inverse hyperbolic tangent.', (x) => Math.abs(x) < 1, Math.atanh),
  ACOTH: ofRange('Inverse hyperbolic cotangent.', (x) => Math.abs(x) > 1, (x) => Math.atanh(1 / x)),
  ACOT: ofNumbers('number', 'Inverse cotangent, from 0 to pi.', (x) => Math.atan2(1, x)),
  COT: ofAngle('Cotangent of an angle in radians.', inverted(Math.tan)),
  CSC: ofAngle('Cosecant of an angle in radians.', inverted(Math.sin)),
  SEC: ofAngle('Secant of an angle in radians.', inverted(Math.cos)),
  COTH: ofAngle('Hyperbolic cotangent.', inverted(Math.tanh)),
  CSCH: ofAngle('Hyperbolic cosecant.', inverted(Math.sinh)),
  SECH: ofAngle('Hyperbolic secant.', inverted(Math.cosh)),

  AGGREGATE: aggregate,
  'CEILING.PRECISE': sameAs('CEILING.MATH', 'number, [significance]', 'Rounds up to a multiple of significance.', true),
  'ISO.CEILING': sameAs('CEILING.MATH', 'number, [significance]', 'Rounds up to a multiple of significance.', true),
  'FLOOR.PRECISE': sameAs('FLOOR.MATH', 'number, [significance]', 'Rounds down to a multiple of significance.', true),
  COMBINA: fn('number, number_chosen', 'Number of choices that may repeat things.', (args) => {
    const n = args.whole(0), k = args.whole(1);
    check(n >= 0 && k >= 0 && (n > 0 || k === 0));
    let result = 1;
    for (let i = 1; i <= Math.min(k, n - 1) && result < Infinity; i++) result *= (n + k - i) / i;
    return Math.round(result);
  }, true),
  FACTDOUBLE: ofStrictNumbers('number', 'Product of a number and every second number below it.', (number) => {
    const n = Math.trunc(number);
    check(n >= -1);
    let result = 1;
    for (let i = n; i > 1 && result < Infinity; i -= 2) result *= i;
    return result;
  }),
  MULTINOMIAL: fn('number1, [number2], ...', 'Factorial of a sum of numbers, divided by the factorial of each of them.', (args) => {
    let total = 0, result = 1;
    args.each(0, args.count, (value) => {
      const n = Math.trunc(orThrow(toNumber(value)));
      check(typeof value !== 'boolean', '#VALUE!');
      check(n >= 0);
      args.context.consumeWork?.(n);
      for (let i = 1; i <= n && result < Infinity; i++) result *= ++total / i;
    });
    return Math.round(result);
  }),
  SQRTPI: ofStrictNumbers('number', 'Square root of a number times pi.', (number) => {
    check(number >= 0);
    return Math.sqrt(number * Math.PI);
  }),
  SERIESSUM: fn('x, n, m, coefficients', 'Sum of a power series: the powers of x start at n and go up by m.', (args) => {
    const x = strictNumber(args, 0), n = strictNumber(args, 1), m = strictNumber(args, 2);
    let total = 0, i = 0;
    args.each(3, 4, (raw) => {
      const factor = orThrow(serialValue(raw)) ?? 0;
      check(typeof factor === 'number', '#VALUE!');
      total += factor * x ** (n + m * i++);
    });
    return total;
  }, [0, 1, 2]),
  SUMX2MY2: squares('array_x, array_y', 'Sum of the differences of squares: x² - y².', (x, y) => x * x - y * y),
  SUMX2PY2: squares('array_x, array_y', 'Sum of the sums of squares: x² + y².', (x, y) => x * x + y * y),
  SUMXMY2: squares('array_x, array_y', 'Sum of the squares of differences: (x - y)².', (x, y) => (x - y) ** 2),
  PERCENTOF: fn('data_subset, data_all', 'Sum of a part of the data, divided by the sum of all of it.', (args) => divide(sum(args.numbers(0, 1)), sum(args.numbers(1, 2)))),
  MUNIT: fn('dimension', 'Identity matrix of this size.', (args) => {
    const size = args.whole(0);
    checkArraySize(size, size, args.context);
    return Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_cell, c) => Number(r === c)));
  }),
  BASE: ofNumbers('number, radix, [min_length]', 'Number as text in another base, with zeros in front up to a length.', toRadix),
  DECIMAL: fn('text, radix', 'Number that text stands for in another base.', (args) => fromRadix(args.text(0), args.number(1)), true),
  ROMAN: fn('number, [form]', 'Number in Roman numerals. A higher form is shorter.', (args) => {
    const form = args.value(1);
    return toRoman(args.number(0), typeof form === 'boolean' ? orThrow(logicalValue(form)) ? 0 : 4 : args.whole(1));
  }, true),
  ARABIC: fn('text', 'Number that Roman numerals stand for.', (args) => {
    const text = args.value(0);
    check(typeof text === 'string' || isBlank(text), '#VALUE!');
    return fromRoman(args.text(0));
  }, true),
};
