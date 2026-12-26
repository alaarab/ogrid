import { beforeEach, describe, expect, it } from 'bun:test';
import { extractFormulaReferences } from '../../utils/formulaBarHelpers';
import { parseCellRef } from '../cellAddressUtils';
import { FormulaEngine } from '../formulaEngine';
import { adjustFormulaReferences, findReferences, moveFormulaReferences, replaceReferences, shiftFormulaReferences } from '../referenceRewriter';
import { FormulaError } from '../types';

let engine: FormulaEngine;
let cells: Map<string, unknown>;
const at = (ref: string) => { const { col, row } = parseCellRef(ref) ?? { col: 0, row: 0 }; return [col, row] as const; };
const accessor = {
  getCellValue: (col: number, row: number) => cells.get(`${col},${row}`),
  getRowCount: () => 20, getColumnCount: () => 12,
};
const enter = (ref: string, value: unknown) => {
  const [col, row] = at(ref);
  if (typeof value === 'string' && value.startsWith('=')) return engine.setFormula(col, row, value, accessor);
  cells.set(`${col},${row}`, value);
  return engine.onCellChanged(col, row, accessor);
};
const show = (...refs: string[]) => refs.map((ref) => {
  const value = engine.getValue(...at(ref));
  return value instanceof FormulaError ? value.type : value;
});
beforeEach(() => { engine = new FormulaEngine(); cells = new Map(); });

describe('spilled ranges', () => {
  it('fill in once the spill in their way is gone, also where it had a blank', () => {
    enter('F1', 1); enter('F3', 3); enter('B5', 5); enter('B6', 6);
    enter('A3', '=TRANSPOSE(F1:F3)');
    enter('B2', '=B5:B6*2');
    expect(show('A3', 'B3', 'C3', 'B2')).toEqual([1, 0, 3, '#SPILL!']);
    engine.setFormula(...at('A3'), null, accessor);
    expect(show('B2', 'B3')).toEqual([10, 12]);
  });

  it('are circular over the cells they read, and stay so', () => {
    enter('B2', 6); enter('B3', 7);
    enter('A1', '=TRANSPOSE(B1:B3)');
    for (let i = 0; i < 3; i++) {
      expect(show('A1', 'B1', 'C1')).toEqual(['#CIRC!', undefined, undefined]);
      engine.recalcAll(accessor);
    }
  });
});

describe('references found by calculating', () => {
  it('can go up to the cell above their own', () => {
    for (let row = 1; row <= 3; row++) for (const col of ['B', 'C', 'D']) enter(`${col}${row}`, row);
    enter('B4', '=SUM(B1:OFFSET(B4,-1,0))'); enter('C4', '=SUM(C$1:INDEX(C:C,ROW()-1))'); enter('D4', '=SUM(OFFSET(D4,-2,0,2,1))');
    expect(show('B4', 'C4', 'D4')).toEqual([6, 6, 5]);
    enter('C2', 20);
    expect(show('C4')).toEqual([24]);
    // This one does read its own cell.
    enter('F1', '=SUM(F1:INDEX(F1:F3,2))');
    expect(show('F1')).toEqual(['#CIRC!']);
  });

  it('see changes in the middle of a range', () => {
    for (let row = 1; row <= 3; row++) { enter(`A${row}`, `k${row}`); enter(`B${row}`, row); }
    enter('D1', '=VLOOKUP("k2",A1:INDEX(B:B,COUNTA(A:A)),2,FALSE)');
    enter('D2', '=COUNTA(A1:INDEX(B:B,3))');
    enter('B2', 'new');
    enter('B3', '');
    expect(show('D1', 'D2')).toEqual(['new', 5]);
  });

  it('lead to formulas in any order', () => {
    for (let row = 1; row <= 5; row++) enter(`A${row}`, row);
    const formulas = { C1: '=INDIRECT("D1")', D1: '=COUNTIF(OFFSET(A1,0,0,5,1),">1")', C2: '=INDIRECT("D2")', D2: '=LET(r,OFFSET(A1,0,0,5,1),SUMIF(r,">2"))', C3: '=OFFSET(D3,0,0)+1', D3: '=SUM(A1:INDEX(A:A,3))' };
    for (const refs of [Object.keys(formulas), Object.keys(formulas).reverse()]) {
      engine = new FormulaEngine();
      for (const ref of refs) enter(ref, formulas[ref as keyof typeof formulas]);
      expect(show(...Object.keys(formulas))).toEqual([4, 4, 12, 12, 7, 6]);
    }
  });

  it('can go down a whole column', () => {
    const rows = 5000;
    const long = { getCellValue: (col: number, row: number) => col ? undefined : row < rows ? 1 : undefined, getRowCount: () => rows + 1, getColumnCount: () => 2 };
    engine.loadFormulas(Array.from({ length: rows }, (_, row) => ({ col: 1, row, formula: `=A${row + 1}+OFFSET(A${row + 1},1,1)` })), long);
    expect([engine.getValue(1, 0), engine.getValue(1, rows - 1)]).toEqual([rows, 1]);
    // The last one goes back to the first.
    engine.setFormula(1, rows - 1, '=INDIRECT("B1")', long);
    expect(show('B1', 'B77', 'B5000')).toEqual(['#CIRC!', '#CIRC!', '#CIRC!']);
  });

  it('can be several, for functions that take one', () => {
    ['North', 'South', 'North', 'West', 'North'].forEach((name, i) => { enter(`A${i + 1}`, name); enter(`B${i + 1}`, (i + 1) * 10); });
    enter('D1', '=SUM(N(OFFSET(B1,{0,2,4},0)))');
    enter('D2', '=SUMPRODUCT(SUBTOTAL(103,OFFSET(A1,ROW(A1:A5)-ROW(A1),0)),--(A1:A5="North"))');
    enter('D3', '=SUM(COUNTIF(INDIRECT({"A1:A2","A3:A5"}),{"North";"West"}))');
    enter('D4', '=SUM(SUMIF(OFFSET(B1,{0,9},0,2),">10"))');
    enter('D5', '=SUM(OFFSET(B1,{0,2},0))');
    enter('D6', '=SUM(OFFSET(B1,{2},0))');
    enter('D7', '=SUM(SUBTOTAL(9,OFFSET(B1,{0,-1},0)))');
    expect(show('D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7')).toEqual([90, 3, 4, 20, '#VALUE!', 30, '#REF!']);
  });
});

describe('cycles', () => {
  it('are errors for all in them, also when INDIRECT or OFFSET reads them', () => {
    enter('A1', 10); enter('A2', 20);
    enter('A4', '=IFERROR(SUM(A1:A4),0)');
    enter('C1', '=INDIRECT("A4")*2');
    for (let i = 0; i < 3; i++) {
      expect(show('A4', 'C1')).toEqual(['#CIRC!', '#CIRC!']);
      engine.recalcAll(accessor);
      enter('A1', i);
    }
    enter('E1', '=IFERROR(INDIRECT("E2"),1)');
    enter('E2', '=IFERROR(E1,2)');
    expect(show('E1', 'E2')).toEqual(['#CIRC!', '#CIRC!']);
  });

  it('are not made by asking where a cell is', () => {
    enter('A1', '=ROW(A1)'); enter('B2', '=ROWS(B$1:B2)'); enter('C3', '=COLUMN(C3)+COLUMNS($A3:C3)');
    expect(show('A1', 'B2', 'C3')).toEqual([1, 2, 6]);
  });
});

describe('formulas', () => {
  it('take as many terms as fit in one', () => {
    enter('A1', 2);
    const terms = 2700;
    enter('B1', `=${Array.from({ length: terms }, () => 'A1').join('+')}`);
    enter('B2', `=${Array.from({ length: 1000 }, () => '"x"').join('&')}`);
    enter('B3', `=${'('.repeat(100)}1${')'.repeat(100)}+${'A1*'.repeat(500)}0`);
    expect(show('B1', 'B3')).toEqual([2 * terms, 1]);
    expect(show('B2')).toEqual(['x'.repeat(1000)]);
    enter('B4', `=${Array.from({ length: 200_000 }, () => '1').join('+')}`);
    expect(show('B4')).toEqual(['#VALUE!']);
  });

  it('read references that are gone as #REF!', () => {
    for (const formula of ['=Data!#REF!', '=#REF!:A2', '=A2:#REF!', '=Data!A1:#REF!', '=#REF!#', '=Data!#REF!+1', '=SUM(Data!#REF!,1)', '=#REF!:#REF!']) {
      enter('A1', formula);
      expect([formula, ...show('A1')]).toEqual([formula, '#REF!']);
    }
    enter('A1', '=IFERROR(Data!#REF!,0)');
    expect(show('A1')).toEqual([0]);
  });

  it('take more than one percent sign', () => {
    enter('A1', '=5%%'); enter('A2', '=200%%*100');
    expect(show('A1', 'A2')).toEqual([0.0005, 2]);
  });

  it('say what plain cells hold when they are traced', () => {
    enter('A1', 5); enter('B1', 6);
    enter('C1', '=A1+B1'); enter('D1', '=C1*2');
    const values = engine.getAuditTrail(...at('D1')).precedents.map(({ cellKey, value }) => [cellKey, value]);
    expect(new Map(values as Array<[string, unknown]>)).toEqual(new Map([['2,0', 11], ['0,0', 5], ['1,0', 6]]));
  });
});

describe('references in formulas', () => {
  it('become #REF! as a whole when they end up off the sheet', () => {
    expect(adjustFormulaReferences('=SUM(A1:B2)', -1, 0)).toBe('=SUM(#REF!)');
    expect(adjustFormulaReferences('=SUM(Sheet2!A1:B2)+\'My data\'!A1', 0, -1)).toBe('=SUM(#REF!)+#REF!');
    expect(adjustFormulaReferences('=A1#+C1#', -1, 0)).toBe('=#REF!+B1#');
    expect(shiftFormulaReferences('=A1#+C1', 'col', 0, -1)).toBe('=#REF!+B1');
  });

  it('to every row stay that when a row is put in or taken out', () => {
    for (const formula of ['=SUM(A1:A1048576)', '=SUM($A$1:$C$1048576)', '=SUM(A:A)', '=SUM(B:A)']) {
      expect(shiftFormulaReferences(formula, 'row', 0, 2)).toBe(formula);
      expect(shiftFormulaReferences(formula, 'row', 3, -2)).toBe(formula);
    }
    expect(shiftFormulaReferences('=SUM(A2:A1048576)', 'row', 0, 2)).toBe('=SUM(A4:A1048576)');
    expect(shiftFormulaReferences('=SUM(A1048576)', 'row', 0, 1)).toBe('=SUM(#REF!)');
    expect(shiftFormulaReferences('=SUM(XFC1:XFD1)', 'col', 0, 1)).toBe('=SUM(XFD1:XFD1)');
  });

  it('keep the case, quotes and spaces around them', () => {
    expect(adjustFormulaReferences("= sum( 'It''s'!a1 , LOG10(b2) ) & \"A1\"", 1, 1)).toBe("= sum( 'It''s'!B2 , LOG10(C3) ) & \"A1\"");
    expect(shiftFormulaReferences('=a1+b2', 'row', 5, 1)).toBe('=a1+b2');
  });

  it('are not defined names that read as cells', () => {
    const names = new Map([['TAX2024', 'A1']]);
    expect(adjustFormulaReferences('=tax2024*A1', 1, 1, { names })).toBe('=tax2024*B2');
    expect(shiftFormulaReferences('=TAX2024*A1+Data!TAX2024', 'row', 0, 1, { names })).toBe('=TAX2024*A2+Data!TAX2024');
    expect(findReferences('=TAX2024', names)).toEqual([]);
  });

  it('get the name of a sheet, in quotes when it needs them', () => {
    const on = (sheet: string) => replaceReferences('=A1+B:B', (reference) => ({ ...reference, sheet }));
    expect(on('Data')).toBe('=Data!A1+Data!B:B');
    expect(on("Q1 '24")).toBe("='Q1 ''24'!A1+'Q1 ''24'!B:B");
    expect(on('AB12')).toBe("='AB12'!A1+'AB12'!B:B");
  });

  it('follow cells that were cut and pasted', () => {
    // A2:B3 to D5:E6
    const moveOn = (moved?: string) => ({ col, row }: { col: number; row: number }, sheet?: string) =>
      sheet === moved && col <= 1 && row >= 1 && row <= 2 ? { col: col + 3, row: row + 3 } : undefined;
    const formula = '=SUM(A2:B3)+$A$2*A1+SUM(A1:A3)+Data!A2+A:A';
    expect(moveFormulaReferences(formula, moveOn())).toBe('=SUM(D5:E6)+$D$5*A1+SUM(A1:A3)+Data!A2+A:A');
    // Cells that moved on the sheet Data
    expect(moveFormulaReferences(formula, moveOn('Data'))).toBe('=SUM(A2:B3)+$A$2*A1+SUM(A1:A3)+Data!D5+A:A');
  });

  it('follow a cut only when every cell moves by the same offset', () => {
    const formula = '=SUM(A1:A3)';
    // B2 rejected the paste. Only A1 and A3 moved.
    const moves = new Map([[0, { col: 1, row: 0 }], [2, { col: 1, row: 2 }]]);
    const move = ({ row }: { row: number }) => moves.get(row);
    expect(moveFormulaReferences(formula, move)).toBe(formula);
    moves.set(1, { col: 2, row: 1 });
    expect(moveFormulaReferences(formula, move)).toBe(formula);
    moves.set(1, { col: 1, row: 1 });
    expect(moveFormulaReferences(formula, move)).toBe('=SUM(B1:B3)');
  });

  it('treats matching sheet names on both ends as one range', () => {
    const formula = "=SUM('Data'!A1:'Data'!A3)";
    const move = ({ col, row }: { col: number; row: number }) => ({ col: col + 1, row });
    expect(moveFormulaReferences(formula, cell => cell.row === 1 ? undefined : move(cell))).toBe(formula);
    expect(moveFormulaReferences(formula, move)).toBe("=SUM('Data'!B1:'Data'!B3)");
    expect(findReferences("=SUM('Data'!A1:data!A3)")).toMatchObject([{ kind: 'range', sheet: 'Data' }]);
  });

  it('leaves a rectangle alone when it contains more cells than the cut', () => {
    const formula = '=SUM(A1:XFC1048576)';
    let reads = 0;
    const result = moveFormulaReferences(formula, ({ col, row }) => {
      if (++reads > 2) throw new Error('Read past the move records');
      return { col: col + 1, row };
    }, { moveCount: 2 });
    expect(result).toBe(formula);
  });

  it('are outlined while typing, on the sheet that is shown', () => {
    const found = (formula: string, sheet?: string) => extractFormulaReferences(formula, sheet).map(({ col, row }) => `${col},${row}`);
    expect(found('=A1+Sheet2!B1+C1')).toEqual(['0,0', '2,0']);
    expect(found('=A1+Sheet2!B1', 'sheet2')).toEqual(['0,0', '1,0']);
    expect(found('=A1+"tot')).toEqual(['0,0']);
    expect(found("=B1+'My sh")).toEqual(['1,0']);
    expect(found('=B1+')).toEqual(['1,0']);
  });
});
