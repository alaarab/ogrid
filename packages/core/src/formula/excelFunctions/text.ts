import type { Args } from '../arguments';
import { serialValue, toText } from '../evaluator';
import { MAX_TEXT_LENGTH } from '../limits';
import { FormulaError } from '../types';
import { compile, type IMatch, type IPattern } from './regex';
import { check, fn, named, sameAs, type Functions } from './shared';

/** Half-width katakana and their marks, by the full-width ones. */
const HALF_WIDTH = new Map(Array.from({ length: 0xffa0 - 0xff61 }, (_, i) => String.fromCharCode(0xff61 + i)).map((half) => [half.normalize('NFKC'), half]));

const toHalfWidth = (text: string) => text
  .replace(/[\uff01-\uff5e]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
  .replace(/\u3000/g, ' ')
  .replace(/[\u3001-\u30fc]/g, (char) => {
    const parts = [...char.normalize('NFD')].map((part) => HALF_WIDTH.get(part));
    return parts.includes(undefined) ? char : parts.join('');
  });

const toFullWidth = (text: string) => text
  .replace(/[\uff61-\uff9f]+/g, (run) => run.normalize('NFKC'))
  .replace(/[!-~]/g, (char) => String.fromCharCode(char.charCodeAt(0) + 0xfee0))
  .replace(/ /g, '\u3000');

const THAI_DIGITS = ' หนึ่ง สอง สาม สี่ ห้า หก เจ็ด แปด เก้า'.split(' ');
const THAI_PLACES = ' สิบ ร้อย พัน หมื่น แสน'.split(' ');

function thaiNumber(digits: string): string {
  const millions = digits.length > 6 ? `${thaiNumber(digits.slice(0, -6))}ล้าน` : '';
  const rest = digits.slice(-6).replace(/^0+/, '');
  return millions + [...rest].map((digit, i) => {
    const place = rest.length - 1 - i;
    if (digit === '0') return '';
    // Ten is "sip", twenty "yi sip", and a one after them "et".
    if (place === 1 && digit < '3') return (digit === '2' ? 'ยี่' : '') + THAI_PLACES[1];
    if (place === 0 && digit === '1' && (rest.length > 1 || millions)) return 'เอ็ด';
    return `${THAI_DIGITS[Number(digit)]}${THAI_PLACES[place]}`;
  }).join('');
}

function bahtText(value: number): string {
  const satang = Math.round(Number((Math.abs(value) * 100).toPrecision(15)));
  check(satang < 1e17);
  const [, baht = '', part = ''] = /^(.*)(..)$/.exec(String(satang).padStart(3, '0')) ?? [];
  const whole = Number(baht) ? `${thaiNumber(baht)}บาท` : '';
  return (value < 0 && satang ? 'ลบ' : '') + (Number(part) ? `${whole}${thaiNumber(part)}สตางค์` : `${whole || 'ศูนย์บาท'}ถ้วน`);
}

/** A value as text. When `isStrict`, as it is written in a formula. */
function valueText(raw: unknown, isStrict: boolean): string {
  const value = serialValue(raw);
  return isStrict && typeof value === 'string' ? `"${value.replace(/"/g, '""')}"` : toText(value);
}

/** 0 is easy to read, and 1 can be read back by a formula. */
function isStrict(args: Args): boolean {
  const format = args.whole(1);
  check(format === 0 || format === 1, '#VALUE!');
  return format === 1;
}

function arrayText(args: Args): string {
  const strict = isStrict(args), rows = args.matrix(0).map((row) => row.map((value) => valueText(value, strict)));
  const text = strict ? `{${rows.map((row) => row.join(',')).join(';')}}` : rows.flat().join(', ');
  check(text.length <= MAX_TEXT_LENGTH, '#VALUE!');
  return text;
}

/** The pattern in argument 1. Argument `caseIndex` is 1 for ignoring case. */
function patternOf(args: Args, caseIndex: number): IPattern {
  const mode = args.whole(caseIndex);
  check(mode === 0 || mode === 1, '#VALUE!');
  // A step takes about as long as reading eight cells.
  return compile(args.text(1), mode === 1, (steps) => args.context.consumeWork?.(8 * steps));
}

/** A pattern that repeats groups too often within each other gets #VALUE!. */
function limited<T>(run: () => T): T {
  try { return run(); } catch (error) {
    if (error instanceof RangeError) throw new FormulaError('#VALUE!', 'The regular expression is too complex');
    throw error;
  }
}

function regexExtract(args: Args): unknown {
  const text = args.text(0), mode = args.whole(2), pattern = patternOf(args, 3);
  check(mode >= 0 && mode <= 2, '#VALUE!');
  const found: IMatch[] = [];
  for (const match of pattern.matches(text)) {
    found.push(match);
    if (mode !== 1) break;
  }
  const [first] = found;
  check(first !== undefined && (mode !== 2 || first.groups.length > 1), '#N/A');
  if (mode === 1) return [found.map(({ groups }) => groups[0])];
  return mode === 2 ? [first.groups.slice(1).map((group) => group ?? '')] : first.groups[0];
}

/** $1, ${1}, $name and ${name} stand for a group, and $$ for a dollar sign. */
function expand(replacement: string, { groups }: IMatch, names: IPattern['names']): string {
  return replacement.replace(/\$(?:(\$)|(\d{1,2})|(\w+)|\{(\w+)\}|)/g, (_all, dollar?: string, number?: string, name?: string, braced?: string) => {
    if (dollar) return dollar;
    const key = number ?? name ?? braced ?? '', place = /^\d+$/.test(key) ? Number(key) : names.get(key) ?? -1;
    check(place >= 0 && place < groups.length, '#VALUE!');
    return groups[place] ?? '';
  });
}

function regexReplace(args: Args): string {
  const text = args.text(0), replacement = args.text(2), occurrence = args.whole(3), pattern = patternOf(args, 4);
  let found: IMatch[] = [...pattern.matches(text)];
  // Below 0 it counts from the last one.
  if (occurrence) found = found.slice(occurrence - (occurrence > 0 ? 1 : 0)).slice(0, occurrence < -found.length ? 0 : 1);
  let result = '', end = 0;
  for (const match of found) {
    result += text.slice(end, match.start) + expand(replacement, match, pattern.names);
    end = match.end;
    check(result.length <= MAX_TEXT_LENGTH, '#VALUE!');
  }
  return result + text.slice(end);
}

const CASE = '[case_sensitivity]';
/** Only with Japanese, Chinese or Korean as its language does Excel count two bytes for some characters. */
const inBytes = (name: string, signature: string, description: string) => ({ [`${name}B`]: sameAs(name, signature, description, true) });

export const text: Functions = {
  ...inBytes('LEFT', 'text, [num_bytes]', 'First bytes of a text, where a character is one byte.'),
  ...inBytes('RIGHT', 'text, [num_bytes]', 'Last bytes of a text, where a character is one byte.'),
  ...inBytes('MID', 'text, start_num, num_bytes', 'Bytes from the middle of a text, where a character is one byte.'),
  ...inBytes('LEN', 'text', 'Number of bytes in a text, where a character is one byte.'),
  ...inBytes('FIND', 'find_text, within_text, [start_num]', 'Byte where a text starts within another, with the same case.'),
  ...inBytes('SEARCH', 'find_text, within_text, [start_num]', 'Byte where a text starts within another. Takes wildcards.'),
  ...inBytes('REPLACE', 'old_text, start_num, num_bytes, new_text', 'Replaces bytes of a text, where a character is one byte.'),
  ASC: fn('text', 'Text with half-width letters and katakana for full-width ones.', (args) => toHalfWidth(args.text(0)), true),
  ...named('DBCS JIS', fn('text', 'Text with full-width letters and katakana for half-width ones.', (args) => toFullWidth(args.text(0)), true)),
  BAHTTEXT: fn('number', 'Amount in baht, written out in Thai.', (args) => bahtText(args.number(0)), true),
  ENCODEURL: fn('text', 'Text for use in a web address, with %20 for a space.', (args) => {
    try {
      return encodeURIComponent(args.text(0)).replace(/[!'()*~]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    } catch (error) {
      if (error instanceof FormulaError) throw error;
      throw new FormulaError('#VALUE!', 'The text has half a character');
    }
  }, true),
  VALUETOTEXT: fn('value, [format]', 'Value as text. With format 1 as it is written in a formula.', (args) => {
    const value = args.raw(0);
    return valueText(value, isStrict(args));
  }, true),
  ARRAYTOTEXT: fn('array, [format]', 'Values of an array as one text. With format 1 as it is written in a formula.', arrayText, [1]),
  REGEXTEST: fn(`text, pattern, ${CASE}`, 'Whether a part of the text matches a regular expression.', (args) => {
    const text = args.text(0), pattern = patternOf(args, 2);
    return limited(() => !pattern.matches(text).next().done);
  }, true),
  REGEXEXTRACT: fn(`text, pattern, [return_mode], ${CASE}`, 'Text that matches a regular expression: the first, all, or the groups of the first.', (args) => limited(() => regexExtract(args)), true),
  REGEXREPLACE: fn(`text, pattern, replacement, [occurrence], ${CASE}`, 'Replaces what matches a regular expression. $1 stands for the first group.', (args) => limited(() => regexReplace(args)), true),
};
