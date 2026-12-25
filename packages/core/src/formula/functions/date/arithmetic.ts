import { define, orThrow, type Args } from '../../arguments';
import { toNumber } from '../../evaluator';
import { FormulaError, type IFormulaFunction } from '../../types';
import { dateArg, dateToSerial, dayArg, isLeapYear, looseDateArg, looseDayArg, MAX_DATE_SERIAL, parseWeekendNumber, serialDay, serialToDate, toDate, utcDate, weekday } from './shared';

const DAY_MS = 86_400_000;
const SATURDAY_AND_SUNDAY = [false, false, false, false, false, true, true];

/** Year, month from 0, and day of a date argument. */
function partsOf(args: Args, index: number): [year: number, month: number, day: number] {
  const date = looseDateArg(args, index);
  return [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()];
}

/**
 * Date arithmetic, differences, and business-day calculations: DATEDIF, EDATE,
 * EOMONTH, NETWORKDAYS, NETWORKDAYS.INTL, DAYS, DAYS360, ISOWEEKNUM, WEEKNUM,
 * YEARFRAC, WORKDAY, WORKDAY.INTL.
 */
export function registerDateArithmeticFunctions(registry: Map<string, IFormulaFunction>): void {
  registry.set('DATEDIF', define(3, 3, (args) => {
    const [sy, sm, sd] = partsOf(args, 0), [ey, em, ed] = partsOf(args, 1);
    const days = looseDayArg(args, 1) - looseDayArg(args, 0);
    if (days < 0) return new FormulaError('#NUM!', 'DATEDIF start date must be <= end date');
    const months = (ey - sy) * 12 + em - sm - (ed < sd ? 1 : 0);
    switch (args.text(2).toUpperCase()) {
      case 'Y': return Math.floor(months / 12);
      case 'M': return months;
      case 'D': return days;
      case 'YM': return months % 12;
      case 'MD': return ed >= sd ? ed - sd : ed - sd + utcDate(ey, em, 0).getUTCDate();
      case 'YD': {
        const year = ey - (em < sm || (em === sm && ed < sd) ? 1 : 0);
        return Math.floor((utcDate(ey, em, ed).getTime() - utcDate(year, sm, sd).getTime()) / DAY_MS);
      }
      default: return new FormulaError('#NUM!', 'Invalid DATEDIF unit');
    }
  }));

  registry.set('EDATE', define(2, 2, (args) => {
    const [year, from, ownDay] = partsOf(args, 0);
    const day = dayArg(args, 0) === 60 ? 29 : ownDay;
    // A day the month doesn't have becomes its last: a month after January 31 is February 28 or 29.
    const month = from + args.whole(1);
    const last = utcDate(year, month + 1, 0);
    const isFebruary1900 = last.getUTCFullYear() === 1900 && last.getUTCMonth() === 1;
    if (isFebruary1900 && day >= 29) return toDate(60);
    return serialToDate(dateToSerial(utcDate(year, month, Math.min(day, last.getUTCDate()))));
  }));

  registry.set('EOMONTH', define(2, 2, (args) => {
    const [year, month] = partsOf(args, 0);
    const last = utcDate(year, month + args.whole(1) + 1, 0);
    return last.getUTCFullYear() === 1900 && last.getUTCMonth() === 1 ? toDate(60) : serialToDate(dateToSerial(last));
  }));

  registry.set('NETWORKDAYS', define(2, 3, (args) => networkDays(args, SATURDAY_AND_SUNDAY, 2)));
  registry.set('NETWORKDAYS.INTL', define(2, 4, (args) => networkDays(args, weekendMask(args, 2), 3)));
  registry.set('WORKDAY', define(2, 3, (args) => serialToDate(workday(args, SATURDAY_AND_SUNDAY, 2))));
  registry.set('WORKDAY.INTL', define(2, 4, (args) => serialToDate(workday(args, weekendMask(args, 2), 3))));

  registry.set('DAYS', define(2, 2, (args) => looseDayArg(args, 0) - looseDayArg(args, 1)));

  registry.set('DAYS360', define(2, 3, (args) => days360(partsOf(args, 0), partsOf(args, 1), args.flag(2), false)));

  registry.set('ISOWEEKNUM', define(1, 1, (args) => isoWeek(dateArg(args, 0))));

  // WEEKNUM(date, [return_type=1]). Week 1 is the week containing January 1;
  // return_type picks the day weeks start on (1/17 Sunday, 2/11 Monday, 12-16
  // Tuesday-Saturday). 21 is ISO 8601.
  registry.set('WEEKNUM', define(1, 2, (args) => {
    const returnType = args.whole(1, 1);
    if (returnType === 21) return isoWeek(dateArg(args, 0));
    const weekStart = WEEK_START[returnType];
    if (weekStart === undefined) return new FormulaError('#NUM!', 'Invalid WEEKNUM return_type');
    const [year] = partsOf(args, 0);
    const jan1 = orThrow(dateToSerial(utcDate(year, 0, 1)));
    return Math.floor((dayArg(args, 0) - jan1 + (weekday(jan1) - weekStart + 7) % 7) / 7) + 1;
  }));

  registry.set('YEARFRAC', define(2, 3, (args) => {
    const basis = args.whole(2);
    if (basis < 0 || basis > 4) return new FormulaError('#NUM!', 'YEARFRAC basis must be 0 through 4');
    const start = dateArg(args, 0), end = dateArg(args, 1);
    return start <= end ? yearFraction(start, end, basis) : yearFraction(end, start, basis);
  }));
}

/** WEEKNUM return_type to the first day of the week (Mon=0 ... Sun=6). */
const WEEK_START: Record<number, number> = { 1: 6, 2: 0, 11: 0, 12: 1, 13: 2, 14: 3, 15: 4, 16: 5, 17: 6 };

/** Part of a year between two dates, by one of Excel's five ways to count days. */
export function yearFraction(start: Date, end: Date, basis: number): number {
  const parts = (date: Date) => [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()] as const;
  const [sy, sm, startDay] = parts(start), [ey, em, endDay] = parts(end);
  const days = (Date.UTC(ey, em - 1, endDay) - Date.UTC(sy, sm - 1, startDay)) / 86400000;
  if (basis === 2) return days / 360;
  if (basis === 3) return days / 365;
  if (basis === 1) {
    if (sy === ey) return days / (isLeapYear(sy) ? 366 : 365);
    const isWithinAYear = sy + 1 === ey && (sm > em || (sm === em && startDay >= endDay));
    if (!isWithinAYear) return days / ((Date.UTC(ey + 1, 0, 1) - Date.UTC(sy, 0, 1)) / 86400000 / (ey - sy + 1));
    const hasLeapDay = (isLeapYear(sy) && sm <= 2) || (isLeapYear(ey) && (em > 2 || (em === 2 && endDay === 29)));
    return days / (hasLeapDay ? 366 : 365);
  }
  return days360([sy, sm - 1, startDay], [ey, em - 1, endDay], basis === 4, true) / 360;
}

/**
 * Days between two dates in a year of twelve months of 30 days, by the American
 * or the European rule. YEARFRAC also takes the end of February for the 30th in
 * the second date.
 */
function days360([sy, sm, sd]: [number, number, number], [ey, em, ed]: [number, number, number], isEuropean: boolean, isFraction: boolean): number {
  const isFebruaryEnd = (year: number, month: number, day: number) => !isEuropean && month === 1 && day === (isLeapYear(year) ? 29 : 28);
  const startDay = sd === 31 || isFebruaryEnd(sy, sm, sd) ? 30 : sd;
  const endsWithStart = isFraction && isFebruaryEnd(sy, sm, sd) && isFebruaryEnd(ey, em, ed);
  const endDay = endsWithStart || (ed === 31 && (isEuropean || startDay === 30)) ? 30 : ed;
  return (ey - sy) * 360 + (em - sm) * 30 + endDay - startDay;
}

/** ISO 8601 week number: weeks start Monday; week 1 holds the year's first Thursday. */
function isoWeek(date: Date): number {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7; // Mon=1 ... Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - day); // the Thursday of this week
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.ceil(((d.getTime() - yearStart) / 86400000 + 1) / 7);
}

/** Weekend argument of the .INTL functions: a 1-17 code or a "0000011" Mon-Sun mask. */
function weekendMask(args: Args, index: number): boolean[] {
  if (!args.given(index)) return SATURDAY_AND_SUNDAY;
  const value = args.value(index);
  if (typeof value === 'string') {
    if (!/^[01]{7}$/.test(value)) throw new FormulaError('#VALUE!', 'Weekend string must be seven 0/1 characters');
    return value.split('').map((c) => c === '1');
  }
  const mask = parseWeekendNumber(Math.trunc(orThrow(toNumber(value))));
  if (!mask) throw new FormulaError('#NUM!', 'Invalid weekend number');
  return mask;
}

function networkDays(args: Args, mask: boolean[], holidaysIndex: number): number {
  const start = dayArg(args, 0), end = dayArg(args, 1);
  const from = Math.min(start, end), to = Math.max(start, end);
  let count = workingDays(from, to, mask);
  for (const holiday of holidayDays(args, holidaysIndex)) if (holiday >= from && holiday <= to && !mask[weekday(holiday)]) count--;
  return end >= start ? count : -count;
}

function holidayDays(args: Args, index: number): Set<number> {
  const days = new Set<number>();
  if (args.given(index)) {
    args.each(index, index + 1, (value) => {
      if (value !== null && value !== undefined && value !== '') days.add(orThrow(serialDay(value)));
    });
  }
  return days;
}

function workingDays(from: number, to: number, mask: boolean[]): number {
  const length = to - from + 1;
  const perWeek = mask.filter(day => !day).length;
  let count = Math.floor(length / 7) * perWeek;
  for (let i = 0; i < length % 7; i++) if (!mask[weekday(from + i)]) count++;
  return count;
}

function workday(args: Args, mask: boolean[], holidaysIndex: number): number | FormulaError {
  const start = dayArg(args, 0), days = args.whole(1);
  if (mask.every(Boolean)) return new FormulaError('#VALUE!', 'Weekend mask has no working days');
  if (Math.abs(days) >= MAX_DATE_SERIAL) return new FormulaError('#NUM!', 'Too many working days');
  if (days === 0) return start;
  const holidays = holidayDays(args, holidaysIndex);
  const step = days > 0 ? 1 : -1;
  const target = Math.abs(days);
  const count = (distance: number): number => {
    const from = step > 0 ? start + 1 : start - distance;
    const to = step > 0 ? start + distance : start - 1;
    let result = workingDays(from, to, mask);
    args.context.consumeWork?.(holidays.size);
    for (const holiday of holidays) if (holiday >= from && holiday <= to && !mask[weekday(holiday)]) result--;
    return result;
  };
  // Monotone search over the Excel date domain: at most 22 iterations.
  let low = 1;
  let high = step > 0 ? MAX_DATE_SERIAL - 1 - start : start;
  if (count(high) < target) return new FormulaError('#NUM!', 'Workday outside Excel date range');
  for (let i = 0; i < 22 && low < high; i++) {
    const mid = Math.floor((low + high) / 2);
    if (count(mid) >= target) high = mid;
    else low = mid + 1;
  }
  return start + step * low;
}
