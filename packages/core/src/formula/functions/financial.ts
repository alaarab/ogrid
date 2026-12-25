import { define } from '../arguments';
import { FormulaError, type IFormulaFunction } from '../types';

/** The interest rate where an equation is zero: near the guess when that works, otherwise any. */
function solveRate(equation: (rate: number) => number, guess: number, tolerance: number): number | undefined {
  // First try the caller's guess, with a hard cap and a safeguarded step.
  let rate = guess;
  for (let i = 0; i < 30; i++) {
    const value = equation(rate);
    if (Number.isFinite(value) && Math.abs(value) <= tolerance) return rate;
    const h = Math.max(1e-7, Math.abs(rate) * 1e-5);
    const derivative = (equation(rate + h) - equation(rate - h)) / (2 * h);
    const next = rate - value / derivative;
    if (!Number.isFinite(next) || next <= -0.999999 || Math.abs(next - rate) > 1) break;
    // As exact as numbers get.
    if (Math.abs(next - rate) < 1e-14) return next;
    rate = next;
  }
  // Search a finite bracket, then bisect for at most 100 iterations.
  let low = -0.999;
  let high = Math.max(1, guess);
  let lowValue = equation(low);
  let highValue = equation(high);
  for (let i = 0; i < 32 && Math.sign(lowValue) === Math.sign(highValue); i++) {
    high *= 2;
    highValue = equation(high);
  }
  if (Number.isNaN(lowValue) || Number.isNaN(highValue) || Math.sign(lowValue) === Math.sign(highValue)) return undefined;
  for (let i = 0; i < 100; i++) {
    rate = (low + high) / 2;
    const value = equation(rate);
    if (Number.isNaN(value)) return undefined;
    if (Math.abs(value) <= tolerance || high - low < 1e-15) return rate;
    if (Math.sign(value) === Math.sign(lowValue)) { low = rate; lowValue = value; } else high = rate;
  }
  return rate;
}

/** (1+rate)^periods, and what one payment each period grows to; with a type the payments are at the beginning. */
function growth(rate: number, periods: number, type: number): [factor: number, payments: number] {
  const factor = (1 + rate) ** periods;
  return [factor, rate === 0 ? periods : (factor - 1) / rate * (type !== 0 ? 1 + rate : 1)];
}

export function registerFinancialFunctions(registry: Map<string, IFormulaFunction>): void {
  // PMT(rate, nper, pv, [fv=0], [type=0]): periodic payment for a loan/annuity.
  registry.set('PMT', define(3, 5, (args) => {
    const periods = args.number(1);
    if (periods === 0) return new FormulaError('#NUM!', 'PMT: nper cannot be 0');
    const [factor, payments] = growth(args.number(0), periods, args.number(4));
    return -(args.number(2) * factor + args.number(3)) / payments;
  }));

  // FV(rate, nper, pmt, [pv=0], [type=0]): future value of an investment.
  registry.set('FV', define(3, 5, (args) => {
    const [factor, payments] = growth(args.number(0), args.number(1), args.number(4));
    return -(args.number(3) * factor + args.number(2) * payments);
  }));

  // PV(rate, nper, pmt, [fv=0], [type=0]): present value of an annuity.
  registry.set('PV', define(3, 5, (args) => {
    const [factor, payments] = growth(args.number(0), args.number(1), args.number(4));
    return -(args.number(3) + args.number(2) * payments) / factor;
  }));

  // NPER(rate, pmt, pv, [fv=0], [type=0]): number of periods for an annuity.
  registry.set('NPER', define(3, 5, (args) => {
    const rate = args.number(0), pmt = args.number(1), pv = args.number(2), fv = args.number(3);
    if (rate === 0) return pmt === 0 ? new FormulaError('#NUM!', 'NPER: pmt cannot be 0 when rate is 0') : -(pv + fv) / pmt;
    const payment = pmt * (args.number(4) !== 0 ? 1 + rate : 1);
    const above = payment - fv * rate, below = payment + pv * rate;
    if (!(above / below > 0 && below !== 0)) return new FormulaError('#NUM!', 'NPER: logarithm of non-positive number');
    return Math.log(above / below) / Math.log(1 + rate);
  }));

  // RATE(nper, pmt, pv, [fv=0], [type=0], [guess=0.1]): interest rate per period.
  registry.set('RATE', define(3, 6, (args) => {
    const nper = args.number(0), pmt = args.number(1), pv = args.number(2), fv = args.number(3), type = args.number(4), guess = args.number(5, 0.1);
    if (nper <= 0 || guess <= -1 || (type !== 0 && type !== 1)) return new FormulaError('#NUM!', 'Invalid RATE arguments');
    if (pmt === 0 && pv === 0 && fv !== 0) return new FormulaError('#NUM!', 'RATE needs something that grows');
    // Normalise by the discount factor so long loans don't overflow (1+r)^n.
    const equation = (rate: number): number => {
      if (Math.abs(rate) < 1e-10) return pv + pmt * nper + fv;
      const exponent = -nper * Math.log1p(rate);
      return pv + pmt * (1 + rate * type) * (-Math.expm1(exponent)) / rate + (fv === 0 ? 0 : fv * Math.exp(exponent));
    };
    const tolerance = Math.max(1, Math.abs(pv), Math.abs(pmt), Math.abs(fv)) * 1e-10;
    if (Math.abs(equation(0)) <= tolerance) return 0;
    return solveRate(equation, guess, tolerance) ?? new FormulaError('#NUM!', 'RATE did not converge');
  }));

  // NPV(rate, value1, [value2], ...): net present value of cash flows.
  registry.set('NPV', define(2, -1, (args) => {
    const rate = args.number(0);
    return args.numbers(1).reduce((total, flow, i) => total + flow / (1 + rate) ** (i + 1), 0);
  }));

  // IRR(values, [guess=0.1]): the rate at which the net present value is 0.
  registry.set('IRR', define(1, 2, (args) => {
    const nums = args.numbers(0, 1), guess = args.number(1, 0.1);
    if (guess <= -1 || !nums.some((flow) => flow > 0) || !nums.some((flow) => flow < 0)) return new FormulaError('#NUM!', 'IRR needs money in and out');
    const presentValue = (rate: number): number => {
      args.context.consumeWork?.(nums.length);
      let sum = 0;
      for (let i = nums.length - 1; i >= 0; i--) sum = sum / (1 + rate) + (nums[i] ?? 0);
      return sum;
    };
    return solveRate(presentValue, guess, Math.max(...nums.map(Math.abs)) * 1e-12) ?? new FormulaError('#NUM!', 'IRR did not converge');
  }));

  // SLN(cost, salvage, life): straight-line depreciation.
  registry.set('SLN', define(3, 3, (args) => {
    const life = args.number(2);
    return life === 0 ? new FormulaError('#DIV/0!', 'SLN: life cannot be 0') : (args.number(0) - args.number(1)) / life;
  }));
}
