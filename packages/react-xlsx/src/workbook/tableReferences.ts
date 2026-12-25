// Table references inside formula text, such as Sales[Amount] and
// Sales[[#Totals],[Net]:[Gross]]: follow what happens to a table's name and
// its columns. Excel can't open a formula that names one it doesn't find.

import { columnLetter, contains, quoteSheet, type Range } from './address';

/** A table or some of its columns got another name, or went. */
export interface TableMove {
  kind: 'table';
  sheetId: number;
  sheet: string;
  /** What formulas call the table so far. */
  table: string;
  /** What it is called now, or nothing when it is gone. */
  to: string | undefined;
  /** Where it is now, or was. Formulas in its cells may leave out its name. */
  range: Range | undefined;
  /** The columns formulas know, in order, with what they are called now, or nothing when they are gone. */
  columns: ReadonlyArray<{ name: string; to: string | undefined }>;
  /** Set when the table went but its cells stay: which rows it had besides those with data. */
  plain?: { headerRow: boolean; totalsRow: boolean };
}

const NAME = String.raw`[\p{L}_\\][\p{L}\p{N}_.\\]*`;
const WORD = String.raw`[\p{L}\p{N}_.\\$]+`;
// In a column's name, ' stands before a character that would mean something else.
const TEXT = String.raw`(?:'.|[^[\]'])*`;
const BRACKETS = String.raw`\[(?:'.|[^[\]']|\[${TEXT}\])*\]`;
const TOKENS = new RegExp([
  '"(?:[^"]|"")*"',
  // Names on another sheet or in another workbook.
  `'(?:[^']|'')*'(?:!${WORD}?)?`, `${WORD}(?::${WORD})?!${WORD}?`,
  // Not the name of a sheet, a function, or something in another workbook.
  String.raw`(?:(?<table>${NAME})(?<spec>${BRACKETS})?|(?<own>${BRACKETS}))(?![\p{L}\p{N}_.\\(![]|:${NAME}!)`,
  // Any other, whole, so that nothing is found in the middle of it.
  `(?:${BRACKETS})?!?${WORD}`,
].join('|'), 'giu');
const PIECES = new RegExp(String.raw`'.|\[(${TEXT})\]`, 'gsu');

const escaped = (name: string) => name.replace(/['#[\]]/g, "'$&");
/** A column in brackets, as it follows the name of its table. */
export function columnReference(name: string): string {
  const text = `[${escaped(name)}]`;
  return /[,:;@]/.test(name) ? `[${text}]` : text;
}

/** What is between the brackets: parts of the table like #Totals, `@` for the formula's own row, and the first and last column. */
function read(inner: string): { areas: string[]; isRow: boolean; ends: string[] } {
  const isRow = inner.startsWith('@');
  const nested = [...inner.matchAll(PIECES)].flatMap(([, piece]) => piece === undefined ? [] : [piece]);
  const pieces = nested.length ? nested : [isRow ? inner.slice(1) : inner].filter((piece) => piece.trim());
  const isArea = (piece: string) => piece.trimStart().startsWith('#');
  return { isRow, areas: pieces.filter(isArea), ends: pieces.filter((piece) => !isArea(piece)).map((piece) => piece.trim().replace(/'(.)/gs, '$1')) };
}

/** The formula after the change. `owner` is the sheet it is on and `cell` its place there, if it has one. */
export function followTable(formula: string, owner: number | undefined, move: TableMove, cell?: { row: number; col: number }): string {
  const { range, columns, table: before, to, plain } = move;
  const known = before.toLowerCase();
  const isInside = cell !== undefined && range !== undefined && owner === move.sheetId && contains(range, cell.row, cell.col);
  if (!(isInside && formula.includes('[')) && !formula.toLowerCase().includes(known)) return formula;
  return formula.replace(TOKENS, (match: string, ...rest: unknown[]) => {
    const { table, spec, own } = rest[rest.length - 1] as Record<string, string | undefined>;
    if (own === undefined ? table?.toLowerCase() !== known : !isInside) return match;
    const brackets = spec ?? own;
    const { areas, isRow, ends } = read(brackets?.slice(1, -1) ?? '');
    const places = ends.map((end) => columns.findIndex(({ name }) => name.toLowerCase() === end.toLowerCase()));
    let [first = 0, last = places.length ? first : columns.length - 1] = places;
    if (to === undefined) {
      if (!plain || !range || first < 0 || last < 0) return '#REF!';
      return cellsOf(move.sheet, { ...range, left: range.left + first, right: range.left + last }, plain, isRow ? ['#This Row'] : areas, cell?.row);
    }
    const name = own === undefined ? table?.toLowerCase() === to.toLowerCase() ? table : to : '';
    if (!places.length || first < 0 || last < 0) return `${name}${brackets ?? ''}`;
    // Of several columns the rest stays when one goes.
    while (first < last && columns[first]?.to === undefined) first++;
    while (last > first && columns[last]?.to === undefined) last--;
    const names = [...new Set([first, last])].map((i) => columns[i]?.to);
    if (names.includes(undefined)) return '#REF!';
    const next = (places.length > 1 ? [columns[first]?.to, columns[last]?.to] : names) as string[];
    if (next.every((column, i) => column === ends[i])) return `${name}${brackets ?? ''}`;
    const list = next.map((column) => `[${escaped(column)}]`).join(':');
    if (isRow) return `${name}[@${list}]`;
    return name + (areas.length || next.length > 1 ? `[${[...areas.map((area) => `[${area}]`), list].join(',')}]` : columnReference(next[0] as string));
  });
}

/** The cells a reference to a former table stands for, as Excel writes them when a table becomes plain cells. */
function cellsOf(sheet: string, range: Range, { headerRow, totalsRow }: { headerRow: boolean; totalsRow: boolean }, areas: string[], row: number | undefined): string {
  const { top, bottom } = range;
  const [left, right] = [columnLetter(range.left), columnLetter(range.right)];
  const area = (from: number, to: number, fixed: string) => {
    const [a, b] = [`$${left}${fixed}${from}`, `$${right}${fixed}${to}`];
    return `${quoteSheet(sheet)}!${a === b ? a : `${a}:${b}`}`;
  };
  const rows = (areas.length ? areas : ['#Data']).flatMap((name) => {
    switch (name.trim().toLowerCase()) {
      case '#all': return [top, bottom];
      case '#headers': return headerRow ? [top] : [];
      case '#totals': return totalsRow ? [bottom] : [];
      case '#data': return [top + (headerRow ? 1 : 0), bottom - (totalsRow ? 1 : 0)];
      default: return [];
    }
  });
  if (areas.some((name) => name.trim().toLowerCase() === '#this row')) return row === undefined ? '#REF!' : area(row, row, '');
  return rows.length ? area(Math.min(...rows), Math.max(...rows), '$') : '#REF!';
}
