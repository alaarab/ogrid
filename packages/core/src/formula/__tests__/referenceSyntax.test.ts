import { FormulaEngine } from '../formulaEngine';
import { FormulaError, type IFormulaEngineConfig, type IFormulaTable, type IGridDataAccessor } from '../types';

const sheet = (rows: unknown[][]): IGridDataAccessor => ({
  getCellValue: (col, row) => rows[row]?.[col],
  getRowCount: () => rows.length,
  getColumnCount: () => Math.max(0, ...rows.map((row) => row.length)),
});
const plain = (value: unknown) => value instanceof FormulaError ? value.type : value;

const SALES: IFormulaTable = { name: 'Sales', sheet: 'Data', start: { col: 0, row: 0 }, end: { col: 2, row: 4 }, columns: ['Region', 'Net [€]', '#Units'], totalsRow: true };
const DATA = [['Region', 'Net [€]', '#Units'], ['North', 10, 1], ['South', 20, 2], ['West', 30, 3], ['Total', 60, null]];

/** An engine with the sheets Data, Other and Über; formulas are on Data unless `at` says otherwise. */
function calculate(formula: string, config: IFormulaEngineConfig = {}, at: { sheet: string; col: number; row: number } = { sheet: 'Data', col: 20, row: 2 }): unknown {
  const engine = new FormulaEngine({ tables: [SALES], ...config });
  engine.registerSheet('Data', sheet(DATA));
  engine.registerSheet('Other', sheet([[1, 2], [3, 4], [5, 6]]));
  engine.registerSheet('Über', sheet([[100, 200], [300, 400]]));
  engine.update([{ ...at, formula }]);
  return plain(engine.getValue(at.col, at.row, at.sheet));
}

describe('names', () => {
  it.each(['Umsätze', 'HSI\\10_1', 'what?', 'Rate.2024', '売上', '_x', 'a.b.1'])('can be %s', (name) => {
    expect(calculate(`=${name}*2`, { namedRanges: { [name]: 'Other!$B$2' } })).toBe(8);
  });
  it('can have letters of any language for a sheet', () => {
    expect(calculate('=Über!A1+SUM(Über!A:A)')).toBe(500);
  });
  it('can stand for several ranges', () => {
    expect(calculate('=SUM(Both)', { namedRanges: { Both: 'Other!$A$1:$A$2,Other!$B$3' } })).toBe(10);
  });
  it('is the data of a table too', () => {
    expect(calculate('=ROWS(sales)&COLUMNS(Sales)')).toBe('33');
  });
});

describe('tables', () => {
  it.each([
    ["=SUM(Sales[Net '[€']])", 60],
    ["=SUM(Sales[['#Units]])", 6],
    ["=SUM(sales[[net '[€']]:['#units]])", 66],
    ["=Sales[[#Totals],[Net '[€']]]", 60],
    ["=SUM(Sales[[#Data],[#Totals],[Net '[€']]])", 120],
    ['=COUNTA(Sales[#All])', 14],
    ['=Sales[[#Headers],[Region]]', 'Region'],
    ['=COUNTA(Sales[])', 9],
    ["=Sales[@Region]&Sales[[#This Row],[Net '[€']]]", 'South20'],
    ["=SUM(Sales[@[Net '[€']]:['#Units]])", 22],
    ['=SUM(Sales[@])', 22],
    ['=Sales[Nothing]', '#REF!'],
    ['=SUM(Stock[Region])', '#NAME?'],
    ['=SUM(INDIRECT("Sales[\'#Units]"))', 6],
  ])('%s is %p', (formula, expected) => {
    expect(calculate(formula)).toBe(expected);
  });
  it('needs no name for the table that the cell is in', () => {
    expect(calculate("=[@Region]&SUM(['#Units])", {}, { sheet: 'Data', col: 1, row: 1 })).toBe('North6');
    expect(calculate('=[@Region]')).toBe('#NAME?');
  });
  it('has no own row for a cell beside the header, or without totals', () => {
    expect(calculate('=Sales[@Region]', {}, { sheet: 'Data', col: 9, row: 0 })).toBe('#REF!');
    expect(calculate('=Sales[#Totals]', { tables: [{ ...SALES, totalsRow: false }] })).toBe('#REF!');
  });
  it('follows changes in the column', () => {
    const rows = DATA.map((row) => [...row]);
    const engine = new FormulaEngine({ tables: [{ ...SALES, sheet: undefined }] });
    engine.setFormula(5, 0, "=SUM(Sales[Net '[€']])", sheet(rows));
    (rows[1] as unknown[])[1] = 1000;
    engine.onCellChanged(1, 1, sheet(rows));
    expect(engine.getValue(5, 0)).toBe(1050);
  });
});

describe('several references', () => {
  it.each([
    ['=SUM(Data:Über!B2)', 414],
    ["=SUM('Data:Über'!B2:B2)", 414],
    ['=COUNT(Über:Other!A1:B2)', 8],
    ['=MAX(Other:Über!A:B)', 400],
    ['=SUM(Data:Nowhere!B2)', '#NAME?'],
    ['=Other:Über!A1', '#VALUE!'],
    ['=SUM((Other!A1,Other!B2:B3))', 11],
    ['=LARGE((Other!A1:A3,Über!A1),2)', 5],
    ['=(Other!A1,Other!B2)', '#VALUE!'],
  ])('%s is %p', (formula, expected) => {
    expect(calculate(formula)).toBe(expected);
  });
  it('follows changes on every sheet of a span', () => {
    const rows = [[1]];
    const engine = new FormulaEngine();
    engine.registerSheet('Jan', sheet([[10]]));
    engine.registerSheet('Feb', sheet(rows));
    engine.registerSheet('Mar', sheet([[100]]));
    engine.update([{ col: 3, row: 3, formula: '=SUM(Jan:Mar!A1)' }]);
    (rows[0] as unknown[])[0] = 5;
    engine.update([{ sheet: 'Feb', col: 0, row: 0 }]);
    expect(engine.getValue(3, 3)).toBe(115);
  });
});

describe('ranges by calculation', () => {
  it.each([
    ['=SUM(Other!A1:INDEX(Other!A:A,2))', 4],
    ['=SUM(INDEX(Other!A:A,3):Other!B1)', 21],
    ['=SUM(OFFSET(Other!A1,1,0):OFFSET(Other!A1,2,1))', 18],
    ['=SUM(Other!A1:Other!B2)', 10],
    ['=SUM(Other!B3:Start)', 21],
    ['=ROWS(Other!B3:Start)', 3],
    ['=SUM(Other!A1:Über!B2)', '#VALUE!'],
    ['=SUM(Other!A1:B2 Other!B1:B3)', 6],
    ['=Other!A1:B2 Other!B2:C9', 4],
    ['=SUM(Other!A1:A2 Other!B1:B2)', '#NULL!'],
    ['=SUM(Other!A1:B3 INDEX(Other!A1:B3,2,0))', 7],
    ['=IFERROR(#NULL!,"none")', 'none'],
  ])('%s is %p', (formula, expected) => {
    expect(calculate(formula, { namedRanges: { Start: 'Other!$A$1' } })).toBe(expected);
  });
});

describe('empty text', () => {
  it.each([
    ['=""*1', '#VALUE!'], ['=""+0', '#VALUE!'], ['=-""', '#VALUE!'], ['=SUM("",1)', '#VALUE!'], ['=IF(1,"",0)*2', '#VALUE!'], ['=""&1', '1'], ['=""=Data!Z99', true],
  ])('%s is %p', (formula, expected) => {
    expect(calculate(formula)).toBe(expected);
  });
  it('in the data is a blank cell, but from a formula it is text', () => {
    const engine = new FormulaEngine();
    engine.loadFormulas([{ col: 1, row: 0, formula: '=A1+1' }, { col: 2, row: 0, formula: '=ISBLANK(A1)' }, { col: 3, row: 0, formula: '=""' }, { col: 4, row: 0, formula: '=D1+1' }, { col: 5, row: 0, formula: '=SUM(D1,1)' }], sheet([['']]));
    expect([1, 2, 4, 5].map((col) => plain(engine.getValue(col, 0)))).toEqual([1, true, '#VALUE!', 1]);
  });
});
