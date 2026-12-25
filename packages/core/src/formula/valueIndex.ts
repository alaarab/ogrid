import { serialValue, toNumber } from './evaluator';
import type { IFormulaContext } from './types';

/** What of a range is searched: its first row, its first column, or all of its cells. */
export type SearchedPart = 'row' | 'col' | 'all';

interface IIndex {
  searches: number;
  positions: Map<SearchedPart, Map<unknown, number[]>>;
  ascending: Map<SearchedPart, boolean>;
}

/** Room for the columns of a row in a position. */
const ROW = 16_384;
/** The engine hands out the same rows to every formula that reads a range, so what is known about them is kept with them. */
const indexes = new WeakMap<unknown[][], IIndex>();

/** Values that are equal in a lookup have the same key. Undefined for blank cells and errors, which nothing equals. */
export function lookupKey(value: unknown): string | number | boolean | undefined {
  const plain = serialValue(value);
  if (typeof plain === 'string') return plain.toLowerCase();
  return typeof plain === 'number' || typeof plain === 'boolean' ? plain : undefined;
}

/** Text that reads as a number, which COUNTIF and its kind take for that number. */
export function numberInText(text: string): number | undefined {
  if (!/\d/.test(text)) return undefined;
  const number = toNumber(text);
  return typeof number === 'number' ? number : undefined;
}

function indexOf(values: unknown[][]): IIndex | undefined {
  let index = indexes.get(values);
  if (!index) indexes.set(values, index = { searches: 0, positions: new Map(), ascending: new Map() });
  // Going through the cells is quicker for one search.
  return index.searches++ > 0 ? index : undefined;
}

/**
 * Where a key is, in order. In `row` and `col` a position is the column or the
 * row, in `all` it is for `cellAt`. Undefined when there is no index yet.
 */
export function positionsOf(values: unknown[][], part: SearchedPart, key: unknown, context: IFormulaContext): readonly number[] | undefined {
  const index = indexOf(values);
  if (!index) return undefined;
  let positions = index.positions.get(part);
  if (!positions) {
    const made = positions = new Map<unknown, number[]>();
    const add = (value: unknown, position: number) => {
      const list = made.get(value);
      if (list) { if (list[list.length - 1] !== position) list.push(position); }
      else made.set(value, [position]);
    };
    const rows = part === 'row' ? values.slice(0, 1) : values;
    rows.forEach((row, r) => {
      const cols = part === 'col' ? 1 : row.length;
      context.consumeWork?.(cols);
      for (let c = 0; c < cols; c++) {
        const value = lookupKey(row[c]);
        if (value === undefined) continue;
        const position = part === 'all' ? r * ROW + c : part === 'row' ? c : r;
        add(value, position);
        const number = part === 'all' && typeof value === 'string' ? numberInText(value) : undefined;
        if (number !== undefined) add(number, position);
      }
    });
    index.positions.set(part, positions);
  }
  return positions.get(key) ?? [];
}

export function cellAt(position: number): [row: number, col: number] {
  return [Math.floor(position / ROW), position % ROW];
}

/** Whether a row or column has nothing but numbers, each at least as large as the one before. False when there is no index yet. */
export function isAscending(values: unknown[][], part: 'row' | 'col', context: IFormulaContext): boolean {
  const index = indexOf(values);
  if (!index) return false;
  let result = index.ascending.get(part);
  if (result === undefined) {
    const line = part === 'row' ? values[0] ?? [] : values.map((row) => row[0]);
    context.consumeWork?.(line.length);
    result = line.every((value, i) => typeof value === 'number' && (i === 0 || value >= (line[i - 1] as number)));
    index.ascending.set(part, result);
  }
  return result;
}
