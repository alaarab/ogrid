/** Formulas of files from before Excel had formulas that spill. */
import { describe, expect, test } from 'bun:test';
import { addImplicitIntersections, createBuiltInFunctions, FormulaEngine, type IGridDataAccessor, withoutIntersections } from '../index';

const functions = createBuiltInFunctions();
const names = new Map([['LIST', 'A1:A9'], ['RATE', 'B1'], ['TOTAL', 'SUM(A1:A9)'], ['TWICE', 'A1:A9*2']]);
const tables = [{ name: 'Sales', start: { col: 0, row: 0 }, end: { col: 1, row: 9 }, columns: ['Item', 'Net'] }];
const shown = (formula: string) => addImplicitIntersections(formula, { functions: (name) => functions.get(name), names, tables, cell: { col: 1, row: 3, absCol: false, absRow: false } });

describe('a plain formula of a file', () => {
  test.each([
    // One value is wanted.
    ['=A:A&"/"&B:B', '=@A:A&"/"&@B:B'],
    ['=-(A1:A9)*2%', '=-@(A1:A9)*2%'],
    ['=ABS(A1:A9)', '=ABS(@A1:A9)'],
    ['=SUM(A1:A9*B1:B9)', '=SUM(@A1:A9*@B1:B9)'],
    ['=IF(A1:A9>2,B1:B9,C1)', '=IF(@A1:A9>2,@B1:B9,C1)'],
    ['=VLOOKUP(A1:A9,B1:C9,2,FALSE)', '=VLOOKUP(@A1:A9,B1:C9,2,FALSE)'],
    ['=MATCH(1,(A1:A9=1)*(B1:B9=2),0)', '=MATCH(1,(@A1:A9=1)*(@B1:B9=2),0)'],
    ['=SUMPRODUCT(IF(A1:A9>2,B1:B9))', '=SUMPRODUCT(IF(@A1:A9>2,B1:B9))'],
    ['="a:b"&\'x y\'!A1:A3', '="a:b"&@\'x y\'!A1:A3'],
    // These can come to several cells.
    ['=INDEX(A1:B9,2,0)', '=@INDEX(A1:B9,2,0)'],
    ['=OFFSET(A1,1,1)+1', '=@OFFSET(A1,1,1)+1'],
    ['=TRANSPOSE(A1:A9)', '=@TRANSPOSE(A1:A9)'],
    ['=ROW(A1:A9)', '=@ROW(A1:A9)'],
    ['=A1#*2', '=@A1#*2'],
    ['=A1:INDEX(A:A,3)', '=@A1:INDEX(A:A,3)'],
    // Names and tables.
    ['=List+Rate', '=@List+Rate'],
    ['=Total*Twice', '=Total*@Twice'],
    ['=Sales[Net]*2', '=@Sales[Net]*2'],
  ])('%s is %s', (inFile, inGrid) => {
    expect(shown(inFile)).toBe(inGrid);
    expect(withoutIntersections(inGrid)).toBe(inFile);
    expect(shown(inGrid)).toBe(inGrid);
  });

  test.each([
    '=SUM(A1:A9)', '=SUM(List,Sales[Net])', '=A1+B1', '=SUM(INDEX(A1:B9,0,1))', '=SUMPRODUCT((A1:A9>5)*ABS(B1:B9))', '=LOOKUP(2,1/(A1:A9<>""),B1:B9)',
    '=MATCH(1,INDEX((A1:A9=1)*(B1:B9=2),0),0)', '=AGGREGATE(15,6,A1:A9/(B1:B9>1),1)', '=IF(A1,SUM(A1:A9),0)', '=SUM(IF(A1,B1:B9,C1:C9))', '=ROW(A1)', '=COUNTIF(A:A,">2")',
    '=Sales[@Net]*2', '=XLOOKUP(A1,A1:A9,B1:B9)', '=SOMETHING(A1:A9*2)', '=T(A1:A9)', '=SUM(', '="@A1:A9"', '=SUM(A1:A9*{1,2})'.replace('A1:A9', 'A1'),
  ])('%s says all there is to say', (formula) => { expect(shown(formula)).toBe(formula); });

  test('XLOOKUP gets one when it answers with a whole row', () => {
    expect(shown('=XLOOKUP(A1,A1:A9,B1:C9)')).toBe('=@XLOOKUP(A1,A1:A9,B1:C9)');
  });
  test('the @ of a table stays when the others go', () => {
    expect(withoutIntersections('=@A:A+Sales[@Net]&"@"')).toBe('=A:A+Sales[@Net]&"@"');
  });
});

test('@ takes the cell in the row of the formula, before a percent sign too', () => {
  const engine = new FormulaEngine();
  const data: IGridDataAccessor = { getCellValue: (col, row) => col === 0 && row < 3 ? (row + 1) * 100 : null, getRowCount: () => 5, getColumnCount: () => 3 };
  const at = (formula: string, row: number) => { engine.setFormula(1, row, formula, data); const value = engine.getValue(1, row); return (value as { type?: string } | null)?.type ?? value; };
  expect(at('=@A1:A3%', 1)).toBe(2);
  expect(at('=@A:A&"x"', 2)).toBe('300x');
  expect(at('=@A1:A3', 4)).toBe('#VALUE!');
});
