import { define, type Args, type ICellArea } from '../arguments';
import { compareValues, serialValue, toNumber } from '../evaluator';
import { FormulaError, type IFormulaContext, type IFormulaFunction } from '../types';
import { cellAt, lookupKey, numberInText, positionsOf } from '../valueIndex';
import { wildcard } from '../wildcard';

export interface Criterion {
  op: '=' | '<>' | '>' | '<' | '>=' | '<=';
  value: unknown;
  /** For text, which may have wildcards. */
  match?: ReturnType<typeof wildcard>;
  /** For `=` without wildcards. */
  key?: string | number | boolean;
}
interface Condition { cells: unknown[][]; criterion: Criterion }

export function parseCriterion(raw: unknown): Criterion {
  let op: Criterion['op'] = '=';
  // A blank cell is read as 0 here.
  let value = raw ?? 0;
  if (typeof value === 'string') {
    const [, sign, text = ''] = /^(>=|<=|<>|>|<|=)?(.*)$/s.exec(value) ?? [];
    op = (sign ?? '=') as Criterion['op'];
    value = text;
    if (/^(TRUE|FALSE)$/i.test(text)) value = text.toUpperCase() === 'TRUE';
    else if (text.trim() !== '') {
      const number = toNumber(text);
      if (typeof number === 'number') value = number;
    }
  }
  const isText = typeof value === 'string' && value !== '' && (op === '=' || op === '<>');
  const hasWildcards = isText && /[*?~]/.test(value as string);
  return {
    op, value,
    match: isText ? wildcard(value as string) : undefined,
    key: op === '=' && value !== '' && !hasWildcards && !String(value).startsWith('#') ? lookupKey(value) : undefined,
  };
}

/** A criterion that is an error looks for cells with that error. */
function criterionAt(args: Args, index: number): Criterion {
  const raw = args.raw(index);
  const value = serialValue(Array.isArray(raw) ? raw[0]?.[0] : raw);
  return parseCriterion(value instanceof FormulaError ? value.type : value);
}

export function meets(raw: unknown, { op, value, match }: Criterion, context: IFormulaContext): boolean {
  context.consumeWork?.(1);
  const cell = raw instanceof FormulaError ? raw.type : serialValue(raw);
  if (raw instanceof FormulaError && op !== '=' && op !== '<>') return false;
  const isBlank = cell === null || cell === undefined || cell === '';
  if (value === '') return op === '=' ? isBlank : op === '<>' && !isBlank;
  // A blank, or a cell of another type, is not equal to the value, so "<>" matches it.
  if (isBlank) return op === '<>';
  if (match) return (typeof cell === 'string' && match(cell, false, context.consumeWork) >= 0) === (op === '=');
  if (typeof cell !== typeof value) {
    const isEqual = typeof value === 'number' && typeof cell === 'string' && numberInText(cell) === value;
    return op === '=' ? isEqual : op === '<>' && !isEqual;
  }
  const order = compareValues(cell, value);
  switch (op) {
    case '=': return order === 0;
    case '<>': return order !== 0;
    case '>': return order > 0;
    case '<': return order < 0;
    case '>=': return order >= 0;
    case '<=': return order <= 0;
  }
}

/** The pairs of range and criterion from argument `first` on, all of the same size. */
function readConditions(args: Args, first: number, shape?: ICellArea): { conditions: Condition[]; shape: ICellArea } {
  if ((args.count - first) % 2 !== 0) throw new FormulaError('#VALUE!', 'Each range needs a criterion');
  const conditions: Condition[] = [];
  for (let i = first; i < args.count; i += 2) {
    const area = args.range(i);
    shape ??= area;
    if (area.rows !== shape.rows || area.cols !== shape.cols) throw new FormulaError('#VALUE!', 'The ranges must have the same size');
    conditions.push({ cells: args.context.getRangeValues(area), criterion: criterionAt(args, i + 1) });
  }
  if (!shape) throw new FormulaError('#VALUE!', 'A range and a criterion are expected');
  return { conditions, shape };
}

/** Visits the cells of the first `rows` and `cols` that meet every condition. */
function eachMatch(conditions: Condition[], rows: number, cols: number, context: IFormulaContext, visit: (row: number, col: number) => void): void {
  let found: readonly number[] | undefined;
  let rest = conditions;
  for (const condition of conditions) {
    if (condition.criterion.key === undefined) continue;
    const positions = positionsOf(condition.cells, 'all', condition.criterion.key, context);
    if (positions && (!found || positions.length < found.length)) { found = positions; rest = conditions.filter((other) => other !== condition); }
  }
  const check = (r: number, c: number) => {
    if (rest.every(({ cells, criterion }) => meets(cells[r]?.[c], criterion, context))) visit(r, c);
  };
  if (found) {
    context.consumeWork?.(found.length);
    for (const position of found) {
      const [r, c] = cellAt(position);
      if (r < rows && c < cols) check(r, c);
    }
    return;
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) check(r, c);
}

function numbersWhere(target: ICellArea, conditions: Condition[], context: IFormulaContext): number[] {
  const cells = context.getRangeValues(target);
  const numbers: number[] = [];
  eachMatch(conditions, cells.length, cells[0]?.length ?? 0, context, (r, c) => {
    const value = serialValue(cells[r]?.[c]);
    if (value instanceof FormulaError) throw value;
    if (typeof value === 'number') numbers.push(value);
  });
  return numbers;
}

function countWhere(args: Args): number {
  const { conditions, shape } = readConditions(args, 0);
  const rows = Math.max(...conditions.map(({ cells }) => cells.length));
  const cols = Math.max(...conditions.map(({ cells }) => cells[0]?.length ?? 0));
  let count = 0;
  eachMatch(conditions, rows, cols, args.context, () => { count++; });
  // Cells beyond the data are blank.
  if (conditions.every(({ criterion }) => meets(undefined, criterion, args.context))) count += shape.rows * shape.cols - rows * cols;
  return count;
}

/** Name(range, criterion, [target]). The target starts where the argument does and is as large as the range. */
function ofOne(combine: (numbers: number[]) => unknown): IFormulaFunction {
  return define(2, 3, (args) => {
    const range = args.range(0);
    const { start } = args.given(2) ? args.range(2) : range;
    const target = { ...range, start, end: { ...start, row: start.row + range.rows - 1, col: start.col + range.cols - 1 } };
    return combine(numbersWhere(target, [{ cells: args.context.getRangeValues(range), criterion: criterionAt(args, 1) }], args.context));
  });
}

/** Name(target, range1, criterion1, ...) */
function ofMany(combine: (numbers: number[]) => unknown): IFormulaFunction {
  return define(3, -1, (args) => {
    const target = args.range(0);
    return combine(numbersWhere(target, readConditions(args, 1, target).conditions, args.context));
  });
}

const sum = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0);
const average = (numbers: number[]) => numbers.length ? sum(numbers) / numbers.length : new FormulaError('#DIV/0!', 'No numbers match');
/** 0 when nothing matches, as in Excel. */
const extreme = (pick: (a: number, b: number) => number) => (numbers: number[]) => numbers.length ? numbers.reduce((a, b) => pick(a, b)) : 0;

export function registerStatsFunctions(registry: Map<string, IFormulaFunction>): void {
  registry.set('SUMIF', ofOne(sum));
  registry.set('AVERAGEIF', ofOne(average));
  registry.set('SUMIFS', ofMany(sum));
  registry.set('AVERAGEIFS', ofMany(average));
  registry.set('MAXIFS', ofMany(extreme(Math.max)));
  registry.set('MINIFS', ofMany(extreme(Math.min)));
  registry.set('COUNTIF', define(2, 2, countWhere));
  registry.set('COUNTIFS', define(2, -1, countWhere));
}
