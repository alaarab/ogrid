import { describe, expect, it } from 'bun:test';
import { FormulaEngine } from '../formulaEngine';
import type { IGridDataAccessor } from '../types';

const date = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** A: dates, B: numbers. A1 is 2024-01-10, serial 45301. */
const data: unknown[][] = [
  [date('2024-01-10'), 10],
  [date('2024-01-20'), 20],
  [date('2024-01-30'), 30],
];

function evaluate(formula: string): unknown {
  const accessor: IGridDataAccessor = {
    getCellValue: (col, row) => data[row]?.[col],
    getRowCount: () => data.length,
    getColumnCount: () => 2,
  };
  const engine = new FormulaEngine();
  engine.setFormula(5, 0, formula, accessor);
  return engine.getValue(5, 0);
}

describe('formulas over cells holding Date values', () => {
  const cases: [string, unknown][] = [
    ['=ISNUMBER(A1)', true],
    ['=MATCH(A2,A1:A3,0)', 2],
    ['=MATCH(DATE(2024,1,25),A1:A3,1)', 2],
    ['=VLOOKUP(A2,A1:B3,2,FALSE)', 20],
    ['=VLOOKUP(DATE(2024,1,25),A1:B3,2,TRUE)', 20],
    ['=XLOOKUP(DATE(2024,1,30),A1:A3,B1:B3)', 30],
    ['=XLOOKUP(DATE(2024,1,25),A1:A3,B1:B3,0,-1)', 20],
    ['=XLOOKUP(DATE(2024,1,25),A1:A3,B1:B3,0,1)', 30],
    ['=COUNTIF(A1:A3,A2)', 1],
    ['=MAXIFS(A1:A3,B1:B3,"<30")-DATE(2024,1,20)', 0],
    ['=AVERAGEIF(B1:B3,">0",A1:A3)-DATE(2024,1,20)', 0],
    ['=LARGE(A1:A3,1)-DATE(2024,1,30)', 0],
    ['=SMALL(A1:A3,1)-DATE(2024,1,10)', 0],
    ['=RANK(A3,A1:A3)', 1],
    ['=STDEV(A1:A3)', 10],
    ['=SUMPRODUCT(A1:A1,B1:B1)', 453010],
  ];
  for (const [formula, expected] of cases) {
    it(formula, () => expect(evaluate(formula)).toBe(expected as never));
  }

  it('a lookup that returns a date still returns a Date', () => {
    expect(evaluate('=XLOOKUP(20,B1:B3,A1:A3)')).toEqual(date('2024-01-20'));
  });
});
