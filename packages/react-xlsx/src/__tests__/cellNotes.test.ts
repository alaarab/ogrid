/**
 * Cell notes: a workbook's notes load into the sheet state as ICellNote, edits are
 * undoable, and export writes them back through a real .xlsx round trip.
 */
import { describe, expect, test } from 'bun:test';
import { type CellNote, saveXlsx, Workbook } from '../workbook';
import { workbookFromBlob } from '../loadWorkbook';
import { XlsxWorkbookDocument } from '../xlsxDocument';
import { noteText } from '../cellNotes';

async function roundTrip(wb: Workbook): Promise<Workbook> {
  return workbookFromBlob(await saveXlsx(wb));
}

async function sourceWorkbook(): Promise<Workbook> {
  const wb = new Workbook();
  const ws = wb.addWorksheet('Data');
  ws.addRows([['Item', 'Qty'], ['Apple', 3], ['Banana', 1], ['Cherry', 2]]);
  ws.getCell('A2').note = 'Check supplier';
  ws.getCell('B3').note = { texts: [{ text: 'Low ' }, { font: { bold: true }, text: 'stock' }] } as CellNote;
  // A note on the promoted header row is not a data cell: it passes through.
  ws.getCell('A1').note = 'Header note';
  return roundTrip(wb);
}

describe('xlsx cell notes', () => {
  test('noteText reads plain and rich-text notes', () => {
    expect(noteText({ texts: [{ text: 'plain' }] })).toBe('plain');
    expect(noteText({ texts: [{ text: 'a' }, { text: 'b' }] } as CellNote)).toBe('ab');
    expect(noteText(undefined)).toBe('');
  });

  test('loads notes on data cells, keyed by row id and column letter', async () => {
    const doc = new XlsxWorkbookDocument(await sourceWorkbook());
    expect(doc.sheet('Data')?.notes).toEqual([
      { rowId: 0, columnId: 'A', text: 'Check supplier' },
      { rowId: 1, columnId: 'B', text: 'Low stock' },
    ]);
  });

  test('edits are undoable and export writes added, changed and deleted notes', async () => {
    const doc = new XlsxWorkbookDocument(await sourceWorkbook());
    const before = doc.sheet('Data')?.notes ?? [];
    doc.setNotes('Data', [
      { rowId: 0, columnId: 'A', text: 'Supplier confirmed' },
      { rowId: 2, columnId: 'A', text: 'New note' },
    ]);
    await Promise.resolve();
    expect(doc.canUndo('Data')).toBe(true);
    doc.undo('Data');
    expect(doc.sheet('Data')?.notes).toBe(before);
    doc.redo('Data');
    expect(doc.sheet('Data')?.notes.map((n) => n.text)).toEqual(['Supplier confirmed', 'New note']);

    const out = await roundTrip(await doc.toWorkbook());
    const ws = out.getWorksheet('Data');
    expect(noteText(ws?.getCell('A2').note)).toBe('Supplier confirmed');
    expect(noteText(ws?.getCell('A4').note)).toBe('New note');
    expect(ws?.getCell('B3').note).toBeUndefined();
    expect(noteText(ws?.getCell('A1').note)).toBe('Header note');

    // Reopened, the exported file shows the same notes.
    expect(new XlsxWorkbookDocument(out).sheet('Data')?.notes).toEqual([
      { rowId: 0, columnId: 'A', text: 'Supplier confirmed' },
      { rowId: 2, columnId: 'A', text: 'New note' },
    ]);
  });

  test('unchanged notes keep their rich-text formatting on export', async () => {
    const doc = new XlsxWorkbookDocument(await sourceWorkbook());
    const notes = doc.sheet('Data')?.notes ?? [];
    doc.setNotes('Data', notes.filter((n) => n.columnId === 'B'));
    const ws = (await roundTrip(await doc.toWorkbook())).getWorksheet('Data');
    const note = ws?.getCell('B3').note as CellNote;
    expect(note.texts?.[1]?.font?.bold).toBe(true);
    expect(ws?.getCell('A2').note).toBeUndefined();
  });
});
