import { define } from '../../arguments';
import { FormulaError, type IFormulaFunction } from '../../types';

/** Excel rejects SIN/COS/TAN arguments at or beyond 2^27 with #NUM!. */
const MAX_TRIG_ARG = 2 ** 27;

/** Undefined for a number outside the domain. */
const unary = (fn: (x: number) => number | undefined) => define(1, 1, (args) => fn(args.number(0)) ?? new FormulaError('#NUM!', 'Number out of range'));
const periodic = (fn: (x: number) => number) => unary((x) => Math.abs(x) >= MAX_TRIG_ARG ? undefined : fn(x));
const inverse = (fn: (x: number) => number) => unary((x) => Math.abs(x) > 1 ? undefined : fn(x));

/**
 * Trigonometry and angle conversion: SIN, COS, TAN, ASIN, ACOS, ATAN, ATAN2,
 * RADIANS, DEGREES. Angles are in radians, as in Excel.
 */
export function registerMathTrigFunctions(registry: Map<string, IFormulaFunction>): void {
  registry.set('SIN', periodic(Math.sin));
  registry.set('COS', periodic(Math.cos));
  registry.set('TAN', periodic(Math.tan));
  registry.set('ASIN', inverse(Math.asin));
  registry.set('ACOS', inverse(Math.acos));
  registry.set('ATAN', unary(Math.atan));
  registry.set('RADIANS', unary((x) => x * Math.PI / 180));
  registry.set('DEGREES', unary((x) => x * 180 / Math.PI));
  registry.set('LOG10', unary((x) => x <= 0 ? undefined : Math.log10(x)));

  // ATAN2(x_num, y_num): Excel takes x first, unlike Math.atan2(y, x).
  registry.set('ATAN2', define(2, 2, (args) => {
    const x = args.number(0), y = args.number(1);
    return x === 0 && y === 0 ? new FormulaError('#DIV/0!', 'ATAN2 of (0, 0)') : Math.atan2(y, x);
  }));
}
