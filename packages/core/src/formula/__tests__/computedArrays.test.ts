import { describe, expect, it } from 'bun:test';
import { FormulaEngine } from '../formulaEngine';
import type { IGridDataAccessor } from '../types';

const accessorOf = (data: unknown[][]): IGridDataAccessor => ({
  getCellValue: (col, row) => data[row]?.[col],
  getRowCount: () => data.length,
  getColumnCount: () => data[0]?.length ?? 0,
});

// A: region, B: quantity, C: price
const data = [['North', 1, 10], ['South', 2, 20], ['North', 3, 30], ['East', 4, 40]];

function evaluate(formula: string): unknown {
  const accessor = accessorOf(data);
  const engine = new FormulaEngine({ namedRanges: { Quantity: 'B1:B4' } });
  engine.registerSheet('Rates', accessorOf([[0.5, 5], [0.25, 6]]));
  engine.registerSheet('Price list', accessorOf([[7]]));
  engine.setFormula(6, 0, formula, accessor);
  const value = engine.getValue(6, 0);
  return typeof value === 'object' && value !== null ? String(value) : value;
}

describe('functions given a computed array', () => {
  const cases: [string, unknown][] = [
    ['=SUMPRODUCT((A1:A4="North")*B1:B4)', 4],
    ['=SUMPRODUCT(--(A1:A4="North"),B1:B4,C1:C4)', 100],
    ['=SUMPRODUCT(B1:B4,C1:C4)', 300],
    ['=TEXTJOIN(", ",TRUE,B1:B4*2)', '2, 4, 6, 8'],
    ['=TEXTJOIN("-",TRUE,UNIQUE(A1:A4))', 'North-South-East'],
    ['=INDEX(B1:B4*C1:C4,3)', 90],
    ['=INDEX(TRANSPOSE(B1:C2),2,1)', 10],
    ['=XLOOKUP(90,B1:B4*C1:C4,A1:A4)', 'North'],
    ['=XLOOKUP(2,B1:B4,C1:C4/10)', 2],
    ['=MATCH(1,(A1:A4="North")*(B1:B4>1),0)', 3],
    ['=INDEX(C1:C4,MATCH(1,(A1:A4="North")*(B1:B4>1),0))', 30],
  ];
  it.each(cases)('%s', (formula, expected) => {
    expect(evaluate(formula)).toBe(expected);
  });

  it('pass on an error inside the array', () => {
    expect(evaluate('=SUMPRODUCT(B1:B4/0)')).toContain('#DIV/0!');
    expect(evaluate('=TEXTJOIN(",",TRUE,B1:B4/0)')).toContain('#DIV/0!');
  });
});

describe('INDIRECT and OFFSET', () => {
  const cases: [string, unknown][] = [
    ['=INDIRECT("Rates!A2")', 0.25],
    ['=SUM(INDIRECT("Rates!B1:B2"))', 11],
    ['=INDIRECT("\'Price list\'!A1")', 7],
    ['=SUM(INDIRECT("quantity"))', 10],
    ['=SUM(OFFSET(B1:B2,2,0))', 7],
    ['=SUM(OFFSET(B1:C2,2,0,1))', 33],
    ['=OFFSET(B1,1,1)', 20],
  ];
  it.each(cases)('%s', (formula, expected) => {
    expect(evaluate(formula)).toBe(expected);
  });

  it('INDIRECT still refuses text that is not a reference', () => {
    for (const text of ['nope', '1+1', 'SUM(A1:A2)', 'Missing!A1']) expect(evaluate(`=INDIRECT("${text}")`)).toMatch(/#(REF|NAME)[!?]/);
  });
});
