import { excelFunctions } from '../../excel-functions';
import { FormulaEvaluator } from '../../evaluator';
import { createBuiltInFunctions } from '../../functions';
import { parse } from '../../parser';
import { tokenize } from '../../tokenizer';
import { FormulaError, type IFormulaContext } from '../../types';

export type Case = [formula: string, expected: unknown];

const evaluator = new FormulaEvaluator(createBuiltInFunctions());
for (const [name, made] of Object.entries(excelFunctions)) evaluator.registerFunction(name, made);

/** Errors as their code, dates as ISO text, a computed array as rows. */
const plain = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(plain);
  if (value instanceof FormulaError) return value.type;
  return value instanceof Date ? value.toISOString().slice(0, 10) : value;
};

export function calculate(formula: string, cells: unknown[][] = []): unknown {
  const errors = /^#(N\/A|DIV\/0!)$/;
  const context: IFormulaContext = {
    getCellValue: ({ row, col }) => {
      const value = cells[row]?.[col];
      return typeof value === 'string' && errors.test(value) ? new FormulaError(value as '#N/A') : value;
    },
    getRangeValues: ({ start, end }) => Array.from({ length: end.row - start.row + 1 }, (_, r) =>
      Array.from({ length: end.col - start.col + 1 }, (_cell, c) => context.getCellValue({ ...start, row: start.row + r, col: start.col + c }))),
    now: () => new Date(2024, 0, 15),
  };
  return plain(evaluator.evaluate(parse(tokenize(formula)), context));
}

function expectSame(actual: unknown, expected: unknown, precision: number): void {
  if (typeof expected === 'number' && typeof actual === 'number') {
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) * precision + (expected ? 0 : 1e-14));
  } else if (Array.isArray(expected) && Array.isArray(actual)) {
    expect(actual.length).toBe(expected.length);
    expected.forEach((value, i) => { expectSame(actual[i], value, precision); });
  } else expect(actual).toEqual(expected);
}

/** One test for each case. `precision` is the largest difference, as a part of the expected number. */
export function testCases(title: string, cases: Case[], { cells, precision = 1e-11 }: { cells?: unknown[][]; precision?: number } = {}): void {
  describe(title, () => {
    it.each(cases)('%s', (formula, expected) => { expectSame(calculate(formula, cells), expected, precision); });
  });
}

/** Cases with the same result. */
export const all = (expected: unknown, formulas: string): Case[] => formulas.trim().split('\n').map((formula) => [formula.trim(), expected]);
