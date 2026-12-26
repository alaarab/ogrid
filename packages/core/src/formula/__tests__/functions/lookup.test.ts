import { FormulaEngine } from '../../formulaEngine';
import type { IGridDataAccessor } from '../../types';
import { FormulaError } from '../../types';

// Helper to create a simple grid accessor with cell values
function createAccessor(data: Record<string, unknown> = {}): IGridDataAccessor {
  return {
    getCellValue: (col: number, row: number) => data[`${col},${row}`] ?? null,
    getRowCount: () => 100,
    getColumnCount: () => 26,
  };
}

// Helper to set a formula and get the computed value
// Uses cell D1 (col=3, row=0) to avoid overlap with table data in A1:C3
function evalFormula(formula: string, data: Record<string, unknown> = {}): unknown {
  const engine = new FormulaEngine();
  const accessor = createAccessor(data);
  engine.setFormula(3, 0, formula, accessor);
  return engine.getValue(3, 0);
}

// Table data for lookup tests:
// A1=1, B1="Apple",  C1=10
// A2=2, B2="Banana", C2=20
// A3=3, B3="Cherry", C3=30
const tableData: Record<string, unknown> = {
  '0,0': 1,   '1,0': 'Apple',  '2,0': 10,
  '0,1': 2,   '1,1': 'Banana', '2,1': 20,
  '0,2': 3,   '1,2': 'Cherry', '2,2': 30,
};

describe('Lookup functions', () => {
  it('rejects a LOOKUP that feeds a spill child back into its own array', () => {
    const engine = new FormulaEngine();
    const accessor = createAccessor({ '0,0': 1, '0,1': 2, '0,2': 3 });
    engine.setFormula(1, 1, '=SEQUENCE(2)+LOOKUP(3,A1:A3,B1)', accessor);
    engine.recalcAll(accessor);
    expect(engine.getValue(1, 1)).toMatchObject({ type: '#CIRC!' });
    expect(engine.getValue(1, 2)).toBeUndefined();
  });

  it('reads the cached extended result in a detached rule', () => {
    let calls = 0;
    const engine = new FormulaEngine({ customFunctions: { RAND: { minArgs: 0, maxArgs: 0, evaluate: () => ++calls } } });
    const accessor = createAccessor({ '0,0': 1, '0,1': 2, '0,2': 3 });
    engine.loadFormulas([{ col: 1, row: 2, formula: '=RAND()' }, { col: 2, row: 0, formula: '=B3' }], accessor);
    const cell = { col: 3, row: 0 };
    expect(engine.createDetachedEvaluator(accessor)('=LOOKUP(3,A1:A3,B1:B2)>0', cell, cell)).toBe(true);
    expect([calls, engine.getValue(1, 2), engine.getValue(2, 0)]).toEqual([1, 1, 1]);
  });

  it('detects a cycle only when LOOKUP selects its own cell beyond the result range', () => {
    const data = { '0,0': 1, '0,1': 2, '0,2': 3, '1,0': 10, '1,1': 20, '2,0': 1 };
    const engine = new FormulaEngine();
    const accessor = createAccessor(data);
    engine.setFormula(1, 2, '=LOOKUP(C1,A1:A3,B1:B2)', accessor);
    expect(engine.getValue(1, 2)).toBe(10);
    data['2,0'] = 3;
    engine.onCellChanged(2, 0, accessor);
    expect(engine.getValue(1, 2)).toMatchObject({ type: '#CIRC!' });
    data['2,0'] = 2;
    engine.onCellChanged(2, 0, accessor);
    expect(engine.getValue(1, 2)).toBe(20);
  });

  it('reads a calculated extension before its dependents even when they are loaded first', () => {
    const engine = new FormulaEngine();
    const data = { '0,0': 1, '0,1': 2, '0,2': 3, '1,0': 10, '2,0': 10 };
    const accessor = createAccessor(data);
    engine.loadFormulas([
      { col: 3, row: 0, formula: '=LOOKUP(3,A1:A3,B1:B2)' },
      { col: 1, row: 2, formula: '=C1*3' },
    ], accessor);
    data['2,0'] = 11;
    engine.onCellChanged(2, 0, accessor);
    expect(engine.getValue(3, 0)).toBe(33);
    engine.setFormula(1, 2, '=D1+1', accessor);
    expect(engine.getValue(3, 0)).toMatchObject({ type: '#CIRC!' });
    engine.setFormula(3, 0, '=LOOKUP(1,A1:A3,B1:B2)', accessor);
    expect(engine.getValue(1, 2)).toBe(11);
  });

  it.each([
    '=LOOKUP(2,1/(A1:A10>0),B1:B10)',
    '=LOOKUP(2,--(ABS(A1:A10)>0),B1:B10)',
    '=LOOKUP(2,1/({1,2,3}>0),A2:C2)',
  ])('ignores unrelated edits when the computed vector fits in %s', formula => {
    const engine = new FormulaEngine();
    const accessor = createAccessor({ '0,9': 1, '1,9': 30, '2,1': 30 });
    engine.setFormula(3, 0, formula, accessor);
    expect(engine.getValue(3, 0)).toBe(30);
    expect(engine.onCellChanged(4, 0, accessor).updatedCells).toEqual([]);
  });

  it.each<[string, number, number]>([
    ['=LOOKUP(3,A1:A3,B1:B2)', 1, 2],
    ['=LOOKUP(3,A1:C1,A2:B2)', 2, 1],
    ['=LOOKUP(3,A1:A3,A2:B2)', 2, 1],
    ['=LOOKUP(3,A1:C1,A2)', 2, 1],
    ['=LOOKUP(3,{1;2;3},B2:B1)', 1, 2],
    ['=LOOKUP(2,1/(A1:A3>0),B1:B2)', 1, 2],
    ['=LOOKUP(3,SEQUENCE(3)+0,B1:B2)', 1, 2],
    ['=LOOKUP(3,SEQUENCE(3),B1:B2)', 1, 2],
  ])('tracks the extended result cell for %s', (formula, col, row) => {
    const data: Record<string, unknown> = { '0,0': 1, '0,1': 2, '0,2': 3, '1,0': 2, '2,0': 3, '1,1': 20, '1,2': 30, '2,1': 30 };
    const accessor = createAccessor(data);
    const engine = new FormulaEngine();
    engine.setFormula(3, 0, formula, accessor);
    expect(engine.getValue(3, 0)).toBe(30);
    data[`${col},${row}`] = 99;
    engine.onCellChanged(col, row, accessor);
    const incremental = engine.getValue(3, 0);
    engine.recalcAll(accessor);
    expect([incremental, engine.getValue(3, 0)]).toEqual([99, 99]);
  });

  it('rejects mismatched bounded XLOOKUP arrays and ranges on either axis', () => {
    const data = { '1,0': 10, '1,1': 20, '1,2': 999, '0,1': 10, '2,1': 999 };
    for (const formula of ['=XLOOKUP(3,{1;2;3},B1:B2)', '=XLOOKUP(3,{1,2,3},A2:B2)', '=XLOOKUP(1,A1:A3,{10;20})', '=XLOOKUP(1,A1:C1,{10,20})']) {
      expect(evalFormula(formula, data)).toMatchObject({ type: '#VALUE!' });
    }
  });

  it('allows computed XLOOKUP inputs paired with whole columns or rows on the same axis', () => {
    expect(evalFormula('=XLOOKUP(3,A:A*1,C:C)', tableData)).toBe(30);
    expect(evalFormula('=XLOOKUP(3,A:A,C:C*1)', tableData)).toBe(30);
    expect(evalFormula('=XLOOKUP(3,{1,2,3},2:2)', tableData)).toBe(20);
    expect(evalFormula('=XLOOKUP(3,{1;2;3},2:2)', tableData)).toMatchObject({ type: '#VALUE!' });
    expect(evalFormula('=XLOOKUP(3,A:A,{10;20})', tableData)).toMatchObject({ type: '#VALUE!' });
  });

  // --- VLOOKUP ---
  describe('VLOOKUP', () => {
    it('should find an exact match (FALSE)', () => {
      const result = evalFormula('=VLOOKUP(2,A1:C3,2,FALSE)', tableData);
      expect(result).toBe('Banana');
    });

    it('should return the value from the specified column', () => {
      const result = evalFormula('=VLOOKUP(1,A1:C3,3,FALSE)', tableData);
      expect(result).toBe(10);
    });

    it('should find an approximate match (TRUE) on sorted data', () => {
      // Lookup 2.5 in sorted first column [1,2,3] -- largest value <= 2.5 is 2 (row 2)
      const result = evalFormula('=VLOOKUP(2.5,A1:C3,2,TRUE)', tableData);
      expect(result).toBe('Banana');
    });

    it('should return #REF! when col_index exceeds table columns', () => {
      const result = evalFormula('=VLOOKUP(1,A1:C3,5,FALSE)', tableData);
      expect(result).toBeInstanceOf(FormulaError);
      expect((result as FormulaError).type).toBe('#REF!');
    });

    it('should return #N/A when no exact match is found', () => {
      const result = evalFormula('=VLOOKUP(99,A1:C3,2,FALSE)', tableData);
      expect(result).toBeInstanceOf(FormulaError);
      expect((result as FormulaError).type).toBe('#N/A');
    });

    it('should perform case-insensitive string matching', () => {
      // Lookup "BANANA" (uppercase) in B column used as first column
      const stringData: Record<string, unknown> = {
        '1,0': 'Apple',  '2,0': 10,
        '1,1': 'Banana', '2,1': 20,
        '1,2': 'Cherry', '2,2': 30,
      };
      const result = evalFormula('=VLOOKUP("BANANA",B1:C3,2,FALSE)', stringData);
      expect(result).toBe(20);
    });

    it('should default to approximate match when 4th arg omitted', () => {
      // VLOOKUP with 3 args defaults to range_lookup=TRUE (approximate)
      const result = evalFormula('=VLOOKUP(2,A1:C3,2)', tableData);
      expect(result).toBe('Banana');
    });

    it('should return #N/A for approximate match when lookup value is smaller than all values', () => {
      const result = evalFormula('=VLOOKUP(0,A1:C3,2,TRUE)', tableData);
      expect(result).toBeInstanceOf(FormulaError);
      expect((result as FormulaError).type).toBe('#N/A');
    });
  });

  // --- INDEX ---
  describe('INDEX', () => {
    it('should return the value at (row, col) in a range', () => {
      const result = evalFormula('=INDEX(A1:C3,2,2)', tableData);
      expect(result).toBe('Banana');
    });

    it('should return the value from the first column when col is omitted', () => {
      const result = evalFormula('=INDEX(A1:C3,3)', tableData);
      expect(result).toBe(3);
    });

    it('should return #REF! when row is out of bounds', () => {
      const result = evalFormula('=INDEX(A1:C3,5,1)', tableData);
      expect(result).toBeInstanceOf(FormulaError);
      expect((result as FormulaError).type).toBe('#REF!');
    });

    it('should return #REF! when column is out of bounds', () => {
      const result = evalFormula('=INDEX(A1:C3,1,5)', tableData);
      expect(result).toBeInstanceOf(FormulaError);
      expect((result as FormulaError).type).toBe('#REF!');
    });

    it('should return the correct value at position (1,1)', () => {
      const result = evalFormula('=INDEX(A1:C3,1,1)', tableData);
      expect(result).toBe(1);
    });

    it('should return the value at position (3,3)', () => {
      const result = evalFormula('=INDEX(A1:C3,3,3)', tableData);
      expect(result).toBe(30);
    });
  });

  // --- MATCH ---
  describe('MATCH', () => {
    it('should find an exact match (match_type 0)', () => {
      const result = evalFormula('=MATCH(2,A1:A3,0)', tableData);
      expect(result).toBe(2);
    });

    it('should find a sorted ascending match (match_type 1)', () => {
      // Data in A1:A3 is [1,2,3]. Looking for largest <= 2.5 => row 2
      const result = evalFormula('=MATCH(2.5,A1:A3,1)', tableData);
      expect(result).toBe(2);
    });

    it('should find a sorted descending match (match_type -1)', () => {
      // Create descending data: A1=30, A2=20, A3=10
      const descData: Record<string, unknown> = {
        '0,0': 30, '0,1': 20, '0,2': 10,
      };
      // Looking for smallest >= 15 => 20 at position 2
      const result = evalFormula('=MATCH(15,A1:A3,-1)', descData);
      expect(result).toBe(2);
    });

    it('should return #N/A when no match is found (exact match)', () => {
      const result = evalFormula('=MATCH(99,A1:A3,0)', tableData);
      expect(result).toBeInstanceOf(FormulaError);
      expect((result as FormulaError).type).toBe('#N/A');
    });

    it('should perform case-insensitive string matching (exact)', () => {
      const stringData: Record<string, unknown> = {
        '1,0': 'Apple', '1,1': 'Banana', '1,2': 'Cherry',
      };
      const result = evalFormula('=MATCH("banana",B1:B3,0)', stringData);
      expect(result).toBe(2);
    });

    it('should default match_type to 1 when omitted', () => {
      // Looking for 3 in sorted [1,2,3] with match_type=1 => position 3
      const result = evalFormula('=MATCH(3,A1:A3)', tableData);
      expect(result).toBe(3);
    });
  });
});
