import { describe, expect, test } from 'bun:test';
import { type CellInput, Workbook } from '../workbook';
import { workbookFromBlob } from '../loadWorkbook';
import { XlsxWorkbookDocument, type XlsxDocumentOptions } from '../xlsxDocument';

function open(rows: CellInput[][], options?: XlsxDocumentOptions) {
  const wb = new Workbook();
  wb.addWorksheet('S').addRows(rows);
  const doc = new XlsxWorkbookDocument(wb, options);
  doc.keepRoom();
  const size = () => [doc.sheet('S')?.rows.length, doc.sheet('S')?.columns.length];
  const type = (row: number, columnId: string, value: unknown) => doc.setCellValues('S', [{ rowId: row, columnId, value }]);
  const saved = async () => {
    const sheet = (await workbookFromBlob(await doc.toBlob())).getWorksheet('S');
    return [sheet?.rowCount, sheet?.columnCount];
  };
  return { doc, size, type, saved };
}

describe('blank rows and columns after the data', () => {
  test('an empty sheet can be typed in', async () => {
    const { size, type, saved } = open([]);
    expect(size()).toEqual([100, 26]);
    expect(await saved()).toEqual([0, 0]);
    type(2, 'C', 5);
    expect(await saved()).toEqual([3, 3]);
  });

  test('they are only in files once they have something in them, and don\'t change what row 1 is', async () => {
    const { doc, size, saved } = open([['Name'], [1], [2]]);
    expect(doc.sheet('S')?.source.firstRowNumber).toBe(2);
    expect(size()).toEqual([99, 26]);
    expect(await saved()).toEqual([3, 1]);
    expect(open([['Just a title']]).doc.sheet('S')?.source.firstRowNumber).toBe(1);
  });

  test('more come when the last ones are used, and everything stays as it was', () => {
    const { doc, size, type } = open([['a', 1], ['b', 2]], { headerRow: 'none' });
    doc.applyStyle('S', { rowIds: [1], columnIds: ['A'] }, { kind: 'bold', value: true });
    doc.mergeCells('S', { rowIds: [3, 4], columnIds: ['A'] });
    const { layout } = doc.sheet('S') ?? {};
    expect(doc.makeRoom('S')).toBe(false);
    type(97, 'Z', '=B1+B2');
    expect(doc.makeRoom('S')).toBe(true);
    expect(size()).toEqual([119, 29]);
    expect(doc.makeRoom('S')).toBe(false);
    const sheet = doc.sheet('S');
    expect(sheet?.layout).toBe(layout);
    expect(sheet?.rows[97]?.Z).toBe('=B1+B2');
    expect(doc.getValue('S', 97, 'Z')).toBe(3);
    expect(sheet?.styleAt(1, 'A')?.font?.bold).toBe(true);
    expect(sheet?.merges).toHaveLength(1);
    doc.undo('S');
    expect(doc.sheet('S')?.rows[97]?.Z).toBe('');
  });

  test('undo and redo reach what was typed in rows that came later', async () => {
    const { doc, size, type } = open([[1], [2]], { headerRow: 'none' });
    type(0, 'A', 10);
    await Promise.resolve();
    doc.insertRows('S', 1, 1);
    doc.makeRoom('S', { rowCount: 500, columnCount: 40 });
    type(499, 'AN', 7);
    await Promise.resolve();
    for (let i = 0; i < 3; i++) doc.undo('S');
    expect(doc.canUndo('S')).toBe(false);
    expect(doc.sheet('S')?.rows.slice(0, 3).map((row) => row.A)).toEqual([1, 2, '']);
    for (let i = 0; i < 3; i++) doc.redo('S');
    expect(doc.sheet('S')?.rows.slice(0, 3).map((row) => row.A)).toEqual([10, '', 2]);
    expect(doc.sheet('S')?.rows[499]?.AN).toBe(7);
    expect(size()[0]).toBeGreaterThan(500);
  });

  test.each(['notes', 'validations'])('redo restores room for %s before the next edit', async (first) => {
    const { doc, size } = open([[1]], { headerRow: 'none' });
    doc.insertRows('S', 0);
    doc.makeRoom('S', { rowCount: 500, columnCount: 40 });
    const extent = size();
    const note = () => doc.setNotes('S', [{ rowId: 499, columnId: 'AN', text: 'Keep' }]);
    const rule = () => doc.setDataValidations('S', [{ type: 'list', columnIds: ['A'], rows: { start: 499, end: 499 }, values: ['Yes', 'No'] }]);
    const steps = first === 'notes' ? [note, rule] : [rule, note];
    for (const step of steps) { step(); await Promise.resolve(); }
    for (let i = 0; i < 3; i++) doc.undo('S');
    doc.redo('S');
    doc.redo('S');
    expect(size()).toEqual(extent);
    doc.redo('S');
    const out = (await workbookFromBlob(await doc.toBlob())).getWorksheet('S')!;
    expect(out.getCell('AN500').note?.texts[0]?.text).toBe('Keep');
    expect(out.getCell('A500').dataValidation?.type).toBe('list');
  });

  test('limits hold, and a sheet that was cut gets none', () => {
    const rows = Array.from({ length: 50 }, (_, i) => [i, i]);
    expect(open(rows, { headerRow: 'none', maxRows: 60, maxCols: 3 }).size()).toEqual([60, 3]);
    const { doc, size } = open(rows, { headerRow: 'none', maxRows: 40 });
    expect(size()).toEqual([40, 2]);
    expect(doc.makeRoom('S', { rowCount: 60 })).toBe(false);
    expect(open(rows, { headerRow: 'none', maxCells: 100 }).doc.sheet('S')?.source.truncated).toBeUndefined();
  });
});
