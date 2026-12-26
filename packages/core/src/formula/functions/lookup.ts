import { define, defineReference, type ICellArea, type ITable } from '../arguments';
import { compareValues, serialValue } from '../evaluator';
import { areaNode, valueNode } from '../references';
import { FormulaError, type ASTNode, type IFormulaContext, type IFormulaFunction } from '../types';
import { lookupKey, positionsOf } from '../valueIndex';
import { SHEET_COLS, SHEET_ROWS } from '../wholeReferences';
import { wildcard } from '../wildcard';

/** The row or column a lookup goes through. */
interface List { values: unknown[][]; part: 'row' | 'col'; length: number }

function listOf({ values }: ITable, part: 'row' | 'col'): List {
  return { values, part, length: part === 'row' ? values[0]?.length ?? 0 : values.length };
}

function valueAt({ values, part }: List, index: number): unknown {
  return serialValue(part === 'row' ? values[0]?.[index] : values[index]?.[0]);
}

function find(list: List, isFromEnd: boolean, test: (value: unknown) => boolean): number {
  for (let step = 0; step < list.length; step++) {
    const index = isFromEnd ? list.length - 1 - step : step;
    if (test(valueAt(list, index))) return index;
  }
  return -1;
}

/** Index of the first value that equals `wanted` (from the end, the last), or -1. */
function findEqual(list: List, wanted: unknown, isFromEnd: boolean, hasWildcards: boolean, context: IFormulaContext): number {
  if (hasWildcards && typeof wanted === 'string' && /[*?~]/.test(wanted)) {
    const match = wildcard(wanted);
    return find(list, isFromEnd, (value) => typeof value === 'string' && match(value, false, context.consumeWork) >= 0);
  }
  const key = lookupKey(wanted);
  if (key === undefined) return find(list, isFromEnd, (value) => value === null || value === undefined);
  const positions = positionsOf(list.values, list.part, key, context);
  if (positions) return positions[isFromEnd ? positions.length - 1 : 0] ?? -1;
  return find(list, isFromEnd, (value) => lookupKey(value) === key);
}

const isSameKind = (a: unknown, b: unknown) => a !== null && a !== undefined && typeof a === typeof b;

/**
 * Index of the last value up to `wanted`, in a list in ascending order. With
 * `direction` -1 the order is descending. Lists that aren't in order are
 * common, also on purpose, so this looks where Excel does.
 */
function findSorted(list: List, wanted: unknown, direction: 1 | -1, context: IFormulaContext): number {
  let low = -1, high = list.length;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    // Values of another kind don't count. The next one that does decides.
    let index = middle;
    while (index < high && !isSameKind(valueAt(list, index), wanted)) index++;
    context.consumeWork?.(index - middle + 1);
    if (index === high) { high = middle; continue; }
    const order = compareValues(valueAt(list, index), wanted) * direction;
    if (order > 0) { high = middle; continue; }
    low = index;
    if (order < 0) continue;
    // An equal value ends the search, at the last of those next to each other.
    while (low + 1 < high && isSameKind(valueAt(list, low + 1), wanted) && compareValues(valueAt(list, low + 1), wanted) === 0) low++;
    return low;
  }
  return low;
}

/**
 * XLOOKUP and XMATCH. Mode 0 is an equal value, -1 also the next smaller, 1 the
 * next larger, 2 wildcards. Order 1 is from the first, -1 from the last, 2 and
 * -2 a binary search in ascending and descending values.
 */
function search(list: List, wanted: unknown, mode: number, order: number, context: IFormulaContext): number {
  if (![0, -1, 1, 2].includes(mode) || ![1, -1, 2, -2].includes(order)) throw new FormulaError('#VALUE!', 'Unknown match or search mode');
  if (Math.abs(order) === 2) {
    if (mode === 2) throw new FormulaError('#VALUE!', 'Wildcards need a search from the first or the last');
    const direction = order / 2;
    let low = 0, high = list.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (compareValues(valueAt(list, middle), wanted) * direction < 0) low = middle + 1;
      else high = middle;
    }
    if (low < list.length && lookupKey(valueAt(list, low)) === lookupKey(wanted)) return low;
    if (mode === 0) return -1;
    return mode === direction ? (low < list.length ? low : -1) : low - 1;
  }
  const isFromEnd = order === -1;
  const equal = findEqual(list, wanted, isFromEnd, mode === 2, context);
  if (equal >= 0 || Math.abs(mode) !== 1) return equal;
  let best = -1;
  for (let step = 0; step < list.length; step++) {
    const index = isFromEnd ? list.length - 1 - step : step;
    const value = valueAt(list, index);
    if (!isSameKind(value, wanted) || compareValues(value, wanted) * mode < 0) continue;
    if (best < 0 || compareValues(value, valueAt(list, best)) * mode < 0) best = index;
  }
  return best;
}

const NOT_FOUND = /* @__PURE__ */ new FormulaError('#N/A', 'No match found');

/** VLOOKUP, and HLOOKUP with rows and columns exchanged. */
function tableLookup(isAcross: boolean): IFormulaFunction {
  return define(3, 4, (args) => {
    const wanted = args.value(0) ?? 0;
    const table = args.table(1);
    const place = args.whole(2);
    if (place < 1) return new FormulaError('#VALUE!', 'The index must be 1 or more');
    if (place > (isAcross ? table.rows : table.cols)) return new FormulaError('#REF!', 'The index is outside the table');
    const list = listOf(table, isAcross ? 'row' : 'col');
    const found = args.count < 4 || args.flag(3) ? findSorted(list, wanted, 1, args.context) : findEqual(list, wanted, false, true, args.context);
    if (found < 0) return NOT_FOUND;
    return (isAcross ? table.values[place - 1]?.[found] : table.values[found]?.[place - 1]) ?? null;
  });
}

/** Rows and columns `row` to `row + rows` of a table, as a reference when the table is one. */
function part(table: ITable, row: number, col: number, rows: number, cols: number): ASTNode {
  const { area } = table;
  if (area) {
    const start = { ...area.start, row: area.start.row + row, col: area.start.col + col };
    return areaNode({ start, end: { ...start, row: start.row + rows - 1, col: start.col + cols - 1 } });
  }
  const { values } = table;
  if (rows === 1 && cols === 1) return valueNode(values[row]?.[col]);
  return valueNode(values.slice(row, row + rows).map((line) => line.slice(col, col + cols)));
}

/** A short LOOKUP result vector continues in its own direction. A single cell follows the lookup vector. */
export function lookupResultCell({ start, rows, cols }: ICellArea, isAcross: boolean, index: number) {
  const across = rows === 1 && (cols > 1 || isAcross);
  return { ...start, row: start.row + (across ? 0 : index), col: start.col + (across ? index : 0) };
}

export function registerLookupFunctions(registry: Map<string, IFormulaFunction>): void {
  registry.set('VLOOKUP', tableLookup(false));
  registry.set('HLOOKUP', tableLookup(true));

  // LOOKUP(value, vector, [results]) finds the last value up to `value` in a
  // sorted vector. LOOKUP(value, table) searches the longer side of the table
  // and answers from the opposite one.
  registry.set('LOOKUP', define(2, 3, (args) => {
    const wanted = args.value(0) ?? 0;
    const table = args.table(1);
    const isAcross = table.cols > table.rows;
    const found = findSorted(listOf(table, isAcross ? 'row' : 'col'), wanted, 1, args.context);
    if (found < 0) return NOT_FOUND;
    if (args.count < 3) return (isAcross ? table.values[table.rows - 1]?.[found] : table.values[found]?.[table.cols - 1]) ?? null;
    const results = args.table(2);
    if (results.rows > 1 && results.cols > 1) return new FormulaError('#N/A', 'The results must be one row or column');
    if (results.area) return args.context.getCellValue(lookupResultCell(results.area, isAcross, found), found >= Math.max(results.rows, results.cols)) ?? null;
    const goesAcross = results.rows === 1 && (results.cols > 1 || isAcross);
    return (goesAcross ? results.values[0]?.[found] : results.values[found]?.[0]) ?? null;
  }));

  registry.set('MATCH', define(2, 3, (args) => {
    const wanted = args.value(0) ?? 0;
    const table = args.table(1);
    if (table.rows > 1 && table.cols > 1) return new FormulaError('#N/A', 'The range must be one row or column');
    const list = listOf(table, table.rows === 1 ? 'row' : 'col');
    const type = args.count < 3 ? 1 : args.number(2);
    const found = type === 0 ? findEqual(list, wanted, false, true, args.context) : findSorted(list, wanted, type > 0 ? 1 : -1, args.context);
    return found < 0 ? NOT_FOUND : found + 1;
  }));

  registry.set('XMATCH', define(2, 4, (args) => {
    const table = args.table(1);
    if (table.rows > 1 && table.cols > 1) return new FormulaError('#VALUE!', 'The range must be one row or column');
    const found = search(listOf(table, table.rows === 1 ? 'row' : 'col'), args.value(0), args.whole(2), args.whole(3, 1), args.context);
    return found < 0 ? NOT_FOUND : found + 1;
  }));

  registry.set('XLOOKUP', defineReference(3, 6, (args) => {
    const table = args.table(1);
    if (table.rows > 1 && table.cols > 1) throw new FormulaError('#VALUE!', 'The range must be one row or column');
    const isAcross = table.rows === 1 && table.cols > 1;
    const results = args.table(2);
    const axis = isAcross ? 'cols' : 'rows';
    if (table[axis] !== results[axis]) {
      // A computed array stops at the used cells of a whole row or column.
      const whole = isAcross ? SHEET_COLS : SHEET_ROWS;
      const compatible = (!table.area && results.area?.[axis] === whole) || (!results.area && table.area?.[axis] === whole);
      if (!compatible) throw new FormulaError('#VALUE!', 'The ranges must have the same length');
    }
    const found = search(listOf(table, isAcross ? 'row' : 'col'), args.value(0), args.whole(4), args.whole(5, 1), args.context);
    if (found < 0) {
      if (args.given(3)) return args.node(3);
      throw NOT_FOUND;
    }
    if (found >= results[axis]) throw new FormulaError('#VALUE!', 'The ranges must have the same length');
    return isAcross ? part(results, 0, found, results.rows, 1) : part(results, found, 0, 1, results.cols);
  }));

  // INDEX(table, row, [column]); 0 is all of them.
  registry.set('INDEX', defineReference(2, 3, (args) => {
    const table = args.table(0);
    let row = args.whole(1), col = args.whole(2);
    if (args.count < 3 && table.rows === 1) [row, col] = [0, row];
    if (row < 0 || col < 0 || row > table.rows || col > table.cols) throw new FormulaError('#REF!', 'Outside the table');
    return part(table, Math.max(row - 1, 0), Math.max(col - 1, 0), row ? 1 : table.rows, col ? 1 : table.cols);
  }));
}
