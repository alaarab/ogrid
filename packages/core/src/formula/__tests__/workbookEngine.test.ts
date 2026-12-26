import { describe, expect, it } from 'bun:test';
import { FormulaEngine, FormulaError, fromCellKey, type IGridDataAccessor } from '..';
import { excelFunctions } from '../excel-functions';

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
    engine.take([
      { sheet: 'One', col: 1, row: 0, formula: '=A1*2', result: 99 },
      { sheet: 'One', col: 2, row: 0, formula: '=SEQUENCE(2,1,B1)', result: [[99], [100]] },
      { sheet: 'One', col: 3, row: 0, formula: '=SUM(C1:C2)', result: 199 },
      { sheet: 'One', col: 4, row: 0, formula: '=B1+1' },
    ]);
    expect([engine.isWaiting, engine.getValue(4, 0, 'One')]).toEqual([true, undefined]);
    expect(engine.update([]).updatedCells.map(({ col }) => col)).toEqual([4]);
    expect(engine.isWaiting).toBe(false);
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
    engine.take([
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

  it('keeps unsupported results through name changes until a formula can be calculated', () => {
    const engine = new FormulaEngine();
    engine.take([
      { col: 0, row: 0, formula: '=CUBEVALUE("x")', result: 7 },
      { col: 1, row: 0, formula: '=A1+1', result: 8 },
      { col: 3, row: 0, formula: '=MissingRate*2', result: 9 },
    ]);
    const values = () => [0, 1, 3].map(col => engine.getValue(col, 0));
    engine.defineNamedRange('Rate', 'C1');
    expect(values()).toEqual([7, 8, 9]);
    engine.removeNamedRange('Rate');
    expect(values()).toEqual([7, 8, 9]);
    engine.defineNamedRange('MissingRate', 'B1');
    expect(values()).toEqual([7, 8, 16]);
  });

  it('keeps cached results of unsupported formulas when INDIRECT requests a fresh read', () => {
    const engine = new FormulaEngine();
    engine.registerSheet('One', { getCellValue: () => 1, getRowCount: () => 1, getColumnCount: () => 3 });
    engine.take([
      { sheet: 'One', col: 1, row: 0, formula: '=CUBEVALUE("x",A1)', result: 7 },
      { sheet: 'One', col: 2, row: 0, formula: '=INDIRECT("B1")' },
    ]);
    engine.update([]);
    expect([engine.getValue(1, 0, 'One'), engine.getValue(2, 0, 'One')]).toEqual([7, 7]);
  });

  it('calculates stale results anew, and keeps them where it cannot', () => {
    const engine = new FormulaEngine();
    engine.registerSheet('One', { getCellValue: (col) => col === 0 ? 1 : undefined, getRowCount: () => 1, getColumnCount: () => 1 });
    const stale = (col: number, formula: string, result: unknown) => ({ sheet: 'One', col, row: 0, formula, result, isStale: true });
    engine.take([stale(1, '=A1*2', 99), stale(2, '=CUBEVALUE(A1)', 7), stale(3, '=C1+B1', 99), stale(4, '=Gone!A1', 5)]);
    expect([1, 2, 3, 4].map((col) => engine.getValue(col, 0, 'One'))).toEqual([99, 7, 99, 5]);
    expect(engine.update([]).updatedCells.map(({ col, oldValue, newValue }) => [col, oldValue, newValue])).toEqual([[1, 99, 2], [3, 99, 9]]);
    expect([1, 2, 3, 4].map((col) => engine.getValue(col, 0, 'One'))).toEqual([2, 7, 9, 5]);
  });

  describe('takes results from before rows came or went', () => {
    /** The formulas that are calculated again, of a sheet "One" in which rows came or went at row 5. */
    const calculated = (count: number, formulas: string[], { sheet = 'One', row = 20 } = {}) => {
      const engine = new FormulaEngine({ namedRanges: { RATE: 'One!A1' }, customFunctions: { OWN: { minArgs: 0, maxArgs: 1, evaluate: () => 1 } } });
      for (const name of ['One', 'Two']) engine.registerSheet(name, { getCellValue: () => 1, getRowCount: () => 40, getColumnCount: () => 3 });
      engine.take(formulas.map((formula, i) => ({ sheet, col: 5 + 2 * i, row, formula, result: 'before' })), undefined, { sheet: 'one', axis: 'row', index: 4, count });
      engine.update([]);
      return formulas.filter((_, i) => engine.getValue(5 + 2 * i, row, sheet) !== 'before');
    };

    it('keeps those of formulas whose cells only moved', () => {
      const same = ['=A1+A9*2', '=SUM(A7:B30)', '=SUM($A$1:$A$4)', '=IF(B9>1,"x",VLOOKUP(1,A1:B4,2,0))', '=SUM(Two!A1:B10)', '=MATCH(1,1:1,0)', '=COUNTIF(A10:A12,">0")', '=1/0'];
      expect(calculated(2, same)).toEqual([]);
      expect(calculated(2, ['=ABS(One!A1:A4)', '=One!A20'], { sheet: 'Two' })).toEqual([]);
      expect(calculated(-2, ['=A1+A9*2', '=SUM(A6:B30)', '=SUM($A$1:$A$3)'])).toEqual([]);
    });

    it('calculates those that have other cells now', () => {
      const other = ['=SUM(A1:A9)', '=SUM(A:A)', '=SUM(One!A5:A6)', '=ROW()', '=ROWS(A7:A9)', '=OFFSET(A1,1,0)', '=INDIRECT("A9")', '=SUM(A1:INDEX(A7:A9,2))', '=RATE*2', '=SUM(One:Two!A1)',
        '=SUBTOTAL(9,A7:A9)', '=SUMIF(A1:A3,1,B9)', '=FORMULATEXT(A1)', '=OWN(A1)', '=LET(x,A1,x)', '=NOW()'];
      expect(calculated(2, other)).toEqual(other);
      // Rows are gone between A4 and A5, so that a range can have ended there.
      expect(calculated(-2, ['=SUM(A1:A4)', '=SUM(A5:A9)', '=ABS(A4:A4)', '=SUM(#REF!)', '=SUM(A6:A9)'])).toEqual(['=SUM(A1:A4)', '=SUM(A5:A9)', '=ABS(A4:A4)', '=SUM(#REF!)']);
    });

    it('calculates those that find the cell in their own row in a range that moved, or that did not', () => {
      expect(calculated(2, ['=ABS(Two!A15:A25)', '=ABS(Two!A15:A19)', '=ABS(Two!A1:A9)'])).toEqual(['=ABS(Two!A15:A25)', '=ABS(Two!A15:A19)']);
      expect(calculated(2, ['=ABS(One!A20:A30)', '=ABS(One!A7:A9)'], { sheet: 'Two' })).toEqual(['=ABS(One!A20:A30)']);
    });

    it('calculates what depends on one of them, and arrays', () => {
      const engine = new FormulaEngine();
      engine.registerSheet('One', { getCellValue: (col) => (col === 0 ? 1 : undefined), getRowCount: () => 9, getColumnCount: () => 4 });
      engine.take([
        { sheet: 'One', col: 1, row: 0, formula: '=SUM(A1:A9)', result: 8 }, { sheet: 'One', col: 2, row: 0, formula: '=B1*2', result: 16 },
        { sheet: 'One', col: 3, row: 0, formula: '=SEQUENCE(2)', result: [[7], [8]] }, { sheet: 'One', col: 4, row: 0, formula: '=A1', result: 5 },
      ], undefined, { sheet: 'One', axis: 'row', index: 4, count: 1 });
      engine.update([]);
      expect([1, 2, 3, 4].map((col) => engine.getValue(col, 0, 'One'))).toEqual([9, 18, 1, 5]);
    });
  });

  it('leaves a circular formula circular when INDIRECT leads to it', () => {
    const book = workbook({ One: [[1, '=IF(A2>1,B1,"x")', '=INDIRECT("B1")&A1']] });
    const values = () => [1, 2].map((col) => book.value('One', col, 0));
    expect(values()).toEqual(['#CIRC!', '#CIRC!']);
    book.set('One', 0, 0, 2);
    expect(values()).toEqual(['#CIRC!', '#CIRC!']);
    book.set('One', 1, 0, '=A1');
    expect(values()).toEqual([2, '22']);
  });

  it('says what depends on what, across sheets', () => {
    const book = workbook({ One: [[1, '=A1']], Two: [['=One!B1']] });
    expect(book.engine.getDependents(1, 0, 'One').map(({ cellKey }) => fromCellKey(cellKey))).toEqual([{ sheet: 'Two', col: 0, row: 0 }]);
    expect(book.engine.getPrecedents(0, 0, 'Two').map(({ cellKey, value }) => [fromCellKey(cellKey).col, value])).toEqual([[1, 1], [0, 1]]);
    expect(book.engine.sheetsRead?.has('One')).toBe(true);
    expect(book.engine.getAllFormulas()).toEqual([{ sheet: 'One', col: 1, row: 0, formula: '=A1' }, { sheet: 'Two', col: 0, row: 0, formula: '=One!B1' }]);
  });

  it('knows which formulas it can calculate', () => {
    const { engine } = workbook({ One: [[1]] });
    expect(['=SUM(A1)', '=LET(x,1,x)', '=one!A1', '=1/0'].map((formula) => engine.canCalculate(formula, 'One'))).toEqual([true, true, true, true]);
    expect(['=CUBEVALUE(A1)', '=Other!A1', '=SUM(Other!A:A)', '=Unknown', '=1+', '=IF(1,2,NOPE())'].map((formula) => engine.canCalculate(formula, 'One'))).toEqual(Array(6).fill(false));
  });

  it('takes names for constants and formulas, and not for themselves', () => {
    const engine = new FormulaEngine();
    engine.registerSheet('One', { getCellValue: (col, row) => [[1], [2], [3]][row]?.[col], getRowCount: () => 3, getColumnCount: () => 1 }, {
      Rate: '0.5', Total: 'SUM(One!$A:$A)', Share: 'Total*Rate', Loop: 'Loop+1', Gone: 'One!#REF!', Two: '(One!$A$1,One!$A$3)',
    });
    const names = ['Rate', 'Total', 'Share', 'Loop', 'Gone', 'Two'];
    engine.loadFormulas(names.map((name, i) => ({ sheet: 'One', col: 1 + i, row: 0, formula: `=${name}` })));
    expect(names.map((_, i) => String(engine.getValue(1 + i, 0, 'One')))).toEqual(['0.5', '6', '3', '#NAME?', '#REF!', '#VALUE!']);
    expect(names.map((name) => engine.canCalculate(name, 'One'))).toEqual([true, true, true, false, true, true]);
  });

  it('gives up on names that unfold without end', () => {
    const names = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`n_${i}`, i ? `n_${i - 1}+n_${i - 1}` : '1']));
    const engine = new FormulaEngine({ namedRanges: names });
    expect([engine.canCalculate('=n_5'), engine.canCalculate('=n_59')]).toEqual([true, false]);
  });

  it('counts days from 1904 for files that do', () => {
    const day = new Date(Date.UTC(2024, 0, 15));
    const accessor = { getCellValue: () => day, getRowCount: () => 1, getColumnCount: () => 1 };
    const results = (date1904: boolean) => {
      const engine = new FormulaEngine({ date1904 });
      const formulas = ['=A1*1', '=A1+1', '=DATE(2024,1,15)-A1', '=YEAR(43844)', '=WEEKDAY(A1)', '=TEXT(A1,"yyyy")', '="2024-01-16"-1', '=A1'];
      engine.loadFormulas(formulas.map((formula, i) => ({ col: 1 + i, row: 0, formula })), accessor);
      return formulas.map((_, i) => engine.getValue(1 + i, 0));
    };
    expect(results(true)).toEqual([43844, 43845, 0, 2024, 2, '2024', 43844, day]);
    expect(results(false)).toEqual([45306, 45307, 0, 2020, 2, '2024', 45306, day]);
  });

  it('calculates again when rows are hidden', () => {
    let hidden = -1;
    const engine = new FormulaEngine();
    engine.registerSheet('One', { getCellValue: (col, row) => col ? undefined : row + 1, getRowCount: () => 3, getColumnCount: () => 1, isRowHidden: (row) => row === hidden });
    engine.loadFormulas([{ sheet: 'One', col: 1, row: 0, formula: '=SUBTOTAL(109,A:A)' }, { sheet: 'One', col: 2, row: 0, formula: '=B1*2' }, { sheet: 'One', col: 3, row: 0, formula: '=SUM(A:A)' }]);
    hidden = 1;
    expect(engine.onRowVisibilityChanged().updatedCells.map(({ col, newValue }) => [col, newValue])).toEqual([[1, 4], [2, 8]]);
  });

  it('updates indirect subtotal references and their dependents when filtering and restoring rows', () => {
    let filtered = false;
    const engine = new FormulaEngine();
    engine.loadFormulas([
      { col: 1, row: 0, formula: '=SUBTOTAL(9,A1:A2)' },
      { col: 2, row: 0, formula: '=INDIRECT("B1")' },
      { col: 3, row: 0, formula: '=C1*2' },
    ], {
      getCellValue: (col, row) => col === 0 ? (row + 1) * 10 : undefined,
      getRowCount: () => 2, getColumnCount: () => 4,
      isRowFiltered: row => filtered && row === 1,
    });
    const values = () => [1, 2, 3].map(col => engine.getValue(col, 0));
    expect(values()).toEqual([30, 30, 60]);
    filtered = true;
    engine.onRowVisibilityChanged();
    expect(values()).toEqual([10, 10, 20]);
    filtered = false;
    engine.onRowVisibilityChanged();
    expect(values()).toEqual([30, 30, 60]);
  });

  it('charges a proposed formula only once when checking its own result', () => {
    const engine = new FormulaEngine({ limits: { maxWork: 100 } });
    const grid = { getCellValue: () => null, getRowCount: () => 1, getColumnCount: () => 1 };
    const cell = { col: 0, row: 0 };
    const value = '=SUM(SEQUENCE(60))';
    const evaluate = engine.createDetachedEvaluator(grid, { proposed: { ...cell, value } });
    expect(evaluate(value, cell, cell)).toBe(1830);
    expect(engine.getValue(0, 0)).toBeUndefined();
  });

  it('shares one work limit across the rule and all nested payment calculations', () => {
    const engine = new FormulaEngine({ customFunctions: excelFunctions, limits: { maxWork: 100 } });
    const grid = { getCellValue: () => 1, getRowCount: () => 1, getColumnCount: () => 2 };
    for (const name of ['One', 'Two']) engine.registerSheet(name, grid);
    engine.take([0, 1].map(col => ({ sheet: 'Two', col, row: 0, formula: '=CUMIPMT(0.01,200,100,1,One!A1,0)', result: -1 })));
    const cell = { col: 0, row: 0 };
    const check = (value: number, rule: string) => engine.createDetachedEvaluator(grid, { home: 'One', proposed: { ...cell, value } })(rule, cell, cell);
    expect(check(60, '=Two!A1<0')).toBe(true);
    expect(check(120, '=Two!A1<0')).toMatchObject({ type: '#VALUE!' });
    expect(check(60, '=Two!A1+Two!B1<0')).toMatchObject({ type: '#VALUE!' });
  });

  it('sees a new spill child during validation without growing the live array', () => {
    const { engine } = workbook({ One: [[1]], Two: [[null, '=SEQUENCE(One!A1)']] });
    const grid = { getCellValue: () => undefined, getRowCount: () => 0, getColumnCount: () => 0 };
    const cell = { row: 0, col: 0 };
    const evaluate = engine.createDetachedEvaluator(grid, { home: 'One', proposed: { ...cell, value: 2 } });
    expect(evaluate('=ISBLANK(Two!B2)', cell, cell)).toBe(false);
    expect(engine.getValue(1, 1, 'Two')).toBeUndefined();
  });

  it('checks proposals through formulas on another sheet without changing the workbook', () => {
    const sheets = { One: [[1]], Two: [['=One!A1*2', '=SEQUENCE(2,1,One!A1)']] };
    const { engine } = workbook(sheets);
    const grid = { getCellValue: () => undefined, getRowCount: () => 0, getColumnCount: () => 0 };
    const cell = { col: 0, row: 0 };
    for (const value of [2, 10]) {
      const evaluate = engine.createDetachedEvaluator(grid, { home: 'One', proposed: { ...cell, value } });
      expect(evaluate('=Two!A1<5', cell, cell)).toBe(value === 2);
      expect(evaluate('=SUM(Two!A1:A2)', cell, cell)).toBe(value * 2);
      expect(evaluate('=SUM(Two!B1#)', cell, cell)).toBe(value * 2 + 1);
      expect(sheets.One[0]?.[0]).toBe(1);
      expect(engine.getValue(0, 0, 'Two')).toBe(2);
      expect(engine.getValue(1, 1, 'Two')).toBe(2);
    }
  });

  it('evaluates outside of cells with the cells of a sheet around', () => {
    const book = workbook({ One: [[1]], Two: [[2, 3]] });
    const evaluate = book.engine.createDetachedEvaluator({ getCellValue: () => undefined, getRowCount: () => 0, getColumnCount: () => 0 },
      { home: 'Two', changes: [{ col: 1, row: 0, value: 30 }] });
    expect([evaluate('=A1+B1', { col: 0, row: 0 }, { col: 0, row: 0 }), evaluate('=One!A1', { col: 0, row: 0 }, { col: 0, row: 0 })]).toEqual([32, 1]);
  });

  it('finds out what is on a sheet that may not be there', () => {
    const book = workbook({ One: [['One', 'Two']], Sum: [['=SUM(SUMIF(INDIRECT("\'"&One!A1:B1&"\'!A1:B1"),">1"))', '=IF(ISREF(INDIRECT("\'"&One!B1&"\'!A1")),1,0)', '=ROWS(INDIRECT("Two!A1:A9"))', '=ISREF(INDIRECT("nothing"))']] });
    const show = () => [0, 1, 2, 3].map((col) => book.value('Sum', col, 0));
    expect(show()).toEqual(['#REF!', 0, '#REF!', false]);
    const two: IGridDataAccessor = { getCellValue: () => 5, getRowCount: () => 1, getColumnCount: () => 2 };
    book.engine.registerSheet('Two', two);
    book.engine.onSheetChanged('Two', two);
    expect(show()).toEqual([10, 1, 9, false]);
  });

  it('reads formulas again when sheets come and go', () => {
    const engine = new FormulaEngine();
    const grid: IGridDataAccessor = { getCellValue: () => undefined, getRowCount: () => 1, getColumnCount: () => 1 };
    const one = (value: number): IGridDataAccessor => ({ ...grid, getCellValue: () => value });
    const value = (col: number) => { const result = engine.getValue(col, 0); return result instanceof FormulaError ? result.type : result; };
    engine.loadFormulas([{ col: 0, row: 0, formula: '=SUM(Jan:Mar!A1)' }, { col: 1, row: 0, formula: '=Jan!Rate*2' }, { col: 2, row: 0, formula: '=A1+1' }], grid);
    expect([0, 1, 2].map(value)).toEqual(['#NAME?', '#NAME?', '#NAME?']);
    for (const [i, name] of ['Jan', 'Feb', 'Mar'].entries()) engine.registerSheet(name, one(10 ** i), i ? undefined : { Rate: 'Jan!A1' });
    engine.onSheetChanged('Jan', grid);
    expect([0, 1, 2].map(value)).toEqual([111, 2, 112]);
    engine.unregisterSheet('Feb');
    engine.onSheetChanged('Feb', grid);
    expect([0, 1, 2].map(value)).toEqual([101, 2, 102]);
    engine.registerSheet('Jan', one(3), { Rate: 'Mar!A1' });
    engine.recalcAll(grid);
    expect([0, 1, 2].map(value)).toEqual([103, 200, 104]);
  });
});
