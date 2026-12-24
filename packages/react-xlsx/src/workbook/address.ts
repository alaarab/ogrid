// A1 addresses. Rows and columns are 1-based here, as Excel counts them.

export const MAX_ROW = 1_048_576;
export const MAX_COLUMN = 16_384;

export interface Address { row: number; col: number }
export interface Range { top: number; left: number; bottom: number; right: number }

const letters: string[] = [''];

/** 1 → A, 27 → AA. */
export function columnLetter(column: number): string {
  const known = letters[column];
  if (known !== undefined) return known;
  let text = '';
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) text = String.fromCharCode(65 + ((n - 1) % 26)) + text;
  return (letters[column] = text);
}

/** A → 1, aa → 27, with or without "$". Returns 0 when it isn't a column. */
export function columnNumber(text: string): number {
  let column = 0;
  for (let i = text.charCodeAt(0) === 36 ? 1 : 0; i < text.length; i++) {
    const code = text.charCodeAt(i) & ~32;
    if (code < 65 || code > 90) return 0;
    column = column * 26 + code - 64;
  }
  return column;
}

export const encodeAddress = (row: number, col: number): string => columnLetter(col) + row;

export function encodeRange({ top, left, bottom, right }: Range): string {
  const first = encodeAddress(top, left);
  return top === bottom && left === right ? first : `${first}:${encodeAddress(bottom, right)}`;
}

const CELL = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/i;

export function parseAddress(text: string): Address | undefined {
  const match = CELL.exec(text);
  if (!match) return undefined;
  const col = columnNumber(match[1] as string);
  const row = Number(match[2]);
  return row >= 1 && row <= MAX_ROW && col >= 1 && col <= MAX_COLUMN ? { row, col } : undefined;
}

export function decodeAddress(text: string): Address {
  const at = parseAddress(text);
  if (!at) throw new Error(`Invalid cell address: ${text}`);
  return at;
}

/** Reads `B2`, `B2:C9`, `B:C` and `2:9`, in either direction, with or without "$" and a sheet name. */
export function parseRange(text: string): Range | undefined {
  const [first = '', last = first] = text.slice(text.lastIndexOf('!') + 1).split(':');
  const a = parseAddress(first);
  const b = a && parseAddress(last);
  if (a && b) return ordered(a.row, a.col, b.row, b.col);
  if (!text.includes(':')) return undefined;
  const [c, d] = [columnNumber(first), columnNumber(last)];
  if (c && d && c <= MAX_COLUMN && d <= MAX_COLUMN) return ordered(1, c, MAX_ROW, d);
  const [r, s] = [Number(first.replace('$', '')), Number(last.replace('$', ''))];
  return Number.isInteger(r) && Number.isInteger(s) && r > 0 && s > 0 && r <= MAX_ROW && s <= MAX_ROW ? ordered(r, 1, s, MAX_COLUMN) : undefined;
}

export function decodeRange(text: string): Range {
  const range = parseRange(text);
  if (!range) throw new Error(`Invalid range: ${text}`);
  return range;
}

/** Every range of a space-separated list such as a rule's `sqref`. */
export function parseRanges(text: string): Range[] {
  return text.split(/\s+/).map(parseRange).filter((range): range is Range => !!range);
}

const ordered = (r: number, c: number, s: number, d: number): Range =>
  ({ top: Math.min(r, s), left: Math.min(c, d), bottom: Math.max(r, s), right: Math.max(c, d) });

export const contains = (range: Range, row: number, col: number): boolean =>
  row >= range.top && row <= range.bottom && col >= range.left && col <= range.right;
export const intersects = (a: Range, b: Range): boolean =>
  a.top <= b.bottom && a.bottom >= b.top && a.left <= b.right && a.right >= b.left;

/** What is left of `range` once `cut` is taken out, as up to four ranges. */
export function subtract(range: Range, cut: Range): Range[] {
  if (!intersects(range, cut)) return [range];
  const out: Range[] = [];
  if (range.top < cut.top) out.push({ ...range, bottom: cut.top - 1 });
  if (range.bottom > cut.bottom) out.push({ ...range, top: cut.bottom + 1 });
  const top = Math.max(range.top, cut.top);
  const bottom = Math.min(range.bottom, cut.bottom);
  if (range.left < cut.left) out.push({ top, bottom, left: range.left, right: cut.left - 1 });
  if (range.right > cut.right) out.push({ top, bottom, left: cut.right + 1, right: range.right });
  return out;
}

/** The same cells in fewer ranges: first down each column, then across. */
export function joinRanges(ranges: readonly Range[]): Range[] {
  const join = (list: Range[], start: 'top' | 'left', end: 'bottom' | 'right', from: 'top' | 'left', to: 'bottom' | 'right') => {
    const out: Range[] = [];
    for (const range of [...list].sort((a, b) => a[from] - b[from] || a[to] - b[to] || a[start] - b[start])) {
      const last = out[out.length - 1];
      if (last && last[from] === range[from] && last[to] === range[to] && range[start] <= last[end] + 1) last[end] = Math.max(last[end], range[end]);
      else out.push({ ...range });
    }
    return out;
  };
  return join(join([...ranges], 'top', 'bottom', 'left', 'right'), 'left', 'right', 'top', 'bottom');
}

/** The forms a range can be given in: `'A1:B2'`, `('A1', 'B2')`, `(1, 1, 2, 2)`, or an object. */
export type RangeInput = string | Range | [string, string] | [number, number, number, number];

export function toRange(args: [RangeInput] | [string, string] | [number, number, number, number]): Range {
  const input = args.length === 1 ? args[0] : args;
  if (typeof input === 'string') return decodeRange(input);
  if (!Array.isArray(input)) return ordered(input.top, input.left, input.bottom, input.right);
  if (input.length === 2) return decodeRange(`${input[0]}:${input[1]}`);
  return ordered(...input);
}

/** `'` quoting for a sheet name inside a formula. */
export function quoteSheet(name: string): string {
  return /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) && !CELL.test(name) && !/^(?:r\d*|c\d*|r\d*c\d*|true|false)$/i.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}
