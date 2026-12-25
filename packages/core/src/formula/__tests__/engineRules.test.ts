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

  it('are outlined while typing, on the sheet that is shown', () => {
    const found = (formula: string, sheet?: string) => extractFormulaReferences(formula, sheet).map(({ col, row }) => `${col},${row}`);
    expect(found('=A1+Sheet2!B1+C1')).toEqual(['0,0', '2,0']);
    expect(found('=A1+Sheet2!B1', 'sheet2')).toEqual(['0,0', '1,0']);
    expect(found('=A1+"tot')).toEqual(['0,0']);
    expect(found("=B1+'My sh")).toEqual(['1,0']);
    expect(found('=B1+')).toEqual(['1,0']);
  });
});
