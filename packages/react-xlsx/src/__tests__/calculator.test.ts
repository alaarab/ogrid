/** Formulas of a whole workbook: what an edit does on other sheets, open or not, and what is saved then. */
import { describe, expect, mock, spyOn, test } from 'bun:test';
import { type CellFormulaValue, readXlsx, Workbook, writeXlsx } from '../workbook';
import { partsOf, patch } from '../workbook/__tests__/helpers';
import { typeInto } from '../typedCells';
import { XlsxWorkbookDocument } from '../xlsxDocument';

type Rows = unknown[][];
const NO_HEADER = { headerRow: 'none' } as const;

/** A workbook as it comes out of a file. */
function fileOf(sheets: Record<string, Rows>, change?: (workbook: Workbook) => void): Workbook {
  const workbook = new Workbook();
  for (const [name, rows] of Object.entries(sheets)) workbook.addWorksheet(name).addRows(rows as never);
  change?.(workbook);
  return readXlsx(writeXlsx(workbook));
}
const f = (formula: string, result?: CellFormulaValue['result']): CellFormulaValue => ({ formula, ...(result === undefined ? {} : { result }) });
const set = (document: XlsxWorkbookDocument, sheet: string, columnId: string, rowId: number, value: unknown) => document.setCellValues(sheet, [{ rowId, columnId, value }]);
const saved = async (document: XlsxWorkbookDocument) => readXlsx(await (await document.toBlob()).arrayBuffer());
const resultsOf = (workbook: Workbook, sheet: string, column = 1) => workbook.getWorksheet(sheet)?.getColumn(column).values.slice(1).map((value) => (value as { result?: unknown } | null)?.result ?? value);

const books = (): Record<string, Rows> => ({
  Input: [[1], [2]],
  Middle: [[f('Input!A1*10', 10)], [f('SUM(Input!A:A)', 3)]],
  Output: [[f('Middle!A1+Middle!A2', 13)], ['text'], [f('1+1', 2)]],
});

describe('an edit on one sheet', () => {
  test('goes through formulas on sheets that nobody opened', async () => {
    const document = new XlsxWorkbookDocument(fileOf(books()), NO_HEADER);
    set(document, 'Input', 'A', 0, 5);
    const workbook = await saved(document);
    expect([resultsOf(workbook, 'Middle'), resultsOf(workbook, 'Output')]).toEqual([[50, 7], [57, 'text', 2]]);
  });

  test('shows on a sheet opened before it, and on one opened after it', () => {
    const document = new XlsxWorkbookDocument(fileOf(books()), NO_HEADER);
    document.sheet('Output');
    expect(document.getValue('Output', 0, 'A')).toBe(13);
    set(document, 'Input', 'A', 0, 5);
    expect(document.getValue('Output', 0, 'A')).toBe(57);
    document.sheet('Middle');
    expect([document.getValue('Middle', 0, 'A'), document.getValue('Middle', 1, 'A')]).toEqual([50, 7]);
    document.undo('Input');
    expect([document.getValue('Middle', 0, 'A'), document.getValue('Output', 0, 'A')]).toEqual([10, 13]);
  });

  test('tells the grids of the other sheets', () => {
    const document = new XlsxWorkbookDocument(fileOf(books()), NO_HEADER);
    document.sheet('Output');
    const before = document.formulaEngine('Output');
    set(document, 'Input', 'A', 1, 20);
    const after = document.formulaEngine('Output');
    expect(after?.version).not.toBe(before?.version as number);
    expect([after?.engine, after?.accessor]).toEqual([before?.engine, before?.accessor] as never);
  });

  test('leaves sheets that it does not reach as they are in the file', async () => {
    const source = fileOf({ ...books(), Alone: [[f('1+2', 'kept')]] });
    const document = new XlsxWorkbookDocument(source, NO_HEADER);
    const before = partsOf(source);
    set(document, 'Input', 'A', 0, 5);
    const after = partsOf(document.toWorkbook());
    expect(after['xl/worksheets/sheet4.xml']).toBe(before['xl/worksheets/sheet4.xml'] as string);
    expect(after['xl/worksheets/sheet2.xml']).not.toBe(before['xl/worksheets/sheet2.xml'] as string);
    expect(source.getWorksheet('Alone')?.opened).toBeUndefined();
    expect(resultsOf(await saved(document), 'Alone')).toEqual(['kept']);
  });

  test('can give a formula to another sheet, or take the last one away', async () => {
    const document = new XlsxWorkbookDocument(fileOf(books()), NO_HEADER);
    set(document, 'Input', 'B', 0, '=Output!A1*2');
    // The new column was not in the sheet.
    expect(document.sheet('Input')?.columns.map(({ columnId }) => columnId)).toEqual(['A']);
    set(document, 'Input', 'A', 1, '=Output!A3*2');
    expect(document.getValue('Input', 1, 'A')).toBe(4);
    expect(resultsOf(await saved(document), 'Output')).toEqual([15, 'text', 2]);
    set(document, 'Middle', 'A', 0, 100);
    expect(document.getValue('Output', 0, 'A')).toBe(105);
  });
});

describe('results in the file', () => {
  test('stay while nothing changes, also when Excel would come to others', async () => {
    const document = new XlsxWorkbookDocument(fileOf({ Data: [[1, f('A1*2', 99), f('B1+1', 100)]] }), NO_HEADER);
    expect([document.getValue('Data', 0, 'B'), document.getValue('Data', 0, 'C')]).toEqual([99, 100]);
    set(document, 'Data', 'A', 0, 2);
    expect([document.getValue('Data', 0, 'B'), document.getValue('Data', 0, 'C')]).toEqual([4, 5]);
  });

  test('are calculated when they are missing, or when the file asks for it', () => {
    const missing = new XlsxWorkbookDocument(fileOf({ Data: [[1, f('A1*2'), f('B1+1', 100)]] }), NO_HEADER);
    expect([missing.getValue('Data', 0, 'B'), missing.getValue('Data', 0, 'C')]).toEqual([2, 3]);
    const asked = new XlsxWorkbookDocument(fileOf({ Data: [[1, f('A1*2', 99), f('B1+1', 100)]] }, (workbook) => { workbook.calcProperties.fullCalcOnLoad = true; }), NO_HEADER);
    expect([asked.getValue('Data', 0, 'B'), asked.getValue('Data', 0, 'C')]).toEqual([2, 3]);
  });

  test('of today’s date are not from the day it was saved', () => {
    const document = new XlsxWorkbookDocument(fileOf({ Data: [[f('YEAR(TODAY())', 1999), f('A1+1', 2000)]] }), NO_HEADER);
    expect(document.getValue('Data', 0, 'B')).toBeGreaterThan(2020);
  });
});

test('names stand for cells, numbers and formulas, and a sheet can have its own', () => {
  const document = new XlsxWorkbookDocument(fileOf({
    One: [[2, f('Rate*A1', 0), f('Total', 0), f('Local', 0)]],
    Two: [[3, f('Rate*A1', 0), f('Total', 0), f('Local', 0)]],
  }, (workbook) => {
    workbook.definedNames.set('Rate', '0.5');
    workbook.definedNames.set('Total', 'SUM(One!$A$1,Two!$A$1)');
    workbook.definedNames.set('Local', '"book"');
    workbook.definedNames.set('Local', 'Two!$A$1', 'Two');
    workbook.calcProperties.fullCalcOnLoad = true;
  }), NO_HEADER);
  const row = (sheet: string) => ['B', 'C', 'D'].map((column) => document.getValue(sheet, 0, column));
  expect([row('One'), row('Two')]).toEqual([[1, 5, 'book'], [1.5, 5, 3]]);
  set(document, 'Two', 'A', 0, 10);
  expect([row('One'), row('Two')]).toEqual([[1, 12, 'book'], [5, 12, 10]]);
});

test('formulas count days as the file does', async () => {
  const workbook = new Workbook();
  workbook.properties.date1904 = true;
  workbook.addWorksheet('Data').addRow([new Date(Date.UTC(2020, 0, 2)), f('YEAR(A1)', 2020), f('A1+0', 42370), f('TEXT(A1,"yyyy-mm-dd")', '')]);
  const document = new XlsxWorkbookDocument(readXlsx(writeXlsx(workbook)), NO_HEADER);
  set(document, 'Data', 'A', 0, new Date(Date.UTC(2021, 0, 2)));
  expect(['B', 'C', 'D'].map((column) => document.getValue('Data', 0, column))).toEqual([2021, 42371 + 365, '2021-01-02']);
  expect((await saved(document)).getWorksheet('Data')?.getCell('C1').value).toEqual({ formula: 'A1+0', result: 42736 });
});

describe('rows that come and go', () => {
  test('on one sheet move the formulas of the others along, and undo brings back what they came to', async () => {
    const document = new XlsxWorkbookDocument(fileOf(books()), NO_HEADER);
    document.sheet('Output');
    document.insertRows('Input', 0, 2);
    expect(document.getValue('Output', 0, 'A')).toBe(13);
    set(document, 'Input', 'A', 2, 7);
    expect(document.getValue('Output', 0, 'A')).toBe(79);
    document.deleteRows('Input', 2, 1);
    expect([document.getValue('Middle', 0, 'A'), document.getValue('Middle', 1, 'A')]).toEqual(['#REF!', 2]);
    document.undo('Input');
    expect(document.getValue('Output', 0, 'A')).toBe(79);
    document.undo('Input');
    document.undo('Input');
    expect(resultsOf(await saved(document), 'Middle')).toEqual([10, 3]);
  });

  test('do not lose a result that only Excel can come to', async () => {
    const document = new XlsxWorkbookDocument(fileOf({ Data: [[1], [2, f('CUBEVALUE("x",A2)', 7), f('B2+A2', 9)]] }), NO_HEADER);
    document.insertRows('Data', 0);
    set(document, 'Data', 'A', 2, 3);
    expect((await saved(document)).getWorksheet('Data')?.getRow(3).values.slice(1)).toEqual([3, { formula: 'CUBEVALUE("x",A3)', result: 7 }, { formula: 'B3+A3', result: 10 }]);
  });
});

describe('a damaged sheet', () => {
  const damaged = () => {
    const workbook = new Workbook();
    workbook.addWorksheet('Data').addRows([[1, f('Broken!A1+A1', 8), f('B1*2', 16), f('A1*3', 3)]] as never);
    workbook.addWorksheet('Broken').addRow([7]);
    return readXlsx(patch(writeXlsx(workbook), { 'xl/worksheets/sheet2.xml': (text) => text.replace('</sheetData>', '</oops>') }));
  };

  test('does not stop the others, and what is read from it stays', async () => {
    const document = new XlsxWorkbookDocument(damaged(), NO_HEADER);
    set(document, 'Data', 'A', 0, 2);
    expect(['B', 'C', 'D'].map((column) => document.getValue('Data', 0, column))).toEqual([8, 16, 6]);
    expect(partsOf(document.toWorkbook())['xl/worksheets/sheet2.xml']).toContain('</oops>');
  });
});

describe('taking in the formulas of a large workbook', () => {
  const large = () => fileOf({
    Data: Array.from({ length: 3000 }, (_, i) => [i, f(`A${i + 1}*2`, i * 2)]),
    Sum: [[f('SUM(Data!B1:B3000)', 1)]],
  });

  test('can stop halfway, and an edit goes on from there', async () => {
    const document = new XlsxWorkbookDocument(large(), NO_HEADER);
    document.sheet('Sum');
    const controller = new AbortController();
    const waiting = document.prepareFormulas(controller.signal);
    controller.abort();
    await expect(waiting).rejects.toThrow();
    set(document, 'Data', 'A', 2999, 0);
    expect(document.getValue('Sum', 0, 'A')).toBe(2998 * 2999);
    await document.prepareFormulas();
    expect(document.getValue('Sum', 0, 'A')).toBe(2998 * 2999);
  });

  test('reads no sheet twice', async () => {
    const source = large();
    const read = spyOn(source.source as NonNullable<typeof source.source>, 'read');
    const document = new XlsxWorkbookDocument(source, NO_HEADER);
    set(document, 'Data', 'A', 0, 1);
    await document.toBlob();
    document.sheet('Sum');
    await document.toBlob();
    expect(read).toHaveBeenCalledTimes(2);
  });
});

test('an array on another sheet makes way there', async () => {
  const document = new XlsxWorkbookDocument(fileOf({ One: [[3]], Two: [[{ ...f('SEQUENCE(One!A1)'), shareType: 'array', dynamic: true, ref: 'A1' }, 'x'], [null, 'x'], [null, 'x'], [null, 'x']] }), NO_HEADER);
  const column = () => [0, 1, 2, 3].map((row) => document.getValue('Two', row, 'A') || null);
  document.sheet('Two');
  expect(column()).toEqual([1, 2, 3, null]);
  set(document, 'One', 'A', 0, 4);
  expect(column()).toEqual([1, 2, 3, 4]);
  // Edits of one moment are undone together.
  await Promise.resolve();
  set(document, 'Two', 'A', 3, 'mine');
  expect(column()).toEqual(['#SPILL!', null, null, 'mine']);
  await Promise.resolve();
  document.mergeCells('Two', { rowIds: [2, 3], columnIds: ['A'] });
  expect(document.getValue('Two', 0, 'A')).toBe('#SPILL!');
  document.undo('Two');
  document.undo('Two');
  expect(column()).toEqual([1, 2, 3, 4]);
});

describe('tables in formulas', () => {
  const withTable = () => fileOf({
    Data: [[null, null, null, null, 'E']],
    Report: [[f('SUM(Sales[Net])', 6), f('SUM(Sales[[#Totals],[Net]],Sales[[#Headers],[Net]])', 6), 'C'], [f('Missing[Net]', 7), f('SUM(Sales[Gone])', 8)]],
  }, (workbook) => {
    const data = workbook.getWorksheet('Data');
    data?.addTable({ name: 'Sales', ref: 'B2', totalsRow: true, columns: [{ name: 'Item' }, { name: 'Net', totalsRowFunction: 'sum' }, { name: 'Twice' }], rows: [['a', 1, null], ['b', 2, null], ['c', 3, null]] });
    for (const row of [3, 4, 5]) if (data) data.getCell(row, 4).value = f('Sales[[#This Row],[Net]]*2', (row - 2) * 2);
  });

  test('are read for a sheet that nobody opened', () => {
    const document = new XlsxWorkbookDocument(withTable(), NO_HEADER);
    document.sheet('Report');
    set(document, 'Data', 'C', 2, 10);
    expect([document.getValue('Report', 0, 'A'), document.getValue('Report', 0, 'B'), document.getValue('Data', 2, 'D')]).toEqual([15, 15, 20]);
    // A table that isn't there, and a column that isn't.
    set(document, 'Report', 'C', 0, '=1');
    expect([document.getValue('Report', 1, 'A'), document.getValue('Report', 1, 'B')]).toEqual([7, '#REF!']);
  });

  test('can be named in a formula that somebody types', async () => {
    const document = new XlsxWorkbookDocument(withTable(), NO_HEADER);
    set(document, 'Data', 'E', 2, '=Sales[@Net]+1');
    set(document, 'Data', 'D', 3, '=[@Net]*3');
    set(document, 'Report', 'C', 0, '=MAX(Sales[Net])');
    expect([document.getValue('Data', 2, 'E'), document.getValue('Data', 3, 'D'), document.getValue('Report', 0, 'C')]).toEqual([2, 6, 3]);
    const workbook = await saved(document);
    // Files have the long way to say "this row".
    expect(workbook.getWorksheet('Data')?.getCell('E3').formula).toBe('Sales[[#This Row],[Net]]+1');
    expect(workbook.getWorksheet('Data')?.getCell('D4').formula).toBe('Sales[[#This Row],[Net]]*3');
  });

  test('are followed when they move', () => {
    const document = new XlsxWorkbookDocument(withTable(), NO_HEADER);
    document.insertRows('Data', 0);
    set(document, 'Data', 'C', 3, 10);
    expect([document.getValue('Report', 0, 'A'), document.getValue('Data', 3, 'D')]).toEqual([15, 20]);
  });
});

describe('a plain formula', () => {
  const column = () => fileOf({ Data: [[1, 10, 'c', 'd', 'e'], [2, 20, f('A:A*2', 4)], [3, 30], [f('SUM(A1:A3*2)', new Error().name)]] });

  test('takes one cell of a range, which the grid shows', () => {
    const document = new XlsxWorkbookDocument(column(), NO_HEADER);
    const sheet = document.sheet('Data');
    expect([sheet?.rows[1]?.C, sheet?.rows[3]?.A]).toEqual(['=@A:A*2', '=SUM(@A1:A3*2)']);
    set(document, 'Data', 'A', 1, 5);
    expect([document.getValue('Data', 1, 'C'), document.getValue('Data', 3, 'A')]).toEqual([10, '#VALUE!']);
  });

  test('is only written where Excel reads it the same', async () => {
    const document = new XlsxWorkbookDocument(column(), NO_HEADER);
    const typed = { D1: '=@B:B', D2: '=SUM(B1:B3*2)', D3: '=SUM(B1:B3)', D4: '=SUM(@B4:B6)', E1: '=B1:B2' };
    const [d, e] = ['D', 'E'];
    Object.values(typed).forEach((formula, i) => { set(document, 'Data', i < 4 ? d : e, i < 4 ? i : 0, formula); });
    const workbook = await saved(document);
    const cells = Object.keys(typed).map((address) => workbook.getWorksheet('Data')?.getCell(address).value);
    expect(cells).toEqual([
      { formula: 'B:B', result: 10 },
      { formula: 'SUM(B1:B3*2)', shareType: 'array', dynamic: true, ref: 'D2', result: 120 },
      { formula: 'SUM(B1:B3)', result: 60 },
      { formula: 'SUM(_xlfn.SINGLE(B4:B6))', shareType: 'array', dynamic: true, ref: 'D4', result: 0 },
      { formula: 'B1:B2', shareType: 'array', dynamic: true, ref: 'E1:E2', result: 10 },
    ]);
    const again = new XlsxWorkbookDocument(workbook, NO_HEADER).sheet('Data');
    expect([...[0, 1, 2, 3].map((row) => again?.rows[row]?.D), again?.rows[0]?.E]).toEqual(Object.values(typed));
  });
});

test('formulas that depend on themselves are calculated again and again when the file says so', async () => {
  const circle = (iterate: boolean) => fileOf({ Loop: [[f('0.1*(6+A2)', 0), 1], [f('6+A1', 6)]] }, (workbook) => { if (iterate) workbook.calcProperties = { iterate, iterateCount: 50, iterateDelta: 1e-7, fullCalcOnLoad: true }; });
  const document = new XlsxWorkbookDocument(circle(true), NO_HEADER);
  expect(document.getValue('Loop', 1, 'A')).toBeCloseTo(7.3333333, 5);
  set(document, 'Loop', 'B', 0, 2);
  expect((await saved(document)).calcProperties).toMatchObject({ iterate: true, iterateCount: 50, iterateDelta: 1e-7 });
  const strict = new XlsxWorkbookDocument(circle(false), NO_HEADER);
  set(strict, 'Loop', 'A', 0, '=0.1*(7+A2)');
  expect(strict.getValue('Loop', 1, 'A')).toBe('#CIRC!');
});

test('SUBTOTAL knows rows that a filter hides from those that somebody hid', () => {
  const file = fileOf({ Data: [['n'], [1], [2], [4], [f('SUBTOTAL(9,A2:A4)', 7), f('SUBTOTAL(109,A2:A4)', 7)]] }, (workbook) => {
    const sheet = workbook.getWorksheet('Data');
    if (!sheet) return;
    sheet.getRow(3).hidden = true;
    sheet.autoFilter = 'A1:A4';
    workbook.calcProperties.fullCalcOnLoad = true;
  });
  const both = (workbook: Workbook) => { const document = new XlsxWorkbookDocument(workbook, NO_HEADER); return ['A', 'B'].map((column) => document.getValue('Data', 4, column)); };
  expect(both(file)).toEqual([7, 5]);
  const filtered = patch(writeXlsx(file), { 'xl/worksheets/sheet1.xml': (xml) => xml.replace(/<autoFilter ref="A1:A4"\/>/, '<autoFilter ref="A1:A4"><filterColumn colId="0"><filters><filter val="1"/><filter val="4"/></filters></filterColumn></autoFilter>') });
  expect(both(readXlsx(filtered))).toEqual([5, 5]);
});

test('literal error codes stay text when opened, calculated, typed and saved', async () => {
  const doc = new XlsxWorkbookDocument(fileOf({ S: [
    ['#N/A', f('ISTEXT(A1)'), f('A1')],
    [{ error: '#N/A' }, f('ISERROR(A2)')],
    ['old', f('ISTEXT(A3)')],
  ] }), NO_HEADER);
  doc.sheet('S');
  set(doc, 'S', 'A', 2, typeInto("'#N/A", undefined, 'mdy').value);
  expect([0, 1, 2].map(row => doc.getValue('S', row, 'B'))).toEqual([true, true, true]);
  const sheet = (await saved(doc)).getWorksheet('S')!;
  expect(['A1', 'A2', 'A3'].map(address => sheet.getCell(address).value)).toEqual(['#N/A', { error: '#N/A' }, '#N/A']);
  expect(sheet.getCell('C1').result).toBe('#N/A');
});

describe('text that looks like a formula', () => {
  const file = () => fileOf({ S: [['=1+1', "'=2", '= total'], [f('A1&"!"', '=1+1!'), 'x']] }, (workbook) => {
    const cell = workbook.getWorksheet('S')?.getCell('A1');
    if (cell) cell.style = { quotePrefix: true };
  });
  const cellsOf = (workbook: Workbook) => ['A1', 'B1', 'C1', 'B2'].map((address) => { const cell = workbook.getWorksheet('S')?.getCell(address); return [cell?.value, cell?.style.quotePrefix]; });

  test('is in the rows as somebody would type it, and stays text when it goes elsewhere', async () => {
    const document = new XlsxWorkbookDocument(file(), NO_HEADER);
    const row = () => document.sheet('S')?.rows[0];
    expect([row()?.A, row()?.B, row()?.C]).toEqual(["'=1+1", "''=2", "'= total"]);
    expect(['A', 'B', 'C'].map((columnId) => document.getValue('S', 0, columnId))).toEqual(['=1+1', "'=2", '= total']);
    set(document, 'S', 'B', 1, row()?.A);
    expect(document.getValue('S', 1, 'B')).toBe('=1+1');
    expect(cellsOf(await saved(document))).toEqual([['=1+1', true], ["'=2", undefined], ['= total', undefined], ['=1+1', true]]);
  });

  test('loses its mark when something else is typed, and keeps to it through inserted rows', async () => {
    const document = new XlsxWorkbookDocument(file(), NO_HEADER);
    document.insertRows('S', 0, 1);
    expect(document.getValue('S', 1, 'A')).toBe('=1+1');
    set(document, 'S', 'A', 1, 5);
    const cell = (await saved(document)).getWorksheet('S')?.getCell('A2');
    expect([cell?.value, cell?.style.quotePrefix]).toEqual([5, undefined]);
  });
});

test('the filters of a grid count for SUBTOTAL, but not in the file', async () => {
  const document = new XlsxWorkbookDocument(fileOf({ S: [[1], [2], [4]], Sum: [[f('SUBTOTAL(9,S!A1:A3)', 7)], [f('SUBTOTAL(109,S!A1:A3)', 7)], [f('A1+1', 8)]] }), NO_HEADER);
  document.sheet('Sum');
  const values = () => [0, 1, 2].map((row) => document.getValue('Sum', row, 'A'));
  const listener = mock(() => {});
  document.subscribe(listener);
  const { accessor } = document.formulaEngine('S') ?? {};
  accessor?.setRowFilter?.((row) => row === 1);
  expect([values(), listener.mock.calls.length]).toEqual([[5, 5, 6], 1]);
  expect(resultsOf(await saved(document), 'Sum')).toEqual([7, 7, 8]);
  expect(values()).toEqual([5, 5, 6]);
  accessor?.setRowFilter?.(undefined);
  expect([values(), listener.mock.calls.length]).toEqual([[7, 7, 8], 2]);
});

test('a formula that undo brings back reads a sheet that nobody opened', () => {
  const document = new XlsxWorkbookDocument(fileOf({ Data: [['x', 'y'], [1]], Calc: [[f('SUM(Data!A:A)*10', 5)]] }), NO_HEADER);
  document.sheet('Data');
  set(document, 'Data', 'A', 1, 3);
  set(document, 'Data', 'B', 0, '=Calc!A1');
  expect(document.getValue('Data', 0, 'B')).toBe(30);
  document.insertRows('Data', 1);
  expect(document.getValue('Data', 0, 'B')).toBe(30);
  document.undo('Data');
  expect(document.getValue('Data', 0, 'B')).toBe(30);
});

describe('results after rows and columns came or went', () => {
  test('stay where nothing that a formula reads is different', () => {
    // Results that nobody could calculate show which formulas were.
    const document = new XlsxWorkbookDocument(fileOf({
      Data: [[1, f('A1*2', 'kept')], [2, f('SUM(A1:A3)', 'old')], [3, f('ROW()', 'old')], [4, f('SUM(A3:A4)', 'kept')]],
      Other: [[f('Data!A1+1', 'kept')], [f('SUM(Data!A1:A3)', 'old')]],
    }), NO_HEADER);
    const column = (sheet: string, columnId: string) => Array.from({ length: document.sheet(sheet)?.rows.length ?? 0 }, (_, row) => document.getValue(sheet, row, columnId));
    expect(column('Data', 'B')).toEqual(['kept', 'old', 'old', 'kept']);
    document.insertRows('Data', 1);
    expect(column('Data', 'B')).toEqual(['kept', null, 6, 4, 'kept']);
    expect(column('Other', 'A')).toEqual(['kept', 6]);
    // An edit counts for the next one, and for a sheet that nobody opened by then.
    set(document, 'Data', 'A', 0, 10);
    document.deleteRows('Data', 4);
    expect(column('Data', 'B')).toEqual([20, null, 15, 4]);
    expect(column('Other', 'A')).toEqual([11, 15]);
    for (let i = 0; i < 3; i++) document.undo('Data');
    expect(column('Data', 'B')).toEqual(['kept', 'old', 'old', 'kept']);
  });

  test('are those of a workbook in which everything is calculated', () => {
    let seed = 5;
    const random = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    const cell = () => `${random(4) ? '' : random(2) ? 'Data!' : 'Other!'}${random(3) ? '' : '$'}${'ABCDE'[random(5)]}${random(3) ? '' : '$'}${1 + random(9)}`;
    const range = () => { const [row, column] = [1 + random(7), 'ABCDE'[random(5)]]; return `${random(3) ? '' : 'Other!'}${column}${row}:${column}${row + random(5)}`; };
    const formulas = [
      () => `${cell()}+${cell()}`, () => `SUM(${range()})`, () => `COUNTBLANK(${range()})`, () => `ROW(${cell()})`, () => `ABS(${range()})`, () => `SUM(${'ABCDE'[random(5)]}:E)`, () => `INDEX(${range()},2)`,
      () => `OFFSET(${cell()},1,0)`, () => `SUMIF(${range()},">3",${cell()})`, () => `IF(${cell()}>4,${cell()},"x")`, () => 'SEQUENCE(2)', () => 'SUM(Data:Other!B2)', () => `MATCH(${random(9)},${range()},0)`,
    ];
    const formula = () => formulas[random(formulas.length)]?.() ?? '1';
    for (let round = 0; round < 25; round++) {
      const rows = () => Array.from({ length: 9 }, () => Array.from({ length: 5 }, () => (random(5) < 2 ? f(formula()) : random(4) ? random(12) : null)));
      const document = new XlsxWorkbookDocument(fileOf({ Data: rows(), Other: rows() }), NO_HEADER);
      const done: string[] = [];
      for (let step = 0; step < 6; step++) {
        const sheet = random(3) ? 'Data' : 'Other';
        const [row, column, kind] = [random(8), random(4), random(6)];
        done.push(`${sheet} ${kind} ${row} ${column}`);
        if (kind < 2) document.insertRows(sheet, row, 1 + random(2));
        else if (kind === 2) document.deleteRows(sheet, row, 1);
        else if (kind === 3) document.insertColumns(sheet, column);
        else if (kind === 4) document.undo(sheet);
        else set(document, sheet, 'ABCDE'[column] ?? 'A', row, random(2) ? `=${formula()}` : random(12));
        const again = new XlsxWorkbookDocument(readXlsx(writeXlsx(document.toWorkbook())), NO_HEADER);
        again.workbook.calcProperties.fullCalcOnLoad = true;
        for (const name of ['Data', 'Other']) {
          const values = (from: XlsxWorkbookDocument) => (document.sheet(name)?.rows ?? []).map((_, r) => (document.sheet(name)?.columns ?? []).map(({ columnId }) => String(from.getValue(name, r, columnId) ?? '')));
          expect({ done, name, values: values(document) }).toEqual({ done, name, values: values(again) });
        }
      }
    }
  });
});
