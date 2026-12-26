import { describe, expect, spyOn, test } from 'bun:test';
import { readCsv, saveXlsx, Workbook } from '../workbook';
import { workbookFromBlob } from '../loadWorkbook';
import { XlsxWorkbookDocument } from '../xlsxDocument';
import { sheetToGridData } from '../sheetMapper';

async function fixture(): Promise<Blob> {
  const wb = new Workbook();
  wb.addWorksheet('Values').addRows([['x', 'y'], [1, 2], [3, 4]]);
  return await saveXlsx(wb);
}

/** Rewrite a plain ZIP into ZIP64 form: every central directory entry moves its
 * uncompressed size into a ZIP64 extra field, and the end record points at a
 * ZIP64 end record through its locator. */
async function toZip64(blob: Blob): Promise<Blob> {
  const src = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(src.buffer);
  const end = src.byteLength - 22;
  const count = view.getUint16(end + 10, true);
  const directory = view.getUint32(end + 16, true);
  const parts: Uint8Array<ArrayBuffer>[] = [src.subarray(0, directory)];
  let pos = directory;
  let size = 0;
  for (let i = 0; i < count; i++) {
    const head = 46 + view.getUint16(pos + 28, true) + view.getUint16(pos + 30, true);
    const length = head + view.getUint16(pos + 32, true);
    const entry = new Uint8Array(length + 12);
    entry.set(src.subarray(pos, pos + head));
    entry.set(src.subarray(pos + head, pos + length), head + 12);
    const out = new DataView(entry.buffer);
    out.setUint32(24, 0xffffffff, true);
    out.setUint16(30, view.getUint16(pos + 30, true) + 12, true);
    out.setUint16(head, 1, true);
    out.setUint16(head + 2, 8, true);
    out.setUint32(head + 4, view.getUint32(pos + 24, true), true);
    parts.push(entry);
    pos += length;
    size += entry.byteLength;
  }
  const tail = new DataView(new ArrayBuffer(56 + 20 + 22));
  tail.setUint32(0, 0x06064b50, true);
  tail.setUint32(4, 44, true);
  tail.setUint32(24, count, true);
  tail.setUint32(32, count, true);
  tail.setUint32(40, size, true);
  tail.setUint32(48, directory, true);
  tail.setUint32(56, 0x07064b50, true);
  tail.setUint32(64, directory + size, true);
  tail.setUint32(72, 1, true);
  tail.setUint32(76, 0x06054b50, true);
  tail.setUint16(84, 0xffff, true);
  tail.setUint16(86, 0xffff, true);
  tail.setUint32(88, 0xffffffff, true);
  tail.setUint32(92, 0xffffffff, true);
  return new Blob([...parts, new Uint8Array(tail.buffer)]);
}

describe('workbookFromBlob load limits', () => {
  test('rejects input bytes before reading the blob', async () => {
    const blob = await fixture();
    const read = spyOn(blob, 'arrayBuffer');
    try {
      await expect(workbookFromBlob(blob, { maxFileBytes: blob.size - 1 })).rejects.toThrow('maxFileBytes');
      expect(read).not.toHaveBeenCalled();
    } finally { read.mockRestore(); }
  });

  test('rejects declared ZIP entry sizes before parsing', async () => {
    const bytes = await (await fixture()).arrayBuffer();
    const view = new DataView(bytes);
    let central = -1;
    for (let pos = 0; pos + 46 <= bytes.byteLength; pos++) {
      if (view.getUint32(pos, true) === 0x02014b50) { central = pos; break; }
    }
    expect(central).toBeGreaterThan(0);
    view.setUint32(central + 24, 100_000_000, true);
    await expect(workbookFromBlob(new Blob([bytes]), { maxUncompressedBytes: 1_000_000 }))
      .rejects.toThrow('maxUncompressedBytes');
  });

  test('checks the total uncompressed size, not just individual entries', async () => {
    await expect(workbookFromBlob(await fixture(), { maxUncompressedBytes: 100 }))
      .rejects.toThrow('maxUncompressedBytes');
  });

  test('reads ZIP64 directories and tolerates bytes after the end record', async () => {
    const zip64 = await toZip64(await fixture());
    expect((await workbookFromBlob(zip64)).worksheets[0].getCell('A2').value).toBe(1);
    await expect(workbookFromBlob(zip64, { maxUncompressedBytes: 100 })).rejects.toThrow('maxUncompressedBytes');
    const padded = new Blob([await fixture(), new Uint8Array(16)]);
    expect((await workbookFromBlob(padded)).worksheets[0].getCell('A2').value).toBe(1);
  });

  test('rejects truncated ZIP directories and tolerates non-finite options', async () => {
    const blob = await fixture();
    await expect(workbookFromBlob(blob.slice(0, blob.size - 10))).rejects.toThrow('ZIP directory');
    const wb = await workbookFromBlob(blob, { maxFileBytes: NaN, maxUncompressedBytes: Infinity });
    expect(wb.worksheets[0].getCell('A2').value).toBe(1);
  });

  test.each([',', '\t'])('exports edited and omitted fields from a limited file separated by %j', async delimiter => {
    const blob = new Blob(['a,b,c\n1,2,3\n4,5,6\n7,8,"nine\nlines"'.replaceAll(',', delimiter)]);
    const limits = { maxRows: 2, maxCols: 2, headerRow: 'none' as const };
    const input = await workbookFromBlob(blob, limits);
    const doc = new XlsxWorkbookDocument(input, limits);
    doc.setCellValues('Sheet1', [{ rowId: 1, columnId: 'A', value: 99 }]);
    const file = await workbookFromBlob(await doc.toBlob());
    const sheet = file.getWorksheet('Sheet1');
    expect(sheet?.getCell('A2').value).toBe(99);
    expect(sheet?.getCell('C2').value).toBe(3);
    expect(sheet?.getCell('C4').value).toBe('nine\nlines');
    expect(input.worksheets[0]?.rowCount).toBe(2);
  });

  test('a limited CSV wider than Excel can be previewed and checked before export', async () => {
    const wb = await workbookFromBlob(new Blob(['0,KEEP' + ',x'.repeat(16383)]), { maxCols: 1 });
    const doc = new XlsxWorkbookDocument(wb, { headerRow: 'none' });
    expect(doc.sheet('Sheet1')?.columns).toHaveLength(1);
    doc.setCellValues('Sheet1', [{ rowId: 0, columnId: 'A', value: '=B1' }]);
    expect(doc.getValue('Sheet1', 0, 'A')).toBe('KEEP');
    expect(() => doc.toWorkbook()).toThrow('CSV data exceeds the Excel worksheet size');
  });

  test('only requested omitted fields are mapped during calculation and their values survive export', async () => {
    let calls = 0;
    const wb = readCsv('0,x,y\n1,z,w', { maxColumns: 1, map: (text, col) => col ? ++calls : Number(text) });
    const doc = new XlsxWorkbookDocument(wb, { headerRow: 'none' });
    doc.sheet('Sheet1');
    expect(calls).toBe(0);
    doc.setCellValues('Sheet1', [{ rowId: 0, columnId: 'A', value: '=B1' }]);
    expect(doc.getValue('Sheet1', 0, 'A')).toBe(1);
    expect(calls).toBe(1);
    const out = (await workbookFromBlob(await doc.toBlob())).worksheets[0]!;
    expect(out.getCell('A1').result).toBe(1);
    expect(out.getCell('B1').value).toBe(1);
    expect(calls).toBe(4);
  });

  test('omitted CSV formulas and quoted fields can be read out of order', () => {
    const csv = ['0,=B302+1', '0,"a\nb"', ...Array.from({ length: 300 }, (_, i) => `0,${i}`)].join('\n');
    const doc = new XlsxWorkbookDocument(readCsv(csv, { maxColumns: 1 }), { headerRow: 'none' });
    doc.setCellValues('Sheet1', [{ rowId: 0, columnId: 'A', value: '=B1' }]);
    expect(doc.getValue('Sheet1', 0, 'A')).toBe(300);
    doc.setCellValues('Sheet1', [{ rowId: 0, columnId: 'A', value: '=B2' }]);
    expect(doc.getValue('Sheet1', 0, 'A')).toBe('a\nb');
  });

  test('CSV row, column and cell limits bound the synthesized workbook', async () => {
    const blob = new Blob(['a,b,c,d\n1,2,3,4\n5,6,7,8\n9,10,11,12\n']);
    const rowLimited = await workbookFromBlob(blob, { maxRows: 2 });
    expect(rowLimited.worksheets[0].rowCount).toBe(2);
    expect(sheetToGridData(rowLimited.worksheets[0]).truncated).toEqual({ rowCount: 4, columnCount: 4 });
    const colLimited = await workbookFromBlob(blob, { maxCols: 2 });
    expect(colLimited.worksheets[0].columnCount).toBe(2);
    expect(sheetToGridData(colLimited.worksheets[0]).truncated).toEqual({ rowCount: 4, columnCount: 4 });
    const cellLimited = await workbookFromBlob(blob, { maxCells: 3 });
    expect(cellLimited.worksheets[0].rowCount).toBe(1);
    expect(cellLimited.worksheets[0].columnCount).toBe(3);
    expect(sheetToGridData(cellLimited.worksheets[0]).truncated).toEqual({ rowCount: 4, columnCount: 4 });
  });

  test('CSV export keeps omitted rows and columns alongside edits to the loaded cells', async () => {
    const limits = { maxRows: 2, maxCols: 2 };
    const wb = await workbookFromBlob(new Blob(['name,qty,extra\nA,1,"x,y"\nB,2,z']), limits);
    const doc = new XlsxWorkbookDocument(wb, { ...limits, headerRow: 'none' });
    doc.setCellValues('Sheet1', [{ rowId: 1, columnId: 'B', value: 10 }]);
    const saved = (await workbookFromBlob(await doc.toBlob())).getWorksheet('Sheet1')!;
    expect(['B2', 'C2', 'A3', 'B3', 'C3'].map(a => saved.getCell(a).value)).toEqual([10, 'x,y', 'B', 2, 'z']);
    expect(wb.worksheets[0]?.rowCount).toBe(2);
  });

  test('CSV fields, quoting and trailing newlines survive a limit boundary', async () => {
    const blob = new Blob(['"a\nb",c\n"",d\n']);
    const wb = await workbookFromBlob(blob, { maxRows: 2, maxCols: 2, maxCells: 4 });
    const out = sheetToGridData(wb.worksheets[0], { headerRow: 'none' });
    expect(out.rows.map((r) => [r.A, r.B])).toEqual([['a\nb', 'c'], ['', 'd']]);
    expect(out.truncated).toBeUndefined();
  });
});
