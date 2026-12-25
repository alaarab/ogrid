import { define, orThrow, type Args } from '../../arguments';
import { mapArrays } from '../../arrays';
import { serialValue, toNumber, toText } from '../../evaluator';
import { MAX_TEXT_LENGTH } from '../../limits';
import { FormulaError, type IFormulaFunction } from '../../types';
import { decimalText, formatWithNumFmt, isDateFormat } from '../../../numberFormat';
import { dayShift } from '../../dateSystem';
import { MAX_DATE_SERIAL } from '../date/shared';
import { roundTo } from '../math/rounding';

/** Characters 128 to 159 of Windows, which CHAR and CODE count by. */
const WINDOWS = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

/** With commas and a fixed number of decimals, for FIXED and DOLLAR. The sign is left out. */
function fixed(args: Args, hasCommas: boolean): string {
  const digits = args.whole(1, 2);
  if (digits > 100) throw new FormulaError('#VALUE!', 'Too many decimals');
  const text = decimalText(Math.abs(roundTo(args.number(0), digits)), Math.max(digits, 0));
  // Not after the point. A lookbehind would say so too, but older versions of Safari can't read one.
  return hasCommas ? text.replace(/^\d+/, (whole) => whole.replace(/\B(?=(\d{3})+$)/g, ',')) : text;
}

/** TEXTJOIN(delimiter, ignore_empty, text1, ...) */
function textJoin(args: Args): string {
  // Several delimiters take turns.
  const delimiters = args.matrix(0).flat().map((value) => toText(orThrow(value))), ignoresEmpty = args.flag(1);
  const delimiterAt = (i: number) => delimiters[i % delimiters.length] ?? '';
  const hasDelimiter = delimiters.some((delimiter) => delimiter);
  const parts: string[] = [];
  let length = 0;
  const add = (value: unknown) => {
    if (value instanceof FormulaError) throw value;
    const text = toText(value);
    if (ignoresEmpty && text === '') return;
    length += text.length + (parts.length ? delimiterAt(parts.length - 1).length : 0);
    if (length > MAX_TEXT_LENGTH) throw new FormulaError('#VALUE!', 'TEXTJOIN result too long');
    parts.push(text);
  };
  for (let i = 2; i < args.count; i++) {
    const { values, rows, cols } = args.table(i);
    for (const row of values) for (const value of row) add(value);
    // Cells past the data are empty, and there can be a million of them.
    if (!ignoresEmpty && hasDelimiter) for (let missing = rows * cols - values.length * (values[0]?.length ?? 0); missing > 0; missing--) add('');
  }
  return parts.map((text, i) => i ? delimiterAt(i - 1) + text : text).join('');
}

/** Of a range, T and N only look at the first cell. */
const ofFirst = (convert: (value: unknown) => unknown) => (args: Args): unknown => {
  const area = args.area(0);
  const raw = area ? args.context.getCellValue(area.start) : args.raw(0);
  return mapArrays([raw], args.context, ([value]) => value instanceof FormulaError ? value : convert(serialValue(value)));
};

/** NUMBERVALUE(text, [decimal="."], [group=","]) */
function numberValue(args: Args): number {
  const raw = args.value(0);
  if (typeof raw === 'number') return raw;
  const invalid = new FormulaError('#VALUE!', 'NUMBERVALUE cannot read this');
  const decimal = args.given(1) ? args.text(1).charAt(0) : '.';
  const group = args.given(2) ? args.text(2).charAt(0) : decimal === ',' ? '.' : ',';
  if (!decimal || !group || decimal === group) throw invalid;
  // Each percent sign divides by 100, and spaces don't count.
  const [, body = '', percents = ''] = /^(.*?)(%*)$/s.exec(toText(raw).replace(/\s/g, '')) ?? [];
  const [whole = '', ...decimals] = body.split(decimal);
  if (decimals.length > 1 || decimals[0]?.includes(group)) throw invalid;
  const digits = whole.split(group).join('') + (decimals.length ? `.${decimals[0]}` : '');
  const number = digits === '' ? 0 : /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(digits) ? Number(digits) : Number.NaN;
  if (Number.isNaN(number)) throw invalid;
  return number / 100 ** percents.length;
}

/**
 * Character/number conversion and number-to-text formatting: CHAR, CODE,
 * UNICHAR, UNICODE, TEXT, VALUE, TEXTJOIN, DOLLAR, FIXED, T, N, FORMULATEXT,
 * NUMBERVALUE, PHONETIC.
 */
export function registerTextFormatFunctions(registry: Map<string, IFormulaFunction>): void {
  registry.set('CHAR', define(1, 1, (args) => {
    const code = args.whole(0);
    if (code < 1 || code > 255) return new FormulaError('#VALUE!', 'CHAR takes 1 to 255; UNICHAR has the others');
    return code > 127 && code < 160 ? WINDOWS.charAt(code - 128) : String.fromCharCode(code);
  }));
  registry.set('CODE', define(1, 1, (args) => {
    const char = args.text(0).charAt(0);
    if (!char) return new FormulaError('#VALUE!', 'CODE requires non-empty text');
    const windows = WINDOWS.indexOf(char);
    return windows >= 0 ? windows + 128 : char.charCodeAt(0) < 256 ? char.charCodeAt(0) : 63;
  }));
  registry.set('UNICHAR', define(1, 1, (args) => {
    const code = args.whole(0);
    const isCharacter = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
    return isCharacter ? String.fromCodePoint(code) : new FormulaError('#VALUE!', 'No such character');
  }));
  registry.set('UNICODE', define(1, 1, (args) => args.text(0).codePointAt(0) ?? new FormulaError('#VALUE!', 'UNICODE requires non-empty text')));

  registry.set('TEXT', define(2, 2, (args) => {
    const raw = args.value(0), format = args.text(1);
    if (format.length > 255) return new FormulaError('#VALUE!', 'TEXT format too long');
    const number = typeof raw === 'boolean' ? raw : toNumber(raw);
    const value = number instanceof FormulaError ? toText(raw) : number;
    if (typeof value === 'number' && (value < 0 && !/\[[hms]+\]/i.test(format) || value >= MAX_DATE_SERIAL) && isDateFormat(format)) return new FormulaError('#VALUE!', 'Not a date');
    return format === '' ? '' : formatWithNumFmt(value, format, dayShift() > 0)?.text ?? toText(raw);
  }));

  registry.set('VALUE', define(1, 1, (args) => {
    const value = args.value(0);
    // Logical values are not numbers here, and neither is empty text. A blank cell is 0.
    return typeof value === 'boolean' || value === '' ? new FormulaError('#VALUE!', 'VALUE cannot convert text to number') : toNumber(value);
  }));
  registry.set('NUMBERVALUE', define(1, 3, numberValue));
  registry.set('TEXTJOIN', define(3, -1, textJoin));

  registry.set('DOLLAR', define(1, 2, (args) => args.number(0) < 0 ? `($${fixed(args, true)})` : `$${fixed(args, true)}`));
  registry.set('FIXED', define(1, 3, (args) => (args.number(0) < 0 ? '-' : '') + fixed(args, !args.flag(2))));

  registry.set('T', define(1, 1, ofFirst((value) => typeof value === 'string' ? value : '')));
  registry.set('N', define(1, 1, ofFirst((value) => typeof value === 'number' || typeof value === 'boolean' ? toNumber(value) : 0)));

  registry.set('FORMULATEXT', define(1, 1, (args) => {
    const area = args.area(0);
    return (area && args.context.getCellFormula?.(area.start)) ?? new FormulaError('#N/A', 'Cell does not contain a formula');
  }));

  // Excel keeps how Japanese text is read next to it. A grid has only the text.
  registry.set('PHONETIC', define(1, 1, (args) => args.text(0)));
}
