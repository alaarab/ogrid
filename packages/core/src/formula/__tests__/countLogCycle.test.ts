import { describe, expect, it } from 'bun:test';
import { FormulaEngine } from '../formulaEngine';
import type { IGridDataAccessor } from '../types';

function setup(data: unknown[][]) {
  const accessor: IGridDataAccessor = {
    getCellValue: (col, row) => data[row]?.[col],
    getRowCount: () => 10,
    getColumnCount: () => 8,
  };
  const engine = new FormulaEngine();
  return { engine, accessor, value: (formula: string) => { engine.setFormula(7, 9, formula, accessor); return engine.getValue(7, 9); } };
}

describe('COUNT and COUNTA', () => {
  it('count the cells Excel counts, with booleans and errors in the range', () => {
    const { engine, accessor, value } = setup([[1], [true], ['x'], [null], [2]]);
    engine.setFormula(0, 5, '=1/0', accessor);
    expect(value('=COUNT(A1:A6)')).toBe(2);
    expect(value('=COUNTA(A1:A6)')).toBe(5);
  });
});

describe('LOG', () => {
  it('is exact for whole powers', () => {
    const { value } = setup([]);
    expect(value('=INT(LOG(1000))')).toBe(3);
    expect(value('=LOG(125,5)')).toBe(3);
    expect(value('=LOG(0.001)')).toBe(-3);
    expect(value('=LOG(50)')).toBeCloseTo(1.69897, 5);
  });
});

describe('closing a cycle', () => {
  it('recalculates INDIRECT and OFFSET formulas that read the cell', () => {
    const { engine, accessor } = setup([[1]]);
    engine.setFormula(1, 0, '=A1', accessor);
    engine.setFormula(2, 0, '=INDIRECT("B1")', accessor);
    engine.setFormula(3, 0, '=OFFSET(A1,0,1)', accessor);
    expect([engine.getValue(2, 0), engine.getValue(3, 0)]).toEqual([1, 1]);
    engine.setFormula(1, 0, '=B1', accessor);
    expect(String(engine.getValue(2, 0))).toContain('#CIRC!');
    expect(String(engine.getValue(3, 0))).toContain('#CIRC!');
  });
});
