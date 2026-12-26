import { textToDate } from '../formula/textNumbers';
import { detectFormatOrder } from './dateFormatter';
import type { IColumnDef, IValueParserParams } from '../types/columnTypes';

/**
 * Result of parsing a cell value. When `valid` is false the change should be skipped.
 */
export interface ParseValueResult {
  valid: boolean;
  value: unknown;
}

/**
 * Run the column's valueParser (if any), or auto-validate select columns.
 * Returns `{ valid: true, value }` with the parsed value, or `{ valid: false }` to reject.
 */
export function parseValue<T>(
  newValue: unknown,
  oldValue: unknown,
  item: T,
  col: IColumnDef<T>,
  /** The value itself when `newValue` stands for one from a cell of the grid. */
  sourceValue?: unknown,
): ParseValueResult {
  // 1. Custom valueParser takes priority
  if (col.valueParser) {
    const params: IValueParserParams<T> = {
      newValue,
      oldValue,
      data: item,
      column: col,
      ...(sourceValue === undefined ? {} : { sourceValue }),
    };
    const parsed = col.valueParser(params);
    if (parsed === undefined) {
      return { valid: false, value: undefined };
    }
    return { valid: true, value: parsed };
  }

  // 2. Auto-validate select columns against allowed values
  if (
    col.cellEditor === 'select' &&
    col.cellEditorParams?.values != null &&
    Array.isArray(col.cellEditorParams.values)
  ) {
    const allowedValues = col.cellEditorParams.values as unknown[];
    const strValue = typeof newValue === 'string' ? newValue : String(newValue ?? '');

    // Allow clearing (empty string)
    if (strValue === '') {
      return { valid: true, value: '' };
    }

    // Case-insensitive match; return canonical value from the options list
    const match = allowedValues.find(
      (v) => String(v).toLowerCase() === strValue.toLowerCase()
    );
    if (match !== undefined) {
      return { valid: true, value: match };
    }
    return { valid: false, value: undefined };
  }

  // 3. Auto-validate built-in column types
  const colType = col.type;
  if (colType === 'date') {
    const parsed = dateParser({ newValue, oldValue, data: item, column: col });
    return parsed === undefined ? { valid: false, value: undefined } : { valid: true, value: parsed };
  }
  if (colType === 'boolean') {
    const parsed = booleanParser({ newValue, oldValue, data: item, column: col });
    return parsed === undefined ? { valid: false, value: undefined } : { valid: true, value: parsed };
  }
  if (colType === 'numeric') {
    const parsed = numberParser({ newValue, oldValue, data: item, column: col });
    return parsed === undefined ? { valid: false, value: undefined } : { valid: true, value: parsed };
  }

  // 4. No parser, not a select column, no built-in type  -  pass through unchanged
  return { valid: true, value: newValue };
}

// --- Built-in parser helpers ---
// Consumers assign these to columns: { valueParser: numberParser }
// Return `undefined` to reject; `null` to clear the cell.

/** A number as people type it: `-1,234.5`, `$5`, `5 €`, `(5.00)` for -5, and `15%` where that is wanted. */
function typedNumber(input: string, takesPercent: boolean): number | undefined {
  const inBrackets = /^\((.*)\)$/.exec(input)?.[1];
  const [, sign = '', before, innerSign = '', digits = '', after, percent] = /^([+-]?)\s*([$€£¥]?)\s*([+-]?)(.*?)\s*([$€£¥]?)(%?)$/.exec(inBrackets ?? input) ?? [];
  if ((sign && innerSign) || (before && after) || (percent && !takesPercent) || (inBrackets !== undefined && (sign || innerSign))) return undefined;
  const plain = digits.replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, '$1');
  if (!/^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(plain)) return undefined;
  const number = Number(plain.replace(/,/g, '')) / (percent ? 100 : 1);
  if (!Number.isFinite(number)) return undefined;
  return sign === '-' || innerSign === '-' || inBrackets !== undefined ? -number : number;
}

/** No number takes more characters than this. */
const MAX_NUMBER_TEXT = 400;

function parseNumber(value: unknown, takesPercent: boolean): unknown {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  const text = String(value).trim();
  if (!text) return null;
  return text.length > MAX_NUMBER_TEXT ? undefined : typedNumber(text, takesPercent);
}

/**
 * Parses numbers as people type them: grouped thousands, an exponent, a
 * currency sign, `(5.00)` for -5 and `15%` for 0.15. Returns `undefined`
 * (reject) for malformed or non-finite input.
 */
export function numberParser<T>(params: IValueParserParams<T>): unknown {
  return parseNumber(params.newValue, true);
}

/**
 * Parses a currency string, with or without its sign ($, €, £, ¥).
 * Returns `undefined` (reject) if it isn't a number.
 */
export function currencyParser<T>(params: IValueParserParams<T>): unknown {
  return parseNumber(params.newValue, false);
}

/** ISO 8601 with a time zone, and the text of `toUTCString()`: a moment rather than a calendar day. */
const INSTANT = /^[+-]?\d{4,6}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$|^[A-Z][a-z]{2}, \d{1,2} [A-Z][a-z]{2} \d{4} [\d:]+ (?:GMT|UTC)$/;
/** `Thu Mar 12 2020`, as `toDateString()` has it. */
const DATE_STRING = /^[A-Z][a-z]{2} ([A-Z][a-z]{2} \d{1,2} \d{4})(?: .*)?$/;

/** `4/3/2024`, `04.03.2024` or `2024.03.04`, and maybe a time. */
const DATE_NUMBERS = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})(?=$|[ T])/;

function typedDate(typed: string, dateFormat?: string): Date | undefined {
  // The numbers of a date are in the order in which the column shows them.
  const input = dateFormat && !/^\d{4}-/.test(typed) ? typed.replace(DATE_NUMBERS, (_, a, b, c) =>
    a.length > 2 ? `${b}/${c}/${a}` : detectFormatOrder(dateFormat) === 'DMY' ? `${b}/${a}/${c}` : `${a}/${b}/${c}`) : typed;
  const day = /^(?:\d{4}|[+-]\d{6})-\d{2}-\d{2}(?=T|$)/.exec(input)?.[0];
  if (day) {
    // Check the local calendar day before an offset can move it across midnight.
    const calendar = new Date(day);
    if (calendar.getUTCDate() !== Number(day.slice(-2))) return undefined;
    if (input === day) return calendar;
  }
  if (INSTANT.test(input)) {
    const date = new Date(input);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }
  const serial = textToDate(DATE_STRING.exec(input)?.[1] ?? input);
  // The serials of Excel have a 29th of February in 1900.
  return serial === undefined || serial < 0 ? undefined : new Date(Math.round((serial - (serial > 60 ? 25_569 : 25_568)) * 86_400_000));
}

/**
 * Parses a date: `2024-03-15`, `3/15/2024`, `15-Mar-2024`, `Mar 15, 2024`,
 * each with or without a time, or an ISO timestamp. In a column with a
 * `dateFormat` that has the day first, `15/3/2024`. A cell keeps the kind of
 * value it has: a `Date` stays a `Date`, a timestamp a number, and text is
 * `YYYY-MM-DD` (a full ISO timestamp where the cell had one). A blank cell
 * gets `YYYY-MM-DD`. Returns `undefined` (reject) for anything else.
 */
export function dateParser<T>(params: IValueParserParams<T>): unknown {
  const { newValue, oldValue } = params;
  if (newValue === '' || newValue == null) return null;
  const date = newValue instanceof Date ? newValue : typeof newValue === 'number' ? new Date(newValue) : typedDate(String(newValue).trim(), params.column?.dateFormat);
  if (!date || Number.isNaN(date.getTime())) return undefined;
  if (oldValue instanceof Date || (newValue instanceof Date && oldValue == null)) return date;
  if (typeof oldValue === 'number') return date.getTime();
  const text = date.toISOString();
  if (typeof oldValue === 'string' && /^(?:\d{4}|[+-]\d{6})-\d{2}-\d{2}T/.test(oldValue)) return text;
  return text.slice(0, text.indexOf('T'));
}

/**
 * Validates an email address with a basic regex.
 * Returns the trimmed string or `undefined` if invalid.
 */
export function emailParser<T>(params: IValueParserParams<T>): unknown {
  const { newValue } = params;
  if (newValue === '' || newValue == null) return null;
  const str = String(newValue).trim();
  // No address is longer than this, and the pattern takes long over text that isn't one.
  return str.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str) ? str : undefined;
}

/**
 * Parses boolean-like values: true/false/yes/no/1/0.
 * Returns `undefined` if not recognized.
 */
export function booleanParser<T>(params: IValueParserParams<T>): unknown {
  const { newValue } = params;
  if (newValue === '' || newValue == null) return null;
  const str = String(newValue).trim().toLowerCase();
  if (['true', 'yes', '1'].includes(str)) return true;
  if (['false', 'no', '0'].includes(str)) return false;
  return undefined;
}
