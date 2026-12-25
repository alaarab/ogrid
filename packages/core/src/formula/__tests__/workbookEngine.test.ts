import { describe, expect, it } from 'bun:test';
import { FormulaEngine, FormulaError, fromCellKey, type IGridDataAccessor } from '..';

type Cells = Record<string, unknown[][]>;

/** Formulas of all sheets in one engine, as an Excel workbook has them. */
function workbook(sheets: Cells) {
  const engine = new FormulaEngine();
  const accessor = (name: string): IGridDataAccessor => ({
    getCellValue: (col, row) => {
      const value = sheets[name]?.[row]?.[col];
      return typeof value === 'string' && value.startsWith('=') ? engine.getValue(col, row, name) : value;
    },
    getRowCount: () => sheets[name]?.length ?? 0,
    getColumnCount: () => Math.max(0, ...(sheets[name] ?? []).map((row) => row.length)),
  });
  for (const name of Object.keys(sheets)) engine.registerSheet(name, accessor(name));
  const formulas = Object.entries(sheets).flatMap(([sheet, rows]) => rows.flatMap((cells, row) => cells.flatMap((value, col) =>
    typeof value === 'string' && value.startsWith('=') ? [{ sheet, col, row, formula: value }] : [])));
  engine.loadFormulas(formulas);
  return {
    engine,
    set(sheet: string, col: number, row: number, value: unknown) {
      const rows = sheets[sheet];
      if (rows) (rows[row] ??= [])[col] = value;
      return engine.update([{ sheet, col, row, formula: typeof value === 'string' && value.startsWith('=') ? value : null }]);
    },
    value: (sheet: string, col: number, row: number) => {
      const value = engine.getValue(col, row, sheet);
      return value instanceof FormulaError ? value.type : value;
    },
  };
}

describe('an engine with the formulas of several sheets', () => {
  it('reads a cell without a sheet from the sheet of the formula', () => {
    const book = workbook({ One: [[1, '=A1*10']], Two: [[2, '=A1*10', '=SUM(A1:B1)', '=One!B1']] });
    expect([book.value('One', 1, 0), book.value('Two', 1, 0), book.value('Two', 2, 0), book.value('Two', 3, 0)]).toEqual([10, 20, 22, 10]);
  });

  it('follows a change through formulas on other sheets, each calculated once', () => {
    const book = workbook({ One: [[1, '=Two!B1+1']], Two: [['=One!A1*2', '=A1*2']], Three: [['=SUM(One!A1:B1, Two!A1:B1)']] });
    expect(book.value('Three', 0, 0)).toBe(1 + 5 + 2 + 4);
    const { updatedCells } = book.set('One', 0, 0, 10);
    expect(updatedCells.map(({ sheet, col, newValue }) => [sheet, col, newValue])).toEqual([['Two', 0, 20], ['Two', 1, 40], ['One', 1, 41], ['Three', 0, 111]]);
  });

  it('notices a circle through several sheets, and its end', () => {
    const book = workbook({ One: [['=Two!A1', '=A1']], Two: [['=Three!A1']], Three: [['=One!A1', 7]] });
    expect(['One', 'Two', 'Three'].map((sheet) => book.value(sheet, 0, 0))).toEqual(['#CIRC!', '#CIRC!', '#CIRC!']);
    book.set('Three', 0, 0, 5);
    expect([book.value('One', 0, 0), book.value('One', 1, 0), book.value('Two', 0, 0)]).toEqual([5, 5, 5]);
  });

  it('spills on the sheet of the formula, for formulas on any sheet', () => {
    const book = workbook({ One: [['=SEQUENCE(3)']], Two: [['=SUM(One!A1:A3)', '=SUM(One!A1#)', '=One!A3', 'mine'], [], ['mine']] });
    expect([0, 1, 2].map((col) => book.value('Two', col, 0))).toEqual([6, 6, 3]);
    expect(book.engine.getSpillRange(0, 2, 'One')).toEqual({ sheet: 'One', anchorCol: 0, anchorRow: 0, endCol: 0, endRow: 2 });
    expect(book.engine.getSpillRange(0, 2, 'Two')).toBeUndefined();
    book.set('One', 0, 1, 'in the way');
    expect([book.value('One', 0, 0), book.value('Two', 2, 0)]).toEqual(['#SPILL!', undefined]);
    book.set('One', 0, 1, undefined);
    expect([book.value('One', 0, 0), book.value('Two', 2, 0)]).toEqual([1, 3]);
  });

  it('means its own sheet by INDIRECT, OFFSET, ROW and whole columns', () => {
    const book = workbook({
      One: [[1, '=INDIRECT("A2")', '=INDIRECT("R2C1",FALSE)', '=OFFSET(A1,1,0)', '=ROW()'], [2, '=SUM(A:A)']],
      Two: [[10, '=INDIRECT("A2")', '=INDIRECT("R2C1",FALSE)', '=OFFSET(A1,1,0)', '=INDIRECT("One!A2")'], [20, '=SUM(A:A)', '=SUM(One!A:A)']],
    });
    expect([1, 2, 3, 4].map((col) => book.value('One', col, 0))).toEqual([2, 2, 2, 1]);
    expect([1, 2, 3, 4].map((col) => book.value('Two', col, 0))).toEqual([20, 20, 20, 2]);
    expect([book.value('One', 1, 1), book.value('Two', 1, 1), book.value('Two', 2, 1)]).toEqual([3, 30, 3]);
  });

  it('makes a formula of a blank cell 0 when asked to', () => {
    const engine = new FormulaEngine({ blankAsZero: true });
    const blank: IGridDataAccessor = { getCellValue: () => undefined, getRowCount: () => 1, getColumnCount: () => 1 };
    engine.loadFormulas([{ col: 1, row: 0, formula: '=A1' }, { col: 2, row: 0, formula: '=A1:A2' }], blank);
    expect([engine.getValue(1, 0), engine.getValue(2, 0), engine.getValue(2, 1)]).toEqual([0, 0, 0]);
  });

  it('has names per sheet', () => {
    const engine = new FormulaEngine({ namedRanges: { Rate: 'One!A1' } });
    const cells: IGridDataAccessor = { getCellValue: (col) => col + 1, getRowCount: () => 1, getColumnCount: () => 2 };
    engine.registerSheet('One', cells);
    engine.registerSheet('Two', cells, { rate: 'One!B1' });
    engine.loadFormulas([{ sheet: 'One', col: 5, row: 0, formula: '=Rate' }, { sheet: 'Two', col: 5, row: 0, formula: '=Rate' }]);
    expect([engine.getValue(5, 0, 'one'), engine.getValue(5, 0, 'TWO')]).toEqual([1, 2]);
  });

  it('takes known results without calculating, until something they read changes', () => {
    const engine = new FormulaEngine();
    let value = 1;
    engine.registerSheet('One', { getCellValue: (col, row) => col === 0 && row === 0 ? value : undefined, getRowCount: () => 1, getColumnCount: () => 1 });
    const loaded = engine.loadFormulas([
      { sheet: 'One', col: 1, row: 0, formula: '=A1*2', result: 99 },
      { sheet: 'One', col: 2, row: 0, formula: '=SEQUENCE(2,1,B1)', result: [[99], [100]] },
      { sheet: 'One', col: 3, row: 0, formula: '=SUM(C1:C2)', result: 199 },
      { sheet: 'One', col: 4, row: 0, formula: '=B1+1' },
    ]);
    expect(loaded.updatedCells.map(({ col }) => col)).toEqual([4]);
    const row = () => [1, 2, 3, 4].map((col) => engine.getValue(col, 0, 'One'));
    expect([row(), engine.getValue(2, 1, 'One')]).toEqual([[99, 99, 199, 100], 100]);
    value = 5;
    engine.onCellsChanged([{ sheet: 'One', col: 0, row: 0 }], { getCellValue: () => undefined, getRowCount: () => 0, getColumnCount: () => 0 });
    expect([row(), engine.getValue(2, 1, 'One')]).toEqual([[10, 10, 21, 11], 11]);
  });

  it('keeps the known result of a formula it cannot calculate', () => {
    const engine = new FormulaEngine();
    let value = 1;
    engine.registerSheet('One', { getCellValue: (col) => col === 0 ? value : undefined, getRowCount: () => 1, getColumnCount: () => 1 });
    engine.loadFormulas([
      { sheet: 'One', col: 1, row: 0, formula: '=CUBEVALUE(A1)', result: 7 },
      { sheet: 'One', col: 2, row: 0, formula: '=B1+A1', result: 8 },
      { sheet: 'One', col: 3, row: 0, formula: '=CUBESET(A1)' },
    ]);
    value = 2;
    engine.update([{ sheet: 'One', col: 0, row: 0 }]);
    expect([engine.getValue(1, 0, 'One'), engine.getValue(2, 0, 'One'), String(engine.getValue(3, 0, 'One'))]).toEqual([7, 9, '#NAME?']);
    engine.update([{ sheet: 'One', col: 1, row: 0, formula: '=A1' }]);
    expect(engine.getValue(2, 0, 'One')).toBe(4);
  });

  it('says what depends on what, across sheets', () => {
    const book = workbook({ One: [[1, '=A1']], Two: [['=One!B1']] });
    expect(book.engine.getDependents(1, 0, 'One').map(({ cellKey }) => fromCellKey(cellKey))).toEqual([{ sheet: 'Two', col: 0, row: 0 }]);
    expect(book.engine.getPrecedents(0, 0, 'Two').map(({ cellKey, value }) => [fromCellKey(cellKey).col, value])).toEqual([[1, 1], [0, 1]]);
    expect(book.engine.getSheetsReadBy('Two')).toEqual(new Set(['One']));
    expect(book.engine.getAllFormulas()).toEqual([{ sheet: 'One', col: 1, row: 0, formula: '=A1' }, { sheet: 'Two', col: 0, row: 0, formula: '=One!B1' }]);
  });

  it('knows which formulas it can calculate', () => {
    const { engine } = workbook({ One: [[1]] });
    expect(['=SUM(A1)', '=LET(x,1,x)', '=one!A1', '=1/0'].map((formula) => engine.canCalculate(formula, 'One'))).toEqual([true, true, true, true]);
    expect(['=CUBEVALUE(A1)', '=Other!A1', '=SUM(Other!A:A)', '=Unknown', '=1+', '=IF(1,2,NOPE())'].map((formula) => engine.canCalculate(formula, 'One'))).toEqual(Array(6).fill(false));
  });

  it('evaluates outside of cells with the cells of a sheet around', () => {
    const book = workbook({ One: [[1]], Two: [[2, 3]] });
    const evaluate = book.engine.createDetachedEvaluator({ getCellValue: () => undefined, getRowCount: () => 0, getColumnCount: () => 0 },
      { home: 'Two', changes: [{ col: 1, row: 0, value: 30 }] });
    expect([evaluate('=A1+B1', { col: 0, row: 0 }, { col: 0, row: 0 }), evaluate('=One!A1', { col: 0, row: 0 }, { col: 0, row: 0 })]).toEqual([32, 1]);
  });
});
