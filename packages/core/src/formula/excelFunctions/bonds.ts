import type { Args } from '../arguments';
import { yearFraction } from '../functions/date/arithmetic';
import { dateArg, dateToSerial, isLeapYear, serialToDate, utcDate } from '../functions/date/shared';
import type { IFormulaFunction } from '../types';
import { solve } from './numeric';
import { check, divide, fn, strictNumber, type Functions } from './shared';

const DAY = 86_400_000;

/** Days between two dates by one of five ways to count: 0 and 4 have months of 30 days. */
function daysBetween(start: Date, end: Date, basis: number): number {
  if (start > end) return -daysBetween(end, start, basis);
  return Math.round(basis % 4 === 0 ? yearFraction(start, end, basis) * 360 : (end.getTime() - start.getTime()) / DAY);
}
const daysFrom = (start: Date, end: Date, basis: number) => Math.max(0, daysBetween(start, end, basis));

/** Days in a year. For basis 1 that is the average year from one date to the other. */
function yearLength(start: Date, end: Date, basis: number): number {
  if (basis !== 1) return basis === 3 ? 365 : 360;
  return start < end ? daysBetween(start, end, 1) / yearFraction(start, end, 1) : isLeapYear(start.getUTCFullYear()) ? 366 : 365;
}

/** A coupon date, `count` periods from another. Dates at the end of a month stay there. */
function addMonths(date: Date, months: number, isMonthEnd = isLastDay(date)): Date {
  const year = date.getUTCFullYear(), month = date.getUTCMonth() + months;
  const last = utcDate(year, month + 1, 0).getUTCDate();
  return utcDate(year, month, isMonthEnd ? last : Math.min(last, date.getUTCDate()));
}
const isLastDay = (date: Date) => utcDate(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1).getUTCDate() === 1;

interface Coupons {
  previous: Date;
  next: Date;
  /** Coupons still to come. */
  count: number;
  /** Days from the coupon before settlement, and in the whole period. */
  passed: number;
  length: number;
}

/** The coupon dates around settlement, counted back from maturity. */
function coupons(settlement: Date, maturity: Date, frequency: number, basis: number): Coupons {
  const months = 12 / frequency;
  let count = Math.max(1, Math.floor(((maturity.getUTCFullYear() - settlement.getUTCFullYear()) * 12 + maturity.getUTCMonth() - settlement.getUTCMonth()) / months));
  while (addMonths(maturity, -count * months) > settlement) count++;
  const previous = addMonths(maturity, -count * months), next = addMonths(maturity, (1 - count) * months);
  return {
    previous, next, count,
    passed: daysBetween(previous, settlement, basis),
    length: basis === 1 ? daysBetween(previous, next, 1) : yearLength(previous, next, basis) / frequency,
  };
}

/** Name(settlement, maturity, ..., [basis]), with settlement before maturity. */
function ofDates(signature: string, description: string, calculate: (settlement: Date, maturity: Date, numbers: number[], basis: number) => unknown): IFormulaFunction {
  const between = signature.split(',').length - 3;
  return fn(signature, description, (args) => {
    const settlement = dateArg(args, 0), maturity = dateArg(args, 1), numbers = Array.from({ length: between }, (_, i) => strictNumber(args, i + 2));
    check(settlement < maturity);
    return calculate(midnight(settlement), midnight(maturity), numbers, basisArg(args, between + 2));
  }, true);
}
const midnight = (date: Date) => utcDate(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

function basisArg(args: Args, index: number): number {
  const basis = Math.trunc(strictNumber(args, index));
  check(basis >= 0 && basis <= 4);
  return basis;
}

function couponFrequency(value: number): number {
  const frequency = Math.trunc(value);
  check(frequency === 1 || frequency === 2 || frequency === 4);
  return frequency;
}

const ofCoupons = (description: string, calculate: (coupons: Coupons, settlement: Date, basis: number) => unknown) =>
  ofDates('settlement, maturity, frequency, [basis]', description, (settlement, maturity, [frequency = 0], basis) =>
    calculate(coupons(settlement, maturity, couponFrequency(frequency), basis), settlement, basis));

/** Price for 100 of a bond, without the interest since its last coupon. `rate` and `yearly` are for a year. */
function price({ count, passed, length }: Coupons, rate: number, yearly: number, redemption: number, frequency: number): number {
  const coupon = 100 * rate / frequency, growth = 1 + yearly / frequency, wait = 1 - passed / length;
  const accrued = coupon * passed / length;
  if (count === 1) return (redemption + coupon) / (1 + wait * yearly / frequency) - accrued;
  let total = redemption / growth ** (count - 1 + wait);
  for (let i = 0; i < count; i++) total += coupon / growth ** (i + wait);
  return total - accrued;
}

const ofPrice = (known: 'yld' | 'pr', description: string, calculate: (bond: Coupons, rate: number, known: number, redemption: number, frequency: number) => number) =>
  ofDates(`settlement, maturity, rate, ${known}, redemption, frequency, [basis]`, description, (settlement, maturity, [rate = 0, value = 0, redemption = 0, times = 0], basis) => {
    const frequency = couponFrequency(times);
    check(rate >= 0 && redemption > 0 && (known === 'pr' ? value > 0 : value >= 0));
    return calculate(coupons(settlement, maturity, frequency, basis), rate, value, redemption, frequency);
  });

/** The yield at which `priceAt` gives this price. */
const yieldAt = (priceAt: (yearly: number) => number, value: number, frequency: number) => solve((yearly) => priceAt(yearly) - value, 0.05, -frequency);

/** Average time until the money comes in, in years. */
function duration(isModified: boolean): IFormulaFunction {
  return ofDates('settlement, maturity, coupon, yld, frequency, [basis]', `${isModified ? 'Modified duration' : 'Duration'} of a bond, in years.`, (settlement, maturity, [rate = 0, yearly = 0, times = 0], basis) => {
    const frequency = couponFrequency(times), { count, passed, length } = coupons(settlement, maturity, frequency, basis);
    check(rate >= 0 && yearly >= 0);
    const growth = 1 + yearly / frequency;
    let value = 0, weighted = 0;
    for (let i = 1; i <= count; i++) {
      const time = i - passed / length, part = (100 * rate / frequency + (i === count ? 100 : 0)) / growth ** time;
      value += part;
      weighted += part * time;
    }
    return weighted / value / frequency / (isModified ? growth : 1);
  });
}

/** Interest from issue to settlement, in parts of the regular coupon periods. */
function accruedInterest(args: Args): number {
  const [issue, firstInterest, settlement] = [0, 1, 2].map((i) => midnight(dateArg(args, i))) as [Date, Date, Date];
  const rate = strictNumber(args, 3), par = strictNumber(args, 4, 1000), frequency = couponFrequency(strictNumber(args, 5)), basis = basisArg(args, 6);
  const isFromIssue = args.flag(7, true);
  check(rate > 0 && par > 0 && issue < settlement);
  const months = 12 / frequency, isMonthEnd = isLastDay(firstInterest);
  let period = -1;
  if (isFromIssue) while (addMonths(firstInterest, (period + 1) * months, isMonthEnd) < settlement) period++;
  let periods = 0;
  for (let end = settlement; ; period--) {
    const start = addMonths(firstInterest, period * months, isMonthEnd), next = addMonths(firstInterest, (period + 1) * months, isMonthEnd);
    const length = basis === 1 ? daysBetween(start, next, 1) : yearLength(start, next, basis) / frequency;
    const isWhole = end !== settlement && issue <= start;
    periods += isWhole ? Number(isFromIssue) : daysFrom(issue > start ? issue : start, end, basis) / length;
    if (start <= issue) return par * rate / frequency * periods;
    if (start < settlement) end = start;
  }
}

/** Price for 100 of a bond whose first period is shorter or longer than the others. */
function oddFirstPrice([settlement, maturity, issue, first]: Date[], rate: number, yearly: number, redemption: number, frequency: number, basis: number): number {
  if (!settlement || !maturity || !issue || !first) return Number.NaN;
  const months = 12 / frequency, growth = 1 + yearly / frequency, coupon = 100 * rate / frequency;
  const isMonthEnd = isLastDay(maturity);
  // Back from the first coupon, the regular periods that the first one has a part of.
  let firstPart = 0, accrued = 0, wait = 0;
  for (let i = 0, end = first; end > issue; i++) {
    const start = addMonths(first, -(i + 1) * months, isMonthEnd);
    const length = basis === 1 ? daysBetween(start, end, 1) : yearLength(start, end, basis) / frequency;
    const from = issue > start ? issue : start;
    firstPart += issue > start ? daysFrom(from, end, basis) / length : 1;
    accrued += settlement >= end ? (issue > start ? daysFrom(from, end, basis) / length : 1) : daysFrom(from, settlement, basis) / length;
    if (settlement < end) wait += settlement <= start ? 1 : basis % 4 ? daysFrom(settlement, end, basis) / length : 1 - daysFrom(start, settlement, basis) / length;
    end = start;
  }
  const { count, previous } = coupons(first, maturity, frequency, basis);
  check(previous.getTime() === first.getTime());
  let total = redemption / growth ** (count + wait) + coupon * firstPart / growth ** wait;
  for (let i = 1; i <= count; i++) total += coupon / growth ** (i + wait);
  return total - coupon * accrued;
}

function oddFirst(isYield: boolean): IFormulaFunction {
  const known = isYield ? 'pr' : 'yld';
  return fn(`settlement, maturity, issue, first_coupon, rate, ${known}, redemption, frequency, [basis]`,
    `${isYield ? 'Yield' : 'Price for 100'} of a bond with a first period of another length.`, (args) => {
      const dates = [0, 1, 2, 3].map((i) => midnight(dateArg(args, i))) as [Date, Date, Date, Date];
      const [settlement, maturity, issue, first] = dates;
      const [rate = 0, value = 0, redemption = 0, times = 0] = [4, 5, 6, 7].map((i) => strictNumber(args, i));
      const frequency = couponFrequency(times), basis = basisArg(args, 8);
      check(maturity > first && first > settlement && settlement > issue && rate >= 0 && redemption > 0 && (isYield ? value > 0 : value >= 0));
      const priceAt = (yearly: number) => oddFirstPrice(dates, rate, yearly, redemption, frequency, basis);
      return isYield ? yieldAt(priceAt, value, frequency) : priceAt(value);
    }, true);
}

/** A bond whose last period is shorter or longer than the others. It pays simple interest until then. */
function oddLast(isYield: boolean): IFormulaFunction {
  const known = isYield ? 'pr' : 'yld';
  return fn(`settlement, maturity, last_interest, rate, ${known}, redemption, frequency, [basis]`,
    `${isYield ? 'Yield' : 'Price for 100'} of a bond with a last period of another length.`, (args) => {
      const [settlement, maturity, lastInterest] = [0, 1, 2].map((i) => midnight(dateArg(args, i))) as [Date, Date, Date];
      const [rate = 0, value = 0, redemption = 0, times = 0] = [3, 4, 5, 6].map((i) => strictNumber(args, i));
      const frequency = couponFrequency(times), basis = basisArg(args, 7), months = 12 / frequency;
      check(maturity > settlement && settlement > lastInterest && rate >= 0 && redemption > 0 && (isYield ? value > 0 : value >= 0));
      let whole = 0, accrued = 0, rest = 0;
      for (let i = 0, start = lastInterest; start < maturity; i++) {
        const next = addMonths(lastInterest, (i + 1) * months, false), end = next < maturity ? next : maturity;
        const length = daysBetween(start, next, basis);
        whole += daysBetween(start, end, basis) / length;
        if (settlement > start) accrued += daysBetween(start, settlement < end ? settlement : end, basis) / length;
        if (settlement < end) rest += daysBetween(settlement > start ? settlement : start, end, basis) / length;
        start = next;
      }
      const coupon = 100 * rate / frequency, paid = coupon * whole + redemption, cost = coupon * accrued + value;
      return isYield ? (paid - cost) / cost * frequency / rest : paid / (rest * value / frequency + 1) - coupon * accrued;
    }, true);
}

/** Interest that is paid at maturity: the parts of a year from issue to maturity, to settlement, and from there to maturity. */
function ofMaturity(known: 'yld' | 'pr', description: string, calculate: (rate: number, known: number, whole: number, passed: number, rest: number) => number): IFormulaFunction {
  return fn(`settlement, maturity, issue, rate, ${known}, [basis]`, description, (args) => {
    const [settlement, maturity, issue] = [0, 1, 2].map((i) => midnight(dateArg(args, i))) as [Date, Date, Date];
    const rate = strictNumber(args, 3), value = strictNumber(args, 4), basis = basisArg(args, 5);
    check(settlement < maturity && issue <= settlement && rate >= 0 && (known === 'pr' ? value > 0 : value >= 0));
    const year = yearLength(issue, settlement, basis);
    const whole = daysBetween(issue, maturity, basis) / year, passed = daysBetween(issue, settlement, basis) / year;
    return calculate(rate, value, whole, passed, whole - passed);
  }, true);
}

/** Depreciation in the French system. The first period is from the purchase to `first_period`. */
function amortization(isDegressive: boolean): IFormulaFunction {
  return fn('cost, date_purchased, first_period, salvage, period, rate, [basis]', `Depreciation in one period in the French system${isDegressive ? ', faster at the start' : ''}.`, (args) => {
    const cost = strictNumber(args, 0), bought = dateArg(args, 1), first = dateArg(args, 2), salvage = strictNumber(args, 3);
    const period = Math.trunc(strictNumber(args, 4)), basis = basisArg(args, 6);
    let rate = strictNumber(args, 5);
    check(cost >= salvage && salvage >= 0 && bought <= first && period >= 0 && rate > 0 && basis !== 2);
    const life = 1 / rate, isPart = bought < first, start = isPart ? yearFraction(bought, first, basis) : 1;
    if (!isDegressive) {
      const before = period ? cost * rate * (start + period - 1) : 0;
      return Math.max(0, Math.min(cost * rate * (period ? 1 : start), cost - salvage - before));
    }
    check(life >= 3 && !(life > 4 && life < 5));
    const periods = Math.ceil(life);
    if (cost === salvage || period > periods) return 0;
    rate *= life < 5 ? 1.5 : life <= 6 ? 2 : 2.5;
    let amount = Math.round(Math.min(start * rate * cost, cost - salvage)), value = cost - amount;
    args.context.consumeWork?.(period);
    for (let i = 1; i <= period; i++) {
      // The last period but one takes half of what is left, and the last one the rest.
      const left = periods + Number(isPart) - i - 1;
      amount = value < salvage ? 0 : value * (left === 2 ? 0.5 : left < 2 ? 1 : rate);
      value -= amount;
    }
    return Math.round(amount);
  }, true);
}

/** Name(settlement, maturity, number, number, [basis]) with the part of a year between the dates. */
const ofYearPart = (names: [string, string], description: string, calculate: (first: number, second: number, year: number) => number) =>
  ofDates(`settlement, maturity, ${names[0]}, ${names[1]}, [basis]`, description, (settlement, maturity, [first = 0, second = 0], basis) => {
    check(first > 0 && second > 0);
    return calculate(first, second, daysBetween(settlement, maturity, basis) / yearLength(settlement, maturity, basis));
  });

export const bonds: Functions = {
  COUPNUM: ofCoupons('Number of coupons between settlement and maturity.', ({ count }) => count),
  COUPPCD: ofCoupons('Coupon date before settlement.', ({ previous }) => serialToDate(dateToSerial(previous))),
  COUPNCD: ofCoupons('Coupon date after settlement.', ({ next }) => serialToDate(dateToSerial(next))),
  COUPDAYS: ofCoupons('Days in the coupon period that settlement is in.', ({ length }) => length),
  COUPDAYBS: ofCoupons('Days from the start of the coupon period to settlement.', ({ passed }) => passed),
  COUPDAYSNC: ofCoupons('Days from settlement to the next coupon.', ({ next, passed, length }, settlement, basis) => basis % 4 ? daysBetween(settlement, next, basis) : length - passed),
  PRICE: ofPrice('yld', 'Price for 100 of a bond that pays interest at regular times.', price),
  YIELD: ofPrice('pr', 'Yield of a bond that pays interest at regular times.', (bond, rate, value, redemption, frequency) => {
    if (bond.count > 1) return yieldAt((yearly) => price(bond, rate, yearly, redemption, frequency), value, frequency);
    const coupon = 100 * rate / frequency, part = bond.passed / bond.length;
    return ((redemption + coupon) / (value + coupon * part) - 1) * frequency / (1 - part);
  }),
  DURATION: duration(false),
  MDURATION: duration(true),
  ACCRINT: fn('issue, first_interest, settlement, rate, par, frequency, [basis], [calc_method]', 'Interest since issue of a bond that pays it at regular times.', accruedInterest, true),
  ACCRINTM: fn('issue, settlement, rate, par, [basis]', 'Interest since issue of a bond that pays it at maturity.', (args) => {
    const issue = midnight(dateArg(args, 0)), settlement = midnight(dateArg(args, 1)), rate = strictNumber(args, 2), par = strictNumber(args, 3, 1000), basis = basisArg(args, 4);
    check(issue < settlement && rate > 0 && par > 0);
    return par * rate * daysBetween(issue, settlement, basis) / yearLength(issue, settlement, basis);
  }, true),
  DISC: ofYearPart(['pr', 'redemption'], 'Discount rate of a security.', (value, redemption, year) => (redemption - value) / redemption / year),
  INTRATE: ofYearPart(['investment', 'redemption'], 'Interest rate of a fully invested security.', (investment, redemption, year) => (redemption - investment) / investment / year),
  RECEIVED: ofYearPart(['investment', 'discount'], 'Amount at maturity for a fully invested security.', (investment, discount, year) => {
    check(discount * year < 1);
    return investment / (1 - discount * year);
  }),
  PRICEDISC: ofYearPart(['discount', 'redemption'], 'Price for 100 of a discounted security.', (discount, redemption, year) => redemption * (1 - discount * year)),
  YIELDDISC: ofYearPart(['pr', 'redemption'], 'Yield of a discounted security.', (value, redemption, year) => (redemption / value - 1) / year),
  PRICEMAT: ofMaturity('yld', 'Price for 100 of a security that pays interest at maturity.', (rate, yearly, whole, passed, rest) => 100 * ((1 + whole * rate) / (1 + rest * yearly) - passed * rate)),
  YIELDMAT: ofMaturity('pr', 'Yield of a security that pays interest at maturity.', (rate, value, whole, passed, rest) => {
    const cost = value / 100 + passed * rate;
    return divide((1 + whole * rate - cost) / cost, rest);
  }),
  ODDFPRICE: oddFirst(false),
  ODDFYIELD: oddFirst(true),
  ODDLPRICE: oddLast(false),
  ODDLYIELD: oddLast(true),
  AMORDEGRC: amortization(true),
  AMORLINC: amortization(false),
};
