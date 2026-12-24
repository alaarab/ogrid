import { describe, expect, it } from 'bun:test';
import { FormulaEngine } from '../formulaEngine';
import type { IGridDataAccessor } from '../types';

/** A holds numbers, B doubles them, C is a running total of B. */
function setup() {
  const data: unknown[][] = [[1], [2], [3]];
  const accessor: IGridDataAccessor = {
    getCellValue: (col, row) => data[row]?.[col],
    getRowCount: () => data.length,
    getColumnCount: () => 4,
  };
  const engine = new FormulaEngine();
  engine.loadFormulas(
    data.flatMap((_, row) => [
      { col: 1, row, formula: `=A${row + 1}*2` },
      { col: 2, row, formula: `=SUM(B$1:B${row + 1})` },
    ]),
    accessor
  );
  const totals = () => data.map((_, row) => engine.getValue(2, row));
  return { data, accessor, engine, totals };
}

describe('ranges over formula cells', () => {
  it('follow an edit, a replaced formula and a removed formula', () => {
    const { data, accessor, engine, totals } = setup();
    expect(totals()).toEqual([2, 6, 12]);
    data[0] = [10];
    engine.onCellChanged(0, 0, accessor);
    expect(totals()).toEqual([20, 24, 30]);
    engine.setFormula(1, 1, '=100', accessor);
    expect(totals()).toEqual([20, 120, 126]);
    engine.setFormula(1, 1, null, accessor);
    expect(totals()).toEqual([20, 20, 26]);
  });

  it('skip blank text and FALSE, and pass errors on', () => {
    const { accessor, engine } = setup();
    engine.setFormula(1, 0, '=""', accessor);
    engine.setFormula(1, 1, '=FALSE', accessor);
    expect(engine.getValue(2, 2)).toBe(6);
    engine.setFormula(1, 0, '=1/0', accessor);
    expect(String(engine.getValue(2, 2))).toBe('#DIV/0!');
  });
});
