import { orThrow, type Args } from '../arguments';
import { asArray, checkArraySize, transpose } from '../arrays';
import { toNumber } from '../evaluator';
import { areaNode, valueNode } from '../references';
import { FormulaError, type ASTNode, type IFormulaFunction } from '../types';
import { check, fn, isBlank, ofCells, type Functions } from './shared';

type Table = unknown[][];
type Span = [from: number, to: number];

const tableOf = (args: Args, index: number): Table => asArray(args.raw(index));
const widthOf = (table: Table) => table[0]?.length ?? 0;

function build(rows: number, cols: number, args: Args, value: (row: number, col: number) => unknown): Table {
  checkArraySize(rows, cols, args.context);
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_cell, c) => value(r, c)));
}

/** What fills the places without a value: an argument, or #N/A. */
const NOTHING = /* @__PURE__ */ new FormulaError('#N/A', 'There is no value here');
const padding = (args: Args, index: number) => args.given(index) ? tableOf(args, index)[0]?.[0] : NOTHING;

/** Rows and columns of the first argument: as cells when it is a range. */
function part(args: Args, [top, bottom]: Span, [left, right]: Span): ASTNode {
  check(top < bottom && left < right, '#CALC!');
  const area = args.area(0);
  if (!area) return valueNode(args.matrix(0).slice(top, bottom).map((row) => row.slice(left, right)));
  const { start } = area;
  return areaNode({ start: { ...start, row: start.row + top, col: start.col + left }, end: { ...start, row: start.row + bottom - 1, col: start.col + right - 1 } });
}

function ofPart(description: string, choose: (count: number, size: number) => Span): IFormulaFunction {
  return ofCells('array, rows, [columns]', description, (args) => {
    const { rows, cols } = args.table(0);
    const span = (index: number, size: number): Span => args.given(index) ? choose(args.whole(index), size) : [0, size];
    return part(args, span(1, rows), span(2, cols));
  });
}

/** The rows, or with `isColumns` the columns, with these numbers. Below 0 they count from the end. */
function chosen(isColumns: boolean): (args: Args) => Table {
  return (args) => {
    const table = isColumns ? transpose(tableOf(args, 0)) : tableOf(args, 0), result: Table = [];
    args.each(1, args.count, (value) => {
      const place = Math.trunc(orThrow(toNumber(value))), row = table[place < 0 ? table.length + place : place - 1];
      check(row !== undefined, '#VALUE!');
      result.push(row);
    });
    checkArraySize(result.length, widthOf(table), args.context);
    return isColumns ? transpose(result) : result;
  };
}

/** The arguments below each other. The narrower ones get #N/A at the end of their rows. */
function stacked(args: Args, tables: Table[]): Table {
  const rows = tables.flat(), cols = Math.max(...tables.map(widthOf));
  return build(rows.length, cols, args, (r, c) => c < (rows[r]?.length ?? 0) ? rows[r]?.[c] : NOTHING);
}
const allTables = (args: Args) => Array.from({ length: args.count }, (_, i) => tableOf(args, i));

/** All values in one list. */
function listed(args: Args): unknown[] {
  const ignored = args.whole(1), table = tableOf(args, 0);
  check(ignored >= 0 && ignored <= 3, '#VALUE!');
  const values = (args.flag(2) ? transpose(table) : table).flat()
    .filter((value) => !(ignored % 2 && isBlank(value)) && !(ignored > 1 && value instanceof FormulaError));
  check(values.length > 0, '#CALC!');
  return values;
}

/** A list in rows of `wrap_count` values. */
function wrapped(args: Args): Table {
  const table = tableOf(args, 0), count = args.whole(1), pad = padding(args, 2);
  check(table.length === 1 || widthOf(table) === 1, '#VALUE!');
  check(count >= 1);
  const values = table.flat();
  // Every row is as long as wrap_count, but a list that fits in one row keeps its own length.
  return build(Math.ceil(values.length / count), Math.min(count, values.length), args, (r, c) => r * count + c < values.length ? values[r * count + c] : pad);
}

/** The first and the last of these rows with a value, and one further. */
function used(rows: Table, size: number, mode: number): Span {
  const isUsed = (row: unknown[]) => !row.every(isBlank);
  const last = rows.reduce((found, row, i) => isUsed(row) ? i : found, -1);
  check(last >= 0, '#REF!');
  return [mode % 2 ? rows.findIndex(isUsed) : 0, mode > 1 ? last + 1 : size];
}

const WRAP = 'vector, wrap_count, [pad_with]';
const LIST = 'array, [ignore], [scan_by_column]';

export const arrays: Functions = {
  TAKE: ofPart('First rows or columns, or the last ones for a number below 0.', (count, size) => count < 0 ? [Math.max(0, size + count), size] : [0, Math.min(count, size)]),
  DROP: ofPart('All but the first rows or columns, or but the last ones for a number below 0.', (count, size) => count < 0 ? [0, size + count] : [count, size]),
  CHOOSEROWS: fn('array, row_num1, [row_num2], ...', 'Rows with these numbers, in this order.', chosen(false)),
  CHOOSECOLS: fn('array, col_num1, [col_num2], ...', 'Columns with these numbers, in this order.', chosen(true)),
  VSTACK: fn('array1, [array2], ...', 'Arrays below each other.', (args) => stacked(args, allTables(args))),
  HSTACK: fn('array1, [array2], ...', 'Arrays next to each other.', (args) => transpose(stacked(args, allTables(args).map(transpose)))),
  TOCOL: fn(LIST, 'All values in one column.', (args) => listed(args).map((value) => [value])),
  TOROW: fn(LIST, 'All values in one row.', (args) => [listed(args)]),
  WRAPROWS: fn(WRAP, 'List in rows of a number of values.', wrapped),
  WRAPCOLS: fn(WRAP, 'List in columns of a number of values.', (args) => transpose(wrapped(args))),
  EXPAND: fn('array, rows, [columns], [pad_with]', 'Array with rows and columns added up to a size.', (args) => {
    const table = tableOf(args, 0), rows = args.whole(1, table.length), cols = args.whole(2, widthOf(table)), pad = padding(args, 3);
    check(rows >= table.length && cols >= widthOf(table), '#VALUE!');
    return build(rows, cols, args, (r, c) => r < table.length && c < widthOf(table) ? table[r]?.[c] : pad);
  }),
  TRIMRANGE: ofCells('range, [trim_rows], [trim_cols]', 'Range without the empty rows and columns around its values.', (args) => {
    const { values, rows, cols } = args.table(0), modes = [args.whole(1, 3), args.whole(2, 3)] as const;
    check(modes.every((mode) => mode >= 0 && mode <= 3), '#VALUE!');
    return part(args, used(values, rows, modes[0]), used(transpose(values), cols, modes[1]));
  }),
};
