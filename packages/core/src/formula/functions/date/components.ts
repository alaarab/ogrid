import { define, orThrow, type Args } from '../../arguments';
import { dayShift } from '../../dateSystem';
import { textToTime } from '../../textNumbers';
import { FormulaError, type IFormulaFunction } from '../../types';
import { dateToSerial, looseDateArg, looseDayArg, serialDay, serialToDate, toDate, utcDate, weekday } from './shared';

/** Midnight of a day in UTC fields, as date columns show it. */
const today = ({ context }: Args) => {
  const now = context.now();
  return utcDate(now.getFullYear(), now.getMonth(), now.getDate());
};

/**
 * Date/time component access, construction, and parsing: TODAY, NOW, YEAR,
 * MONTH, DAY, DATE, HOUR, MINUTE, SECOND, WEEKDAY, TIME, DATEVALUE, TIMEVALUE.
 */
export function registerDateComponentFunctions(registry: Map<string, IFormulaFunction>): void {
  registry.set('TODAY', define(0, 0, today));
  registry.set('NOW', define(0, 0, (args) => {
    const now = args.context.now();
    const date = today(args);
    // Local wall-clock time in UTC fields, matching TODAY and the date columns.
    date.setUTCHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
    return date;
  }));

  // Excel counts from "January 0, 1900", which is also what a blank cell is.
  const dayOf = (args: Args) => looseDayArg(args, 0) + dayShift();
  registry.set('YEAR', define(1, 1, (args) => dayOf(args) === 0 ? 1900 : looseDateArg(args, 0).getUTCFullYear()));
  registry.set('MONTH', define(1, 1, (args) => dayOf(args) === 0 ? 1 : looseDateArg(args, 0).getUTCMonth() + 1));
  registry.set('DAY', define(1, 1, (args) => {
    const serial = dayOf(args);
    return serial === 0 ? 0 : serial === 60 ? 29 : looseDateArg(args, 0).getUTCDate();
  }));
  /** To the second: of 23:59:59.6 all three are 0. */
  const timeOf = (args: Args) => new Date(Math.round(looseDateArg(args, 0).getTime() / 1000) * 1000);
  registry.set('HOUR', define(1, 1, (args) => timeOf(args).getUTCHours()));
  registry.set('MINUTE', define(1, 1, (args) => timeOf(args).getUTCMinutes()));
  registry.set('SECOND', define(1, 1, (args) => timeOf(args).getUTCSeconds()));

  registry.set('DATE', define(3, 3, (args) => {
    const y = args.whole(0);
    const year = y < 1900 ? y + 1900 : y;
    if (y < 0 || year > 9999) return new FormulaError('#NUM!', 'Invalid year');
    // Include Excel's fictitious leap day when normalising day overflow.
    const first = orThrow(dateToSerial(utcDate(year, args.whole(1) - 1, 1)));
    return toDate(first + args.whole(2) - 1);
  }));

  registry.set('WEEKDAY', define(1, 2, (args) => {
    const day = (weekday(looseDayArg(args, 0)) + 1) % 7; // 0=Sun, 6=Sat
    const returnType = args.whole(1, 1);
    if (returnType === 1) return day + 1; // 1=Sun, 7=Sat
    if (returnType === 2) return day || 7; // 1=Mon, 7=Sun
    if (returnType === 3) return (day || 7) - 1; // 0=Mon, 6=Sun
    if (returnType >= 11 && returnType <= 17) return (day - (returnType - 10) + 7) % 7 + 1;
    return new FormulaError('#NUM!', 'Invalid WEEKDAY return_type');
  }));

  registry.set('DATEVALUE', define(1, 1, (args) => {
    const value = args.value(0);
    return typeof value === 'string' ? serialToDate(serialDay(value)) : new FormulaError('#VALUE!', 'DATEVALUE reads text');
  }));

  registry.set('TIMEVALUE', define(1, 1, (args) => {
    const value = args.value(0);
    const time = typeof value === 'string' ? textToTime(value) : undefined;
    return time ?? new FormulaError('#VALUE!', 'TIMEVALUE cannot read this');
  }));

  registry.set('TIME', define(3, 3, (args) => {
    const seconds = args.whole(0) * 3600 + args.whole(1) * 60 + args.whole(2);
    return seconds < 0 ? new FormulaError('#NUM!', 'Negative time') : (seconds % 86_400) / 86_400;
  }));
}
