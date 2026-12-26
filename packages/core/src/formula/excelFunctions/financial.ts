import { orThrow, type Args } from '../arguments';
import { serialValue } from '../evaluator';
import { dateArg, dayArg, serialDay, utcDate } from '../functions/date/shared';
import { solve } from './numeric';
import { check, divide, fn, ofNumbers, ofStrictNumbers, sum, type Functions } from './shared';

/** What is left of a loan after a number of payments. Paid at the beginning of each period with a `type`. */
function balance(rate: number, periods: number, payment: number, present: number, type: number): number {
  const factor = (1 + rate) ** periods;
  return -(present * factor + payment * (rate ? (factor - 1) / rate * (type ? 1 + rate : 1) : periods));
}

function payment(rate: number, periods: number, present: number, future: number, type: number): number {
  const factor = (1 + rate) ** periods;
  return -(present * factor + future) / (rate ? (factor - 1) / rate * (type ? 1 + rate : 1) : periods);
}

/** The interest in payment `period`. */
function interest(rate: number, period: number, periods: number, present: number, future = 0, type = 0): number {
  check(period >= 1 && period < periods + 1);
  const amount = payment(rate, periods, present, future, type);
  if (!type) return balance(rate, period - 1, amount, present, 0) * rate;
  return period === 1 ? 0 : (balance(rate, period - 2, amount, present, 1) - amount) * rate;
}

/** Interest or principal of several payments together. */
function cumulative(args: Args, isInterest: boolean): number {
  const [rate = 0, periods = 0, present = 0, start = 0, end = 0, type = 0] = [0, 1, 2, 3, 4, 5].map((i) => args.strictNumber(i));
  const from = Math.ceil(start), to = Math.floor(end);
  check(rate > 0 && periods > 0 && present > 0 && start >= 1 && end >= start && end <= periods && (type === 0 || type === 1));
  check(Number.isSafeInteger(from) && Number.isSafeInteger(to));
  const count = to - from + 1;
  args.context.consumeWork?.(count);
  let total = 0;
  for (let period = from; period <= to; period++) total += interest(rate, period, periods, present, 0, type);
  return isInterest ? total : payment(rate, periods, present, 0, type) * count - total;
}

/** Depreciation by the declining balance method in one period. */
function declining(cost: number, salvage: number, life: number, period: number, factor: number): number {
  const rate = Math.min(1, factor / life);
  const before = cost * (1 - rate) ** (period - 1);
  return Math.max(0, before - Math.max(salvage, before * (1 - rate)));
}

/** Declining balance, but straight-line depreciation from where that is more, for parts of periods too. */
function variableDeclining(cost: number, salvage: number, life: number, start: number, end: number, factor = 2, noSwitch = 0): number {
  check(cost >= 0 && salvage >= 0 && life > 0 && start >= 0 && end >= start && end <= life && factor > 0);
  let total = 0, value = cost, isStraight = false, straight = 0;
  for (let period = 0; period < Math.ceil(end); period++) {
    let amount = Math.min(value * Math.min(1, factor / life), Math.max(0, value - salvage));
    if (!noSwitch) {
      if (!isStraight) straight = (value - salvage) / (life - period);
      if (isStraight || straight > amount) { isStraight = true; amount = Math.max(0, Math.min(straight, value - salvage)); }
    }
    value -= amount;
    total += amount * Math.max(0, Math.min(end, period + 1) - Math.max(start, period));
  }
  return total;
}

/** Declining balance with a rate of three decimals. The first year has `months`, and a year more has the rest. */
function fixedDeclining(cost: number, salvage: number, life: number, period: number, month = 12): number {
  const months = Math.trunc(month), year = Math.trunc(period);
  check(cost >= 0 && salvage >= 0 && life > 0 && period >= 1 && months >= 1 && months <= 12 && year <= life + (months < 12 ? 1 : 0));
  if (cost === 0) return 0;
  const rate = Math.round((1 - (salvage / cost) ** (1 / life)) * 1000) / 1000;
  const first = cost * rate * months / 12;
  if (year === 1) return first;
  const before = (cost - first) * (1 - rate) ** (year - 2);
  return before * rate * (year > life ? (12 - months) / 12 : 1);
}

function modifiedReturn(args: Args): number {
  const flows = args.numbers(0, 1), financeRate = args.number(1), reinvestRate = args.number(2);
  const n = flows.length;
  // The money out as it is worth at the start, and the money in as it is worth at the end.
  const paid = sum(flows.map((flow, i) => flow < 0 ? flow / (1 + financeRate) ** i : 0));
  const earned = sum(flows.map((flow, i) => flow > 0 ? flow * (1 + reinvestRate) ** (n - 1 - i) : 0));
  check(n > 1 && paid < 0 && earned > 0, '#DIV/0!');
  return (earned / -paid) ** (1 / (n - 1)) - 1;
}

/** Payments, and how many years after the first each of them is. */
function datedFlows(args: Args, first: number): Array<[flow: number, years: number]> {
  const flows = args.matrix(first).flat().map((value) => orThrow(serialValue(value)));
  const days = args.matrix(first + 1).flat().map((value) => orThrow(serialDay(value)));
  check(flows.length === days.length && days.every((day) => day >= (days[0] ?? 0)));
  return flows.map((flow, i) => {
    check(typeof flow === 'number', '#VALUE!');
    return [flow, ((days[i] ?? 0) - (days[0] ?? 0)) / 365];
  });
}

const presentValue = (flows: Array<[number, number]>, rate: number) => sum(flows.map(([flow, years]) => flow / (1 + rate) ** years));

/** Days until a Treasury bill is due: at most a year. */
function billDays(args: Args): number {
  const start = dateArg(args, 0), days = dayArg(args, 1) - dayArg(args, 0);
  const aYearLater = utcDate(start.getUTCFullYear() + 1, start.getUTCMonth(), start.getUTCDate());
  check(days > 0 && dateArg(args, 1) <= aYearLater && args.strictNumber(2) > 0);
  return days;
}

/** The yield of a bond with half-yearly interest that is worth as much as a Treasury bill. */
function bondEquivalent(discount: number, days: number): number {
  if (days <= 182) return divide(365 * discount, 360 - discount * days);
  const price = 1 - discount * days / 360, years = days / (days === 366 ? 366 : 365);
  check(price > 0);
  return 2 * (Math.sqrt(years * years - (2 * years - 1) * (1 - 1 / price)) - years) / (2 * years - 1);
}

/** The digits after the point of a price such as 1.02, which stand for 2/16. */
function fractionUnit(fraction: number): [parts: number, scale: number] {
  const parts = Math.trunc(fraction);
  check(parts >= 0);
  check(parts > 0, '#DIV/0!');
  return [parts, 10 ** Math.ceil(Math.log10(parts))];
}

export const financial: Functions = {
  IPMT: ofNumbers('rate, per, nper, pv, [fv], [type]', 'Interest in one payment of a loan.', interest),
  PPMT: ofNumbers('rate, per, nper, pv, [fv], [type]', 'Principal in one payment of a loan.', (rate, period, periods, present, future = 0, type = 0) =>
    payment(rate, periods, present, future, type) - interest(rate, period, periods, present, future, type)),
  ISPMT: ofNumbers('rate, per, nper, pv', 'Interest in one period of a loan with equal repayments of principal.', (rate, period, periods, present) => present * rate * (divide(period, periods) - 1)),
  CUMIPMT: fn('rate, nper, pv, start_period, end_period, type', 'Interest in several payments of a loan together.', (args) => cumulative(args, true), true),
  CUMPRINC: fn('rate, nper, pv, start_period, end_period, type', 'Principal in several payments of a loan together.', (args) => cumulative(args, false), true),
  EFFECT: ofStrictNumbers('nominal_rate, npery', 'Interest rate of a year with compounding in npery periods.', (rate, periods) => {
    const n = Math.trunc(periods);
    check(rate > 0 && n >= 1);
    return (1 + rate / n) ** n - 1;
  }),
  NOMINAL: ofStrictNumbers('effect_rate, npery', 'Nominal rate of a year that gives this effective rate with npery periods.', (rate, periods) => {
    const n = Math.trunc(periods);
    check(rate > 0 && n >= 1);
    return n * ((1 + rate) ** (1 / n) - 1);
  }),
  FVSCHEDULE: fn('principal, schedule', 'Future value with another interest rate in each period.', (args) => {
    let value = args.strictNumber(0);
    args.each(1, 2, (cell) => {
      const rate = orThrow(serialValue(cell)) ?? 0;
      check(typeof rate === 'number', '#VALUE!');
      value *= 1 + rate;
    });
    return value;
  }, [0]),
  PDURATION: ofNumbers('rate, pv, fv', 'Number of periods until an investment has grown to fv.', (rate, present, future) => {
    check(rate > 0 && present > 0 && future > 0);
    return Math.log(future / present) / Math.log1p(rate);
  }),
  RRI: ofNumbers('nper, pv, fv', 'Interest rate at which an investment grows to fv.', (periods, present, future) => {
    check(periods > 0 && present !== 0);
    return (future / present) ** (1 / periods) - 1;
  }),
  MIRR: fn('values, finance_rate, reinvest_rate', 'Internal rate of return when money in is invested at another rate than money out is borrowed.', modifiedReturn, [1, 2]),
  XNPV: fn('rate, values, dates', 'Present value of payments on any dates.', (args) => {
    const rate = args.strictNumber(0);
    check(rate > 0);
    return presentValue(datedFlows(args, 1), rate);
  }, [0]),
  XIRR: fn('values, dates, [guess]', 'Internal rate of return of payments on any dates.', (args) => {
    const flows = datedFlows(args, 0), guess = args.strictNumber(2, 0.1);
    check(guess > -1 && flows.some(([flow]) => flow > 0) && flows.some(([flow]) => flow < 0));
    return solve((rate) => {
      args.context.consumeWork?.(flows.length);
      return presentValue(flows, rate);
    }, guess, -1);
  }, [2]),

  DB: ofNumbers('cost, salvage, life, period, [month]', 'Depreciation in one period by the fixed-declining balance method.', fixedDeclining),
  DDB: ofNumbers('cost, salvage, life, period, [factor]', 'Depreciation in one period by the double-declining balance method.', (cost, salvage, life, period, factor = 2) => {
    check(cost >= 0 && salvage >= 0 && life > 0 && period > 0 && period <= life && factor > 0);
    return declining(cost, salvage, life, period, factor);
  }),
  SYD: ofNumbers('cost, salvage, life, per', "Depreciation in one period by the sum-of-years' digits method.", (cost, salvage, life, period) => {
    check(salvage >= 0 && life > 0 && period > 0 && period <= life);
    return (cost - salvage) * (life - period + 1) * 2 / (life * (life + 1));
  }),
  VDB: fn('cost, salvage, life, start_period, end_period, [factor], [no_switch]', 'Depreciation between two times by the declining balance method, and straight-line from where that is more.', (args) => {
    args.context.consumeWork?.(Math.max(0, args.number(4)));
    return variableDeclining(args.number(0), args.number(1), args.number(2), args.number(3), args.number(4), args.number(5, 2), args.number(6));
  }, true),

  DOLLARDE: ofStrictNumbers('fractional_dollar, fraction', 'Price such as 1.02, for 1 and 2/16, as a decimal number.', (price, fraction) => {
    const [parts, scale] = fractionUnit(fraction), whole = Math.trunc(price);
    return whole + (price - whole) * scale / parts;
  }),
  DOLLARFR: ofStrictNumbers('decimal_dollar, fraction', 'Decimal price as one such as 1.02, for 1 and 2/16.', (price, fraction) => {
    const [parts, scale] = fractionUnit(fraction), whole = Math.trunc(price);
    return whole + (price - whole) * parts / scale;
  }),

  TBILLEQ: fn('settlement, maturity, discount', 'Yield of a Treasury bill as that of a bond.', (args) => bondEquivalent(args.strictNumber(2), billDays(args)), true),
  TBILLPRICE: fn('settlement, maturity, discount', 'Price of a Treasury bill of 100.', (args) => {
    const price = 100 * (1 - args.strictNumber(2) * billDays(args) / 360);
    check(price > 0);
    return price;
  }, true),
  TBILLYIELD: fn('settlement, maturity, pr', 'Yield of a Treasury bill at this price.', (args) => {
    const price = args.strictNumber(2);
    return (100 - price) / price * 360 / billDays(args);
  }, true),
};
