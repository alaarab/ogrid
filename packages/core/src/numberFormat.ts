// Excel number-format (numFmt) display formatter. Pure module.
//
// Covers what real workbooks use day to day: General, fixed decimals,
// thousands separators, scaling commas, percent, fractions, currency literals and
// [$€-407] locale currency tags, scientific notation, up to four sections
// (positive;negative;zero;text) with [Red]-style colors and [>=100]
// conditions, text placeholders (@), _x spacing, *x fill, and date/time
// tokens including elapsed [h]:mm:ss and fractional seconds.
// Not covered: locale-specific
// separators (output is always en-US: "," groups, "." decimals), and the
// system long-date/long-time formats ([$-F800], [$-F400]).

export { textToDate, textToNumber } from './formula/textNumbers';

export interface FormattedValue {
  text: string;
  /** CSS color from a [Red]/[Color10] section tag, when present. */
  color?: string;
}

const DAY_MS = 86_400_000;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const FIRST_DAY = Date.UTC(1900, 0, 1);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const NAMED_COLORS: Record<string, string> = {
  black: '#000000', blue: '#0000FF', cyan: '#00FFFF', green: '#00FF00',
  magenta: '#FF00FF', red: '#FF0000', white: '#FFFFFF', yellow: '#FFFF00',
};

/** True for formats that render a date or time. */
export function isDateFormat(numFmt: string | undefined): boolean {
  if (!numFmt) return false;
  return isDateSection(sectionsOf(numFmt)[0]);
}

/** Days between Excel's 1900 date system and the 1904 one of old Mac files. */
const DATE_1904 = 1462;

/** Date → Excel serial day number (UTC calendar), in the 1900 date system unless told otherwise. */
export function dateToSerial(date: Date, date1904 = false): number {
  const serial = (date.getTime() - EXCEL_EPOCH) / DAY_MS;
  // A time without a day. Programs put it on one of the last two days of 1899, which Excel doesn't have.
  if (serial >= 0 && date.getTime() < FIRST_DAY) return serial % 1;
  if (date1904) return serial - DATE_1904;
  // Excel's fictional 1900-02-29 sits at serial 60; earlier dates shift by one.
  return serial < 61 ? serial - 1 : serial;
}

export function serialToDate(serial: number, date1904 = false): Date {
  if (date1904) return new Date(EXCEL_EPOCH + Math.round((serial + DATE_1904) * DAY_MS));
  return new Date(EXCEL_EPOCH + Math.round((serial < 60 ? serial + 1 : serial) * DAY_MS));
}

/**
 * Format a cell value with an Excel numFmt. Returns null when the format
 * does not apply (e.g. text in a numeric-only format), so callers can fall
 * back to their default display. `date1904` is for the numbers of files that
 * count days from 1904.
 */
export function formatWithNumFmt(value: unknown, numFmt: string | undefined, date1904 = false): FormattedValue | null {
  const fmt = numFmt && numFmt !== 'General' ? numFmt : 'General';
  if (value === null || value === undefined || value === '') return null;
  const sections = sectionsOf(fmt);
  if (typeof value === 'string' || typeof value === 'boolean') {
    const text = typeof value === 'string' ? value : value ? 'TRUE' : 'FALSE';
    const section = sections.length >= 4 ? sections[3] : sections.find(isTextSection);
    if (!section) return typeof value === 'string' ? null : { text };
    return withColor(section, section.tokens.map((t) => t.kind === 'text' ? text : literalOf(t)).join(''));
  }
  let num: number;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    num = dateToSerial(value, date1904);
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    num = value;
  } else {
    return null;
  }
  if (fmt === 'General') {
    return value instanceof Date ? { text: formatDateTokens(num, readSection('yyyy-mm-dd').tokens, date1904) } : { text: formatGeneral(num) };
  }
  const { section, hidesSign } = pickSection(sections, num);
  const { tokens } = section;
  const size = hidesSign ? Math.abs(num) : num;
  let text: string;
  if (isDateSection(section)) {
    const hasSign = num < 0 && tokens.some((t) => t.kind === 'elapsed');
    text = num < 0 && !hasSign ? '#'.repeat(10) : `${hasSign ? '-' : ''}${formatDateTokens(Math.abs(num), tokens, date1904)}`;
  } else if (tokens.some(isPlace)) {
    text = `${size < 0 ? '-' : ''}${formatFraction(size, tokens) ?? formatNumber(Math.abs(size), tokens)}`;
  } else {
    // "-" for zero in accounting formats has no digits.
    text = tokens.map((t) => t.kind === 'general' ? formatGeneral(size) : literalOf(t)).join('');
  }
  return withColor(section, text);
}

/** Excel's General display: up to 11 significant digits, scientific for very large/small. */
export function formatGeneral(num: number): string {
  if (num === 0) return '0';
  const abs = Math.abs(num);
  // Without this many decimals a small number loses digits.
  const small = abs < 1e-4 ? abs.toFixed(12).replace(/0+$/, '') : '';
  if (small && small.length <= 11) return `${num < 0 ? '-' : ''}${small}`;
  if (abs >= 1e11 || small) {
    const [mantissa = '', exp = '0'] = num.toExponential(5).split('e');
    const m = mantissa.replace(/\.?0+$/, '');
    const e = Number(exp);
    return `${m}E${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
  }
  const intDigits = Math.max(1, Math.floor(Math.log10(abs)) + 1);
  const decimals = Math.max(0, 10 - intDigits);
  return String(roundTo(num, decimals));
}

// ---- Sections ---------------------------------------------------------------

interface Section {
  tokens: Token[];
  color?: string;
  condition?: { op: string; value: number };
}

const known = new Map<string, Section[]>();
/** The parts of a format between its semicolons. Grids ask for the same few again and again. */
function sectionsOf(fmt: string): Section[] {
  let sections = known.get(fmt);
  if (!sections) {
    if (known.size > 500) known.clear();
    known.set(fmt, sections = splitSections(fmt).map(readSection));
  }
  return sections;
}

const isDateSection = (section: Section | undefined): boolean => section?.tokens.some((t) => t.kind === 'date' || t.kind === 'elapsed' || t.kind === 'ampm') ?? false;
const isTextSection = (section: Section | undefined): boolean => section?.tokens.some((t) => t.kind === 'text') ?? false;
const withColor = ({ color }: Section, text: string): FormattedValue => color ? { text, color } : { text };

function splitSections(fmt: string): string[] {
  const out = [''];
  let quoted = false;
  let bracket = false;
  for (let i = 0; i < fmt.length; i++) {
    const ch = fmt[i] as string;
    if (!quoted && !bracket && (ch === '\\' || ch === '_' || ch === '*') && i + 1 < fmt.length) {
      out[out.length - 1] += ch + fmt[++i];
      continue;
    }
    if (ch === '"' && !bracket) quoted = !quoted;
    else if (ch === '[' && !quoted) bracket = true;
    else if (ch === ']' && !quoted) bracket = false;
    if (ch === ';' && !quoted && !bracket) out.push('');
    else out[out.length - 1] += ch;
  }
  return out;
}

function testCondition(cond: NonNullable<Section['condition']>, n: number): boolean {
  switch (cond.op) {
    case '<': return n < cond.value;
    case '<=': return n <= cond.value;
    case '>': return n > cond.value;
    case '>=': return n >= cond.value;
    case '=': return n === cond.value;
    default: return n !== cond.value;
  }
}

const GENERAL: Section = { tokens: [{ kind: 'general' }] };

/** The section for a number, and whether it says by itself that the number is negative. */
function pickSection(sections: Section[], num: number): { section: Section; hidesSign: boolean } {
  // A last section with @ is the one for text. Numbers have none then, or those before it.
  const numeric = sections.slice(0, sections.length < 4 && isTextSection(sections[sections.length - 1]) ? -1 : 3);
  const [positive = GENERAL, negative, zero] = numeric;
  if (numeric.some((s) => s.condition)) {
    const section = numeric.find((s) => !s.condition || testCondition(s.condition, num));
    if (!section) return { section: numeric.length > 1 ? numeric[numeric.length - 1] as Section : GENERAL, hidesSign: false };
    // Only where all the others are negative too.
    const { op, value } = section.condition ?? { op: '', value: 0 };
    const isNegative = section.condition ? value <= 0 && op.startsWith('<') && op !== '<>' || value < 0 && op === '=' : /^>=?$/.test(positive.condition?.op ?? '') && positive.condition?.value === 0;
    return { section, hidesSign: isNegative };
  }
  if (num < 0 && negative) return { section: negative, hidesSign: true };
  return { section: num === 0 && zero ? zero : positive, hidesSign: false };
}

// ---- Tokens -----------------------------------------------------------------

type Token =
  | { kind: 'literal'; text: string }
  | { kind: 'digit'; ch: '0' | '#' | '?' }
  | { kind: 'point' }
  | { kind: 'comma' }
  | { kind: 'percent' }
  | { kind: 'exp'; letter: string; sign: '+' | '-' }
  | { kind: 'date'; text: string }
  | { kind: 'elapsed'; unit: 'h' | 'm' | 's'; width: number }
  | { kind: 'ampm'; text: string }
  | { kind: 'fraction'; width: number }
  | { kind: 'text' }
  | { kind: 'general' };

function readSection(section: string): Section {
  const tokens: Token[] = [];
  const found: Section = { tokens };
  let i = 0;
  while (i < section.length) {
    const ch = section[i] as string;
    const rest = section.slice(i);
    if (ch === '"') {
      const end = section.indexOf('"', i + 1);
      const stop = end < 0 ? section.length : end;
      tokens.push({ kind: 'literal', text: section.slice(i + 1, stop) });
      i = stop + 1;
      continue;
    }
    if (ch === '\\' || ch === '!') { tokens.push({ kind: 'literal', text: section[i + 1] ?? '' }); i += 2; continue; }
    if (ch === '_') { tokens.push({ kind: 'literal', text: ' ' }); i += 2; continue; }
    if (ch === '*') { i += 2; continue; }
    if (ch === '[') {
      const end = section.indexOf(']', i);
      const inner = section.slice(i + 1, end < 0 ? undefined : end);
      i = end < 0 ? section.length : end + 1;
      const lower = inner.toLowerCase();
      const condition = /^(<=|>=|<>|<|>|=)\s*(-?\d+(?:\.\d+)?)$/.exec(inner);
      if (/^(h+|m+|s+)$/.test(lower)) tokens.push({ kind: 'elapsed', unit: lower[0] as 'h' | 'm' | 's', width: lower.length });
      else if (condition) found.condition = { op: condition[1] as string, value: Number(condition[2]) };
      // [$€-407] is a €, and [$-409] only a language.
      else if (lower.startsWith('$')) tokens.push({ kind: 'literal', text: inner.slice(1).split('-')[0] ?? '' });
      else {
        const color = NAMED_COLORS[lower] ?? (/^color\d+$/.test(lower) ? INDEXED_FORMAT_COLORS[Number(lower.slice(5)) - 1] : undefined);
        if (color) found.color = color;
      }
      continue;
    }
    if (/^general/i.test(rest)) { tokens.push({ kind: 'general' }); i += 7; continue; }
    if (/^am\/pm/i.test(rest)) { tokens.push({ kind: 'ampm', text: rest.slice(0, 5) }); i += 5; continue; }
    if (/^a\/p/i.test(rest)) { tokens.push({ kind: 'ampm', text: rest.slice(0, 3) }); i += 3; continue; }
    if (/^e[+-]/i.test(rest) && tokens.some((t) => t.kind === 'digit')) {
      tokens.push({ kind: 'exp', letter: ch, sign: rest[1] as '+' | '-' });
      i += 2;
      continue;
    }
    const dateRun = /^([yYmMdDhHsS])\1*/.exec(rest);
    if (dateRun) { tokens.push({ kind: 'date', text: dateRun[0] }); i += dateRun[0].length; continue; }
    if (ch === '0' || ch === '#' || ch === '?') { tokens.push({ kind: 'digit', ch }); i++; continue; }
    if (ch === '.') {
      // ".0" after seconds is fractional seconds.
      const prev = [...tokens].reverse().find((t) => t.kind !== 'literal');
      const frac = /^\.(0+)/.exec(rest);
      if (frac && prev && (prev.kind === 'date' && /^s/i.test(prev.text) || prev.kind === 'elapsed' && prev.unit === 's')) {
        tokens.push({ kind: 'fraction', width: (frac[1] as string).length });
        i += frac[0].length;
        continue;
      }
      tokens.push({ kind: 'point' });
      i++;
      continue;
    }
    if (ch === ',') { tokens.push({ kind: 'comma' }); i++; continue; }
    if (ch === '%') { tokens.push({ kind: 'percent' }); i++; continue; }
    if (ch === '@') { tokens.push({ kind: 'text' }); i++; continue; }
    tokens.push({ kind: 'literal', text: ch });
    i++;
  }
  return found;
}

type Place = Extract<Token, { kind: 'digit' }>;
const isPlace = (t: Token | undefined): t is Place => t?.kind === 'digit';

function literalOf(t: Token): string {
  if (t.kind === 'literal') return t.text;
  return t.kind === 'percent' ? '%' : t.kind === 'point' ? '.' : t.kind === 'comma' ? ',' : '';
}

// ---- Numbers ----------------------------------------------------------------

function roundTo(n: number, decimals: number): number {
  if (decimals > 15) return n;
  const r = Number(`${Math.round(Number(`${Math.abs(n)}e${decimals}`))}e-${decimals}`);
  return Number.isFinite(r) ? Math.sign(n) * r : n;
}

/** Like `toFixed`, but with zeros after the 15 digits that Excel has. */
export function decimalText(value: number, decimals: number): string {
  if (Math.abs(value) * 10 ** decimals < 1e15) return value.toFixed(decimals);
  const [mantissa = '0', power = '0'] = Math.abs(value).toExponential(14).split('e');
  const digits = '0'.repeat(Math.max(0, -Number(power))) + mantissa.replace('.', '');
  const whole = Math.max(0, Number(power)) + 1;
  const sign = value < 0 ? '-' : '';
  return sign + digits.slice(0, whole).padEnd(whole, '0') + (decimals ? `.${digits.slice(whole, whole + decimals).padEnd(decimals, '0')}` : '');
}

/** Commas after the first place say how to write the number; they aren't written themselves. */
function withoutCommas(tokens: readonly Token[], first = tokens.findIndex(isPlace)): Token[] {
  return first < 0 ? [...tokens] : tokens.filter((t, i) => i < first || t.kind !== 'comma');
}

/** Digits in their places from right to left, literals where they are. The first place takes all digits that are left. */
function fill(tokens: readonly Token[], digits: string, hasGroups = false): string {
  const first = tokens.findIndex(isPlace);
  let text = '';
  let count = 0;
  for (let i = tokens.length - 1; i >= 0; i--) {
    const t = tokens[i] as Token;
    if (!isPlace(t)) { text = literalOf(t) + text; continue; }
    do {
      const shown = digits.slice(-1) || (t.ch === '0' ? '0' : t.ch === '?' ? ' ' : '');
      digits = digits.slice(0, -1);
      if (hasGroups && shown && count && count % 3 === 0) text = (shown === ' ' ? ' ' : ',') + text;
      text = shown + text;
      count++;
    } while (i === first && digits);
  }
  return text;
}

/** The same from left to right. Zeros at the end only show where the format has a 0. */
function fillDecimals(tokens: readonly Token[], digits: string): string {
  const places = tokens.filter(isPlace);
  let end = places.length;
  while (end && digits[end - 1] === '0' && places[end - 1]?.ch !== '0') end--;
  let at = 0;
  return tokens.map((t) => !isPlace(t) ? literalOf(t) : at++ < end ? digits[at - 1] : t.ch === '?' ? ' ' : '').join('');
}

/** `# ?/?` and `# ?/16`. Undefined when the format isn't one of those. */
function formatFraction(num: number, tokens: readonly Token[]): string | undefined {
  const slash = tokens.findIndex((t) => t.kind === 'literal' && t.text === '/');
  const isDigit = (t: Token | undefined) => isPlace(t) || (t?.kind === 'literal' && /^\d$/.test(t.text));
  let start = slash - 1;
  while (start >= 0 && !isPlace(tokens[start])) start--;
  if (start < 0 || tokens.some((t) => t.kind === 'point' || t.kind === 'exp')) return undefined;
  let gap = slash + 1;
  while (gap < tokens.length && !isDigit(tokens[gap])) gap++;
  if (gap === tokens.length) return undefined;
  const top = { end: start + 1 };
  while (isPlace(tokens[start - 1])) start--;
  let end = gap;
  while (isDigit(tokens[end])) end++;

  const [numerators, denominators] = [tokens.slice(start, top.end), tokens.slice(gap, end)];
  let last = start - 1;
  while (last >= 0 && !isPlace(tokens[last])) last--;
  const whole = tokens[last] as Place | undefined;
  const size = Math.abs(num);
  let integer = whole ? Math.floor(size) : 0;
  const rest = size - integer;
  const isFixed = !isPlace(denominators[0]);
  let bottom = isFixed ? Number(denominators.map((t) => literalOf(t) || '0').join('')) : 1;
  if (!isFixed) {
    const most = 10 ** Math.min(4, denominators.length) - 1;
    let error = Number.POSITIVE_INFINITY;
    for (let d = 1; d <= most && error > 1e-12; d++) {
      const off = Math.abs(rest - Math.round(rest * d) / d);
      if (off < error - 1e-12) { error = off; bottom = d; }
    }
  }
  let count = Math.round(rest * bottom);
  if (whole && count === bottom) { count = 0; integer++; }

  const has = (list: readonly Token[], ch: string) => list.some((t) => isPlace(t) && t.ch === ch);
  /** What isn't shown keeps its width where the format has a ?. */
  const blank = (text: string, keepsWidth: boolean) => keepsWidth ? ' '.repeat(text.length) : '';
  const fraction = fill(numerators, String(count)) + tokens.slice(top.end, gap).map(literalOf).join('')
    + (isFixed ? bottom : has(denominators, '0') ? fill(denominators, String(bottom)) : String(bottom).padEnd(has(denominators, '?') ? denominators.length : 0))
    + tokens.slice(end).map(literalOf).join('');
  if (!whole) return tokens.slice(0, start).map(literalOf).join('') + fraction;
  const isHidden = count === 0 && !has(numerators, '0');
  const digits = integer ? String(integer) : isHidden || (size === 0 && whole.ch !== '#') ? '0' : '';
  const between = tokens.slice(last + 1, start).map(literalOf).join('');
  const after = tokens.slice(end).map(literalOf).join('');
  const keepsWidth = has(numerators, '?') || has(denominators, '?') || whole.ch === '?';
  return fill(tokens.slice(0, last + 1), digits)
    + (isHidden ? blank(between + fraction.slice(0, fraction.length - after.length), keepsWidth) + after
      : (digits || whole.ch === '0' ? between : blank(between, has(numerators, '?') || whole.ch === '?')) + fraction);
}

/** A number that isn't negative. */
function formatNumber(num: number, tokens: readonly Token[]): string {
  const e = tokens.findIndex((t) => t.kind === 'exp');
  const main = e < 0 ? tokens : tokens.slice(0, e);
  const point = main.findIndex((t) => t.kind === 'point');
  let whole = point < 0 ? main : main.slice(0, point);
  const decimals = point < 0 ? [] : main.slice(point + 1);
  const count = decimals.filter(isPlace).length;

  /** Commas right after the last place divide by 1000 each. */
  const scale = (list: readonly Token[]): number => {
    let at = list.length - 1;
    while (at >= 0 && !isPlace(list[at])) at--;
    let commas = 0;
    while (at >= 0 && list[at + 1 + commas]?.kind === 'comma') commas++;
    return commas;
  };
  const places = whole.map((t, i) => isPlace(t) ? i : -1).filter((i) => i >= 0);
  const hasGroups = whole.slice(places[0], places[places.length - 1]).some((t) => t.kind === 'comma');
  let value = num;
  let suffix = '';
  if (e < 0) {
    // Excel has 15 digits.
    value = Number((num * 100 ** main.filter((t) => t.kind === 'percent').length / 1000 ** (scale(whole) + scale(decimals))).toPrecision(15));
  } else {
    // ##0.0E+0 has exponents of 0, 3, 6.
    const step = Math.max(1, places.length);
    const [mantissa = '0', power = '0'] = num.toExponential(14).split('e');
    let exponent = Math.floor(Number(power) / step) * step;
    value = Number(`${mantissa}e${Number(power) - exponent}`);
    if (roundTo(value, count) >= 10 ** step) { exponent += step; value /= 10 ** step; }
    // Excel writes 000.0E+0 for zero.
    if (num === 0) whole = whole.map((t) => isPlace(t) ? { ...t, ch: '0' } : t);
    const { letter, sign } = tokens[e] as Extract<Token, { kind: 'exp' }>;
    const rest = withoutCommas(tokens.slice(e + 1));
    rest.splice(rest.findIndex(isPlace), 0, { kind: 'literal', text: exponent < 0 ? '-' : sign === '+' ? '+' : '' });
    suffix = letter + fill(rest, String(Math.abs(exponent)));
  }
  const rounded = roundTo(value, count);
  const [integer = '0', fraction = ''] = decimalText(rounded, count).split('.');
  const digits = integer === '0' ? '' : integer;
  return fill(withoutCommas(whole), digits, hasGroups) + (places.length ? '' : digits) + (point < 0 ? '' : `.${fillDecimals(withoutCommas(decimals, 0), fraction)}`) + suffix;
}

// ---- Dates ------------------------------------------------------------------

function formatDateTokens(serial: number, tokens: Token[], date1904: boolean): string {
  const hasAmPm = tokens.some((t) => t.kind === 'ampm');
  const fracWidth = Math.max(0, ...tokens.map((t) => t.kind === 'fraction' ? t.width : 0));
  // Round to the displayed precision so 23:59:59.6 shows as the next second.
  const steps = 86400 * 10 ** fracWidth;
  const roundedSerial = Math.round(serial * steps) / steps;
  const day = Math.floor(roundedSerial) + (date1904 ? DATE_1904 : 0);
  const date = serialToDate(day);
  const timeSeconds = Math.round((roundedSerial - Math.floor(roundedSerial)) * 86400 * 10 ** fracWidth) / 10 ** fracWidth;
  const hours = Math.floor(timeSeconds / 3600);
  const minutes = Math.floor((timeSeconds % 3600) / 60);
  const seconds = Math.floor(timeSeconds % 60);
  const fraction = timeSeconds - Math.floor(timeSeconds);
  const pad = (n: number, w: number) => String(n).padStart(w, '0');
  // Excel's calendar has 1900-01-00 and 1900-02-29.
  const [year, monthOfYear, dayOfMonth] = day === 0 ? [1900, 1, 0] : [date.getUTCFullYear(), day === 60 ? 2 : date.getUTCMonth() + 1, day === 60 ? 29 : date.getUTCDate()];

  // [h] counts on past 24, and then so does a plain h beside it.
  const elapsed = new Map<string, number>();
  const wholeSeconds = Math.floor(Math.round(roundedSerial * steps) / 10 ** fracWidth);
  for (const t of tokens) if (t.kind === 'elapsed') elapsed.set(t.unit, Math.floor(wholeSeconds / (t.unit === 'h' ? 3600 : t.unit === 'm' ? 60 : 1)));

  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as Token;
    if (t.kind === 'date') {
      const lower = t.text.toLowerCase();
      const c = lower[0];
      if (c === 'y') out.push(lower.length <= 2 ? pad(year % 100, 2) : pad(year, 4));
      else if (c === 'd') {
        if (lower.length === 1) out.push(String(dayOfMonth));
        else if (lower.length === 2) out.push(pad(dayOfMonth, 2));
        else {
          const name = DAYS[(day + 6) % 7] ?? '';
          out.push(lower.length === 3 ? name.slice(0, 3) : name);
        }
      } else if (elapsed.has(c as string) && (c !== 'm' || isMinuteToken(tokens, i))) {
        out.push(pad(elapsed.get(c as string) as number, lower.length));
      } else if (c === 'h') {
        const h = hasAmPm ? (hours % 12 || 12) : hours;
        out.push(lower.length >= 2 ? pad(h, 2) : String(h));
      } else if (c === 's') {
        out.push(lower.length >= 2 ? pad(seconds, 2) : String(seconds));
      } else if (c === 'm') {
        if (isMinuteToken(tokens, i)) out.push(lower.length >= 2 ? pad(minutes, 2) : String(minutes));
        else {
          const name = MONTHS[monthOfYear - 1] ?? '';
          if (lower.length === 1) out.push(String(monthOfYear));
          else if (lower.length === 2) out.push(pad(monthOfYear, 2));
          else if (lower.length === 3) out.push(name.slice(0, 3));
          else if (lower.length === 5) out.push(name.slice(0, 1));
          else out.push(name);
        }
      }
    } else if (t.kind === 'elapsed') {
      out.push(pad(elapsed.get(t.unit) as number, t.width));
    } else if (t.kind === 'ampm') {
      const pm = hours >= 12;
      if (t.text.length === 5) out.push(pm ? 'PM' : 'AM');
      else out.push(pm ? (t.text[2] === 'p' ? 'p' : 'P') : (t.text[0] === 'a' ? 'a' : 'A'));
    } else if (t.kind === 'fraction') {
      out.push(`.${fraction.toFixed(t.width).slice(2)}`);
    } else if (t.kind === 'digit') {
      out.push(t.ch === '0' ? '0' : '');
    } else {
      out.push(literalOf(t));
    }
  }
  return out.join('');
}

/** "m" means minutes right after hours and right before seconds, and after seconds that have none before them. */
function isMinuteToken(tokens: Token[], index: number): boolean {
  const unitOf = (t: Token) => t.kind === 'date' ? t.text[0]?.toLowerCase() : t.kind === 'elapsed' ? t.unit : undefined;
  const before = tokens.slice(0, index).map(unitOf).filter(Boolean);
  const after = tokens.slice(index + 1).map(unitOf).find(Boolean);
  const last = before[before.length - 1];
  return last === 'h' || after === 's' || (last === 's' && !before.includes('m'));
}

/** [Color1]…[Color56] use the legacy 56-color palette. */
const INDEXED_FORMAT_COLORS = [
  '#000000', '#FFFFFF', '#FF0000', '#00FF00', '#0000FF', '#FFFF00', '#FF00FF', '#00FFFF',
  '#800000', '#008000', '#000080', '#808000', '#800080', '#008080', '#C0C0C0', '#808080',
  '#9999FF', '#993366', '#FFFFCC', '#CCFFFF', '#660066', '#FF8080', '#0066CC', '#CCCCFF',
  '#000080', '#FF00FF', '#FFFF00', '#00FFFF', '#800080', '#800000', '#008080', '#0000FF',
  '#00CCFF', '#CCFFFF', '#CCFFCC', '#FFFF99', '#99CCFF', '#FF99CC', '#CC99FF', '#FFCC99',
  '#3366FF', '#33CCCC', '#99CC00', '#FFCC00', '#FF9900', '#FF6600', '#666699', '#969696',
  '#003366', '#339966', '#003300', '#333300', '#993300', '#993366', '#333399', '#333333',
];
export { INDEXED_FORMAT_COLORS as LEGACY_PALETTE };
