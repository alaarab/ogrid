// Cell references inside formula text: find them, move them, retarget them.
// Text in quotes, table references, function names and other workbooks'
// cells are left alone.

import { movedRange } from '@alaarab/ogrid-core/formula';
import { columnLetter, columnNumber, MAX_COLUMN, MAX_ROW, quoteSheet } from './address';

/** One end of a reference; a whole column has no row and a whole row no column. */
export interface ReferenceEnd { row?: number; col?: number; rowFixed: boolean; colFixed: boolean }
export interface Reference {
  /** Unquoted sheet name, when the reference names one. */
  sheet?: string;
  /** Last sheet of a span like `Jan:Dec!A1`. */
  lastSheet?: string;
  start: ReferenceEnd;
  /** Set for `A1:B2`, `A:C` and `1:3`. */
  end?: ReferenceEnd;
}

const NAME = String.raw`[\p{L}_\\][\p{L}\p{N}_.\\]*`;
const SHEET = `'(?:[^']|'')+'|${NAME}(?::${NAME})?`;
const CELL = String.raw`\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6}`;
/** Alternatives in order: things to skip whole, then a reference with its optional sheet. */
const TOKENS = new RegExp([
  '"(?:[^"]|"")*"',
  // Another workbook: '[1]Sheet 1'!A1 or [1]Sheet1!A1.
  String.raw`'[^']*\[(?:[^']|'')*'!\$?[\w$]+(?::\$?[\w$]+)?`,
  String.raw`\[\d+\][^!'"(),;+\-*/^&=<>{}\s]*![\w$]+(?::[\w$]+)?`,
  // Table references: Sales[Amount], [@Price], with nested brackets.
  String.raw`\[(?:[^[\]]|\[[^\]]*\])*\]`,
  // The one function whose name is also a cell.
  String.raw`LOG10\s*\(`,
  String.raw`(?:(?<sheet>${SHEET})!)?(?:(?<a>${CELL})(?:\s*:\s*(?:(?<repeat>${SHEET})!)?(?<b>${CELL}))?|(?<c>\$?[A-Za-z]{1,3})\s*:\s*(?<d>\$?[A-Za-z]{1,3})|(?<r>\$?[1-9]\d{0,6})\s*:\s*(?<s>\$?[1-9]\d{0,6}))(?![\p{L}\p{N}_.\\(![])`,
  // A name of one sheet's own: Data!Rate.
  `(?<owner>${SHEET})!(?<name>${NAME})`,
  // Any other name, whole, so that nothing is found in the middle of it.
  "'(?:[^']|'')*'", String.raw`[\p{L}\p{N}_.\\$]+`,
].join('|'), 'giu');

function endOf(text: string): ReferenceEnd | undefined {
  const match = /^(\$?)([A-Za-z]*)(\$?)(\d*)$/.exec(text);
  if (!match) return undefined;
  const letters = match[2] as string;
  const digits = match[4] as string;
  const col = letters ? columnNumber(letters) : undefined;
  const row = digits ? Number(digits) : undefined;
  if ((col ?? 1) > MAX_COLUMN || (row ?? 1) > MAX_ROW) return undefined;
  return letters
    ? { col, row, colFixed: match[1] === '$', rowFixed: match[3] === '$' }
    : { row, colFixed: false, rowFixed: match[1] === '$' || match[3] === '$' };
}

function write(end: ReferenceEnd): string {
  return `${end.col === undefined ? '' : `${end.colFixed ? '$' : ''}${columnLetter(end.col)}`}${end.row === undefined ? '' : `${end.rowFixed ? '$' : ''}${end.row}`}`;
}

/**
 * Rewrite each reference. Return it changed, other text to put there, or undefined for cells that are gone (`Sheet1!#REF!`).
 * `changeName` gets the names that belong to a sheet, such as `Sheet1!Rate`, and returns what to put there.
 */
export function mapReferences(formula: string, change: (reference: Reference) => Reference | string | undefined, changeName?: (sheet: string, name: string) => string | undefined): string {
  return formula.replace(TOKENS, (match: string, ...rest: unknown[]) => {
    const groups = rest[rest.length - 1] as Record<string, string | undefined>;
    if (groups.name) return changeName?.(sheetNames(groups.owner)[0] ?? '', groups.name) ?? match;
    const first = groups.a ?? groups.c ?? groups.r;
    if (!first) return match;
    const second = groups.b ?? groups.d ?? groups.s;
    const start = endOf(first);
    const end = second === undefined ? undefined : endOf(second);
    if (!start || (second !== undefined && !end)) return match;
    const [sheet, lastSheet] = sheetNames(groups.sheet);
    if (groups.repeat && (!groups.sheet || unquote(groups.repeat).toLowerCase() !== unquote(groups.sheet).toLowerCase())) {
      // Different sheets still follow moves independently.
      const split = match.lastIndexOf(`${groups.repeat}!`);
      return mapReferences(match.slice(0, split), change, changeName) + mapReferences(match.slice(split), change, changeName);
    }
    const before: Reference = { start, ...(end ? { end } : {}), ...(sheet === undefined ? {} : { sheet }), ...(lastSheet === undefined ? {} : { lastSheet }) };
    const after = change(before);
    if (after === before) return match;
    if (typeof after === 'string') return after;
    const unchanged = !after || after.sheet === sheet && after.lastSheet === lastSheet;
    const prefix = unchanged ? (groups.sheet ? `${groups.sheet}!` : '') : prefixOf(after);
    if (!after) return `${prefix}#REF!`;
    const repeat = groups.repeat && (unchanged ? `${groups.repeat}!` : prefix);
    return prefix + write(after.start) + (after.end ? `:${repeat ?? ''}${write(after.end)}` : '');
  });
}

const unquote = (text: string) => text.startsWith("'") ? text.slice(1, -1).replace(/''/g, "'") : text;
function sheetNames(text: string | undefined): [string | undefined, string | undefined] {
  if (!text) return [undefined, undefined];
  const name = unquote(text);
  const at = name.indexOf(':');
  return at < 0 ? [name, undefined] : [name.slice(0, at), name.slice(at + 1)];
}
function prefixOf({ sheet, lastSheet }: Reference): string {
  if (sheet === undefined) return '';
  if (lastSheet === undefined) return `${quoteSheet(sheet)}!`;
  const [a, b] = [quoteSheet(sheet), quoteSheet(lastSheet)];
  return a.startsWith("'") || b.startsWith("'") ? `'${`${sheet}:${lastSheet}`.replace(/'/g, "''")}'!` : `${a}:${b}!`;
}

const wrap = (value: number, max: number) => ((((value - 1) % max) + max) % max) + 1;

/** The formula as it reads when copied to a cell `rows` down and `cols` right. Off-sheet references wrap, as Excel's shared formulas do. */
export function translateFormula(formula: string, rows: number, cols: number): string {
  if (!rows && !cols) return formula;
  const move = (end: ReferenceEnd): ReferenceEnd => ({
    ...end,
    ...(end.row === undefined || end.rowFixed ? {} : { row: wrap(end.row + rows, MAX_ROW) }),
    ...(end.col === undefined || end.colFixed ? {} : { col: wrap(end.col + cols, MAX_COLUMN) }),
  });
  return mapReferences(formula, (ref) => ({ ...ref, start: move(ref.start), ...(ref.end ? { end: move(ref.end) } : {}) }));
}

export type Axis = 'row' | 'col';

/** Where a row or column goes when `count` are inserted at `at` (or deleted, when negative). */
export function moveIndex(index: number, at: number, count: number): number | undefined {
  if (index < at) return index;
  return count < 0 && index < at - count ? undefined : index + count;
}

/** The same for a span, which survives as long as part of it does. */
export function moveSpan(first: number, last: number, at: number, count: number, max = Number.POSITIVE_INFINITY): [number, number] | undefined {
  if (count > 0) {
    const [a, b] = [first >= at ? first + count : first, last >= at ? last + count : last];
    return a > max ? undefined : [a, Math.min(b, max)];
  }
  const end = at - count;
  const a = first < at ? first : first >= end ? first + count : at;
  const b = last < at ? last : last >= end ? last + count : at - 1;
  return a <= b ? [a, b] : undefined;
}

/** Follow an insertion or deletion on `target` from a formula that lives on `owner`. */
export function shiftReferences(formula: string, owner: string, target: string, axis: Axis, at: number, count: number): string {
  const wanted = target.toLowerCase();
  const max = axis === 'row' ? MAX_ROW : MAX_COLUMN;
  return mapReferences(formula, (ref) => {
    if ((ref.sheet ?? owner).toLowerCase() !== wanted || ref.lastSheet !== undefined) return ref;
    const first = ref.start[axis];
    if (first === undefined) return ref;
    if (!ref.end) {
      const next = moveIndex(first, at, count);
      return next === undefined || next > max ? undefined : next === first ? ref : { ...ref, start: { ...ref.start, [axis]: next } };
    }
    const last = ref.end[axis] as number;
    // A whole column stays whole, however many rows come or go.
    const next = moveSpan(Math.min(first, last), Math.max(first, last), at, count, max);
    if (!next) return undefined;
    const [a, b] = first <= last ? next : [next[1], next[0]];
    return a === first && b === last ? ref : { ...ref, start: { ...ref.start, [axis]: a }, end: { ...ref.end, [axis]: b } };
  });
}

/** Where cells of a sheet went, by their old place. */
export type CellPlaces = ReadonlyMap<number, { row: number; col: number }>;
export const placeKey = (row: number, col: number): number => row * (MAX_COLUMN + 1) + col;

/**
 * Follow cells that were cut and pasted elsewhere on `target`. A range follows
 * when all of it went the same way. `fixedOnly` is for formulas that many
 * cells share, where only `$A$1` names one cell.
 */
export function followCells(formula: string, owner: string, target: string, places: CellPlaces, fixedOnly = false): string {
  const wanted = target.toLowerCase();
  const point = ({ col, row, rowFixed, colFixed }: ReferenceEnd) =>
    row === undefined || col === undefined || (fixedOnly && !(rowFixed && colFixed)) ? undefined : { col, row };
  const next = ({ row, col }: { row: number; col: number }) => places.get(placeKey(row, col));
  return mapReferences(formula, (ref) => {
    if ((ref.sheet ?? owner).toLowerCase() !== wanted || ref.lastSheet !== undefined) return ref;
    const start = point(ref.start), end = ref.end ? point(ref.end) : start;
    const moved = start && end && movedRange(start, end, next, places.size);
    return moved ? { ...ref, start: { ...ref.start, ...moved.start }, ...(ref.end ? { end: { ...ref.end, ...moved.end } } : {}) } : ref;
  });
}

/** Point references at a renamed sheet; with no new name they become `#REF!`. */
export function retargetSheet(formula: string, from: string, to: string | undefined): string {
  const wanted = from.toLowerCase();
  if (!formula.toLowerCase().includes(wanted.replace(/'/g, "''"))) return formula;
  return mapReferences(formula, (ref) => {
    const first = ref.sheet?.toLowerCase() === wanted;
    const last = ref.lastSheet?.toLowerCase() === wanted;
    if (!first && !last) return ref;
    // The sheet's name can't stay: Excel won't open a file whose formulas name a sheet it doesn't have.
    if (to === undefined) return '#REF!';
    return { ...ref, ...(first ? { sheet: to } : {}), ...(last ? { lastSheet: to } : {}) };
  }, (sheet, name) => sheet.toLowerCase() !== wanted ? undefined : to === undefined ? '#REF!' : `${quoteSheet(to)}!${name}`);
}
