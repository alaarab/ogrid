// What Excel makes of text that somebody types into a cell or that a CSV file
// has: `15%` is a number and brings its number format along, `'007` is text.

import { serialToDate, textToDate, textToNumber } from '@alaarab/ogrid-core/number-format';
import { ERROR_CODES } from './types';

/** Keep the leading mark when removing it would turn text into a formula or error. */
export function needsTextMark(text: string): boolean {
  const unquoted = text.replace(/^'+/, '');
  return unquoted.startsWith('=') || ERROR_CODES.has(unquoted);
}

/** How to read 3/4/2024: as the 4th of March or the 3rd of April. */
export type DateOrder = 'mdy' | 'dmy';

export interface TypedValue {
  value: string | number | boolean | Date;
  /** How to show it in a cell without a number format of its own. */
  numFmt?: string;
}

const NUMBER = /^([+-]?)([$€£¥]?)\s?([+-]?)((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(e[+-]?\d{1,3})?\s?([$€£¥]?)(%?)$/i;
const FRACTION = /^([+-]?)(\d+)\s+(\d{1,3})\/(\d{1,3})$/;
const TIME = /^(\d{1,4}):\d{2}(:\d{2}(?:\.\d+)?)?(\s?[ap]m)?$/i;
const YEAR_FIRST = /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?=$|[T\s])/;
/** Day and month in either order: 15/3/2024, 3-15-24, 15.3.2024. */
const YEAR_LAST = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})(?=$|\s)/;

function typedNumber(text: string): TypedValue | undefined {
  const inBrackets = /^\(([^()+-]*)\)$/.exec(text)?.[1];
  const match = NUMBER.exec(inBrackets ?? text);
  if (!match) return undefined;
  const [, sign = '', before = '', innerSign = '', digits = '', exponent = '', after = '', percent = ''] = match;
  const currency = before || after;
  if ((sign && innerSign) || (before && after) || (percent && currency)) return undefined;
  const size = Number(digits.replace(/,/g, '') + exponent);
  if (!Number.isFinite(size)) return undefined;
  const isNegative = sign === '-' || innerSign === '-' || inBrackets !== undefined;
  // 12.34567% is 0.1234567, not the 0.12345670000000001 that a division gives.
  const value = (percent ? Number((size / 100).toPrecision(15)) : size) * (isNegative && size ? -1 : 1);
  const places = /\.\d/.test(digits) ? '.00' : '';
  if (percent) return { value, numFmt: `0${places}%` };
  if (currency) return { value, numFmt: before ? `"${currency}"#,##0${places}` : `#,##0${places} "${currency}"` };
  if (exponent) return { value, numFmt: '0.00E+00' };
  return digits.includes(',') ? { value, numFmt: `#,##0${places}` } : { value };
}

function typedFraction(text: string): TypedValue | undefined {
  const [, sign, whole, top, bottom = ''] = FRACTION.exec(text) ?? [];
  if (!Number(bottom)) return undefined;
  const places = '?'.repeat(bottom.length);
  return { value: (Number(whole) + Number(top) / Number(bottom)) * (sign === '-' ? -1 : 1), numFmt: `# ${places}/${places}` };
}

function typedTime(text: string): TypedValue | undefined {
  const [, hours, seconds, half] = TIME.exec(text) ?? [];
  const days = hours === undefined ? undefined : textToNumber(text);
  // A time of day goes on day 0, which is where times in a file are too.
  return days === undefined ? undefined : { value: serialToDate(days), numFmt: days >= 1 ? '[h]:mm:ss' : `h:mm${seconds ? ':ss' : ''}${half ? ' AM/PM' : ''}` };
}

function typedDate(text: string, order: DateOrder | undefined): TypedValue | undefined {
  const isIso = YEAR_FIRST.test(text);
  const isLocal = YEAR_LAST.test(text);
  if (isLocal && !order) return undefined;
  const readable = isIso ? text.replace(/^(\d+)[/.](\d+)[/.]/, '$1-$2-').replace(/(\d\d)(?:\.0*)?Z$/, '$1')
    : text.replace(YEAR_LAST, order === 'dmy' ? '$3/$1/$4' : '$1/$3/$4');
  const serial = textToDate(readable);
  if (serial === undefined || serial < 1) return undefined;
  const hasTime = text.includes(':');
  // 14 and 22 of Excel's own formats, which follow the language it runs in.
  const numFmt = isIso ? `yyyy-mm-dd${hasTime ? ' hh:mm' : ''}${/:\d\d:\d/.test(text) ? ':ss' : ''}`
    : hasTime ? 'm/d/yy h:mm' : isLocal ? 'mm-dd-yy' : /\d\D+\d/.test(text) ? 'd-mmm-yy' : 'mmm-yy';
  return { value: serialToDate(serial), numFmt };
}

/**
 * The value that typed text stands for: a number with its currency, percent
 * or grouping, a fraction, a time, a date, TRUE or FALSE, or the text itself.
 * Without an `order`, dates such as 3/4/2024 stay text.
 */
export function readTypedText(text: string, order?: DateOrder): TypedValue {
  const trimmed = text.trim();
  // An apostrophe keeps anything after it as text.
  if (trimmed.startsWith("'")) return { value: needsTextMark(trimmed) ? trimmed : trimmed.slice(1) };
  // Nothing longer is a number or a date.
  if (!trimmed || trimmed.length > 60) return { value: text };
  if (/^(?:true|false)$/i.test(trimmed)) return { value: trimmed.length === 4 };
  return typedNumber(trimmed) ?? typedFraction(trimmed) ?? typedTime(trimmed) ?? typedDate(trimmed, order) ?? { value: text };
}
