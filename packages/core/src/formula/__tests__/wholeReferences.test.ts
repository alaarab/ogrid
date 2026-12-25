import { FormulaEngine } from '../formulaEngine';
import { adjustFormulaReferences, shiftFormulaReferences } from '../referenceRewriter';
import { FormulaError, type IGridDataAccessor } from '../types';
import { extractFormulaReferences } from '../../utils/formulaBarHelpers';

const accessorOf = (data: unknown[][]): IGridDataAccessor => ({
  getCellValue: (col, row) => data[row]?.[col], getRowCount: () => data.length, getColumnCount: () => 8,
});

function grid(data: unknown[][] = [[1, 'a', 10], [2, 'b', 20], [2, 'c', 30]]) {
  const accessor = accessorOf(data);
  const engine = new FormulaEngine({ namedRanges: { Amounts: 'Prices!C:C' } });
  engine.registerSheet('Prices', accessorOf([['x', 1, 100], ['y', 2, 200], ['z', 3, 300], ['z', 4, 400]]));
  const calc = (formula: string, col = 6, row = 0) => {
    engine.setFormula(col, row, formula, accessor);
    const value = engine.getValue(col, row);
    return value instanceof FormulaError ? value.type : value;
  };
  return { data, accessor, engine, calc };
}

describe('whole columns and rows', () => {
  it.each([
    ['=SUM(A:A)', 5],
    ['=SUM($A:$C)', 65],
    ['=SUM(C:A)', 65],
    ['=SUM(1:2)', 33],
    ['=SUM($2:$2)', 22],
    ['=SUM(Prices!C:C)', 1000],
    ["=SUM('prices'!b:b)", 10],
    ['=SUM(Amounts)', 1000],
    ['=SUM(INDIRECT("Prices!C:C"))', 1000],
    ['=VLOOKUP(2,A:C,3,FALSE)', 20],
    ['=INDEX(C:C,MATCH("c",B:B,0))', 30],
    ['=XLOOKUP("y",Prices!A:A,Prices!C:C)', 200],
    ['=SUMIFS(C:C,A:A,2,B:B,"c")', 30],
    ['=SUMPRODUCT((A:A=2)*(C:C))', 50],
    ['=COUNTIF(Prices!A:A,"z")', 2],
    ['=ROWS(A:A)', 1048576],
    ['=COLUMNS(2:3)', 16384],
    ['=COUNTBLANK(A:A)', 1048573],
    ['=1:1048577', '#ERROR!'],
    ['=SUM(A:XFE)', '#ERROR!'],
  ])('%s', (formula, expected) => {
    expect(grid().calc(formula, 6, 20)).toBe(expected as never);
  });

  it('follow edits and find circles', () => {
    const { data, accessor, engine, calc } = grid();
    calc('=SUM(A:A)');
    (data[1] as unknown[])[0] = 50;
    engine.onCellChanged(0, 1, accessor);
    expect(engine.getValue(6, 0)).toBe(53);
    expect(calc('=SUM(A:A)', 0, 9)).toBe('#CIRC!');
  });

  it.each([
    ['=SUM(A:B)', 'col', 1, 1, '=SUM(A:C)'],
    ['=SUM($B:B)+D1', 'col', 0, 2, '=SUM($D:D)+F1'],
    ['=SUM(A:C)', 'col', 1, -1, '=SUM(A:B)'],
    ['=SUM(B:B)', 'col', 1, -1, '=SUM(#REF!)'],
    ['=SUM(A:B)', 'row', 0, 5, '=SUM(A:B)'],
    ['=SUM(2:4)', 'row', 2, 3, '=SUM(2:7)'],
    ['=SUM(Prices!A:B)', 'col', 0, 1, '=SUM(Prices!A:B)'],
  ] as const)('%s after a change of %s %d by %d', (formula, axis, at, count, expected) => {
    expect(shiftFormulaReferences(formula, axis, at, count)).toBe(expected);
  });

  it('move when they are copied, but for their absolute ends', () => {
    expect(adjustFormulaReferences('=SUM(A:$B)&SUM($1:2)&Prices!C:C', 2, 3)).toBe('=SUM(C:$B)&SUM($1:5)&Prices!E:E');
    expect(adjustFormulaReferences('=SUM(A:B)', -1, 0)).toBe('=SUM(#REF!)');
  });

  it('are among the references the formula bar marks', () => {
    expect(extractFormulaReferences('=SUM(B:C)+Prices!A:A+A1').map(({ type, col, endCol, row }) => [type, col, endCol, row])).toEqual([['range', 1, 2, 0], ['cell', 0, undefined, 0]]);
  });
});

describe('sheet names', () => {
  it('are the same in any case, also when the sheet comes later', () => {
    const { accessor, engine, calc } = grid();
    expect(calc('=PRICES!A1&prices!a2')).toBe('xy');
    expect(calc('=later!A1')).toBe('#REF!');
    engine.registerSheet('Later', accessorOf([[7]]));
    engine.onSheetChanged('Later', accessor);
    expect(engine.getValue(6, 0)).toBe(7);
  });
});

describe('array constants', () => {
  it.each([
    ['=SUM({1,2;3,-4})', 2],
    ['=INDEX({"a","b";"c",TRUE},2,2)', true],
    ['=VLOOKUP(2,{1,"one";2,"two"},2,FALSE)', 'two'],
    ['=SUMPRODUCT({1,2,3}*{1;1;1})', 18],
    ['=SUM(COUNTIF(B:B,{"a","c"}))', 2],
    ['=MATCH(2,{1,2,3},0)', 2],
    ['=SUM(LARGE(C:C,{1,2}))', 50],
    ['={1,2;3}', '#ERROR!'],
    ['={A1}', '#ERROR!'],
    ['={1,}', '#ERROR!'],
    ['={}', '#ERROR!'],
    ['={-"a"}', '#ERROR!'],
  ])('%s', (formula, expected) => {
    expect(grid().calc(formula, 6, 20)).toBe(expected as never);
  });
});
