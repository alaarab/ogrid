import { Args, orThrow, type ITable } from '../arguments';
import { formatAddress } from '../cellAddressUtils';
import { serialValue, toNumber, toText } from '../evaluator';
import { meets, parseCriterion } from '../functions/stats';
import { parse } from '../parser';
import { adjustFormulaReferences, replaceReferences } from '../referenceRewriter';
import { tokenize } from '../tokenizer';
import { FormulaError, type IEvaluator, type IFormulaFunction } from '../types';
import { check, fn, isBlank, mean, sum, type Functions } from './shared';
import { variance } from './statistics';

type Condition = (record: unknown[], index: number) => boolean;

/** The column that a name in the first row, or a number from 1, stands for. */
function columnOf(headers: unknown[], field: unknown): number {
  if (typeof field !== 'string') return Math.trunc(orThrow(toNumber(field))) - 1;
  const name = field.trim().toLowerCase();
  return headers.findIndex((header) => !(header instanceof FormulaError) && toText(header).trim().toLowerCase() === name);
}

/** A criterion under the name of a field. */
function fieldCondition(args: Args, column: number, raw: unknown): Condition {
  const value = raw instanceof FormulaError ? `=${raw.type}` : serialValue(raw);
  if (value === '') return (record) => typeof record[column] === 'string';
  // Text without an operator is how the cell starts.
  const isStart = typeof value === 'string' && !/^([<>=]|true$|false$)/i.test(value) && typeof toNumber(value) !== 'number';
  const criterion = parseCriterion(isStart ? `${value}*` : value);
  return (record) => meets(record[column], criterion, args.context);
}

/** A criterion under any other name is a formula for the first record. It moves down for the others, and may use the names of fields. */
function formulaCondition(args: Args, evaluator: IEvaluator, { values: [headers = []], area }: ITable, formula: string, sheet: string | undefined): Condition {
  return (_record, index) => {
    const names = new Map(area && headers.flatMap((header, i) => typeof header === 'string'
      ? [[header.toUpperCase(), formatAddress({ ...area.start, col: area.start.col + i, row: area.start.row + 1 + index })]] : []));
    const moved = replaceReferences(adjustFormulaReferences(formula, 0, index, { names }), (reference) => sheet && !reference.sheet ? { ...reference, sheet } : reference, { names });
    const value = evaluator.evaluate(parse(tokenize(moved.replace(/^=/, '')), { names }), args.context);
    return value === true || (typeof value === 'number' && value !== 0);
  };
}

/** What the field holds in the records that meet all criteria of at least one row. Without a field: the records themselves. */
function select(args: Args, evaluator: IEvaluator): unknown[] {
  const database = args.table(0), criteria = args.table(2);
  const [headers = [], ...records] = database.values;
  const [names = [], ...rows] = criteria.values;
  check(criteria.rows > 1, '#VALUE!');
  const column = args.given(1) ? columnOf(headers, args.value(1)) : -1;
  check(!args.given(1) || (column >= 0 && column < headers.length), '#VALUE!');
  const either = rows.map((row, r) => row.flatMap((value, c): Condition[] => {
    if (isBlank(value)) return [];
    const at = isBlank(names[c]) ? -1 : columnOf(headers, toText(orThrow(names[c])));
    if (at >= 0) return [fieldCondition(args, at, value)];
    const start = criteria.area?.start;
    const formula = start && args.context.getCellFormula?.({ ...start, col: start.col + c, row: start.row + 1 + r });
    check(formula !== undefined, '#VALUE!');
    return [formulaCondition(args, evaluator, database, formula, start?.sheet)];
  }));
  return records
    .filter((record, i) => !either.length || either.some((conditions) => conditions.every((isMet) => isMet(record, i))))
    .map((record) => column < 0 ? record : record[column]);
}

function ofRecords(description: string, calculate: (values: unknown[], hasField: boolean) => unknown): IFormulaFunction {
  return {
    ...fn('database, field, criteria', `${description} in the records that meet the criteria.`, () => undefined, [1]),
    evaluate: (nodes, context, evaluator) => {
      const args = new Args(nodes, context, evaluator);
      return calculate(select(args, evaluator), args.given(1));
    },
  };
}

const ofNumbers = (description: string, calculate: (numbers: number[]) => number) => ofRecords(description, (values, hasField) => {
  check(hasField, '#VALUE!');
  return calculate(values.map((value) => orThrow(serialValue(value))).filter((value) => typeof value === 'number'));
});
/** 0 when there are no numbers. */
const ofSome = (description: string, combine: (a: number, b: number) => number) => ofNumbers(description, (numbers) => numbers.length ? numbers.reduce((a, b) => combine(a, b)) : 0);

export const database: Functions = {
  DSUM: ofNumbers('Sum of a field', sum),
  DAVERAGE: ofNumbers('Average of a field', mean),
  DCOUNT: ofRecords('Counts the numbers of a field', (values, hasField) => values.filter((value) => !hasField || typeof serialValue(value) === 'number').length),
  DCOUNTA: ofRecords("Counts the cells of a field that aren't empty", (values) => values.filter((value) => !isBlank(value)).length),
  DGET: ofRecords('The one value of a field', (values, hasField) => {
    const found = hasField ? values.filter((value) => !isBlank(value) && value !== '') : [];
    check(found.length > 0, '#VALUE!');
    check(found.length === 1);
    return found[0];
  }),
  DMAX: ofSome('Largest number of a field', Math.max),
  DMIN: ofSome('Smallest number of a field', Math.min),
  DPRODUCT: ofSome('Product of a field', (a, b) => a * b),
  DVAR: ofNumbers('Variance of a field, as of a sample,', (numbers) => variance(numbers, true)),
  DVARP: ofNumbers('Variance of a field, as of a population,', (numbers) => variance(numbers, false)),
  DSTDEV: ofNumbers('Standard deviation of a field, as of a sample,', (numbers) => Math.sqrt(variance(numbers, true))),
  DSTDEVP: ofNumbers('Standard deviation of a field, as of a population,', (numbers) => Math.sqrt(variance(numbers, false))),
};
