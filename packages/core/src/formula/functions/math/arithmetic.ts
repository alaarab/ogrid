import { define } from '../../arguments';
import { FormulaError, type IFormulaFunction } from '../../types';

function power(base: number, exponent: number): number | FormulaError {
  if (base === 0 && exponent <= 0) return new FormulaError(exponent ? '#DIV/0!' : '#NUM!', '0 has no such power');
  return base ** exponent;
}

function logarithm(number: number, base: number): number | FormulaError {
  if (number <= 0 || base <= 0) return new FormulaError('#NUM!', 'Only positive numbers have a logarithm');
  if (base === 1) return new FormulaError('#DIV/0!', 'There is no logarithm to base 1');
  // The quotient can land just off a whole power: ln(1000)/ln(10) is 2.9999999999999996.
  const result = Math.log(number) / Math.log(base);
  const whole = Math.round(result);
  return base ** whole === number ? whole : result;
}

/**
 * Elementary arithmetic, powers, logs, and constants/random: ABS, MOD, POWER,
 * SQRT, SIGN, QUOTIENT, LOG, LN, EXP, PI, RAND, RANDBETWEEN.
 */
export function registerMathArithmeticFunctions(registry: Map<string, IFormulaFunction>): void {
  registry.set('ABS', define(1, 1, (args) => Math.abs(args.number(0))));
  registry.set('SIGN', define(1, 1, (args) => Math.sign(args.number(0)) || 0));
  registry.set('EXP', define(1, 1, (args) => Math.exp(args.number(0))));
  registry.set('SQRT', define(1, 1, (args) => {
    const number = args.number(0);
    return number < 0 ? new FormulaError('#NUM!', 'Cannot take square root of negative number') : Math.sqrt(number);
  }));
  registry.set('POWER', define(2, 2, (args) => power(args.number(0), args.number(1))));
  registry.set('LOG', define(1, 2, (args) => logarithm(args.number(0), args.count > 1 ? args.number(1) : 10)));
  registry.set('LN', define(1, 1, (args) => logarithm(args.number(0), Math.E)));

  // The result has the sign of the divisor, unlike that of JS `%`: MOD(-3, 2) is 1.
  registry.set('MOD', define(2, 2, (args) => {
    const number = args.number(0), divisor = args.number(1);
    return divisor === 0 ? new FormulaError('#DIV/0!', 'Division by zero in MOD') : number - divisor * Math.floor(number / divisor);
  }));
  registry.set('QUOTIENT', define(2, 2, (args) => {
    const number = args.strictNumber(0), divisor = args.strictNumber(1);
    return divisor === 0 ? new FormulaError('#DIV/0!', 'QUOTIENT: division by zero') : Math.trunc(number / divisor);
  }));

  registry.set('PI', define(0, 0, () => Math.PI));
  registry.set('RAND', define(0, 0, () => Math.random()));
  registry.set('RANDBETWEEN', define(2, 2, (args) => {
    const low = Math.ceil(args.strictNumber(0)), high = Math.floor(args.strictNumber(1));
    return low > high ? new FormulaError('#NUM!', 'RANDBETWEEN bottom must be <= top') : Math.floor(Math.random() * (high - low + 1)) + low;
  }));
}
