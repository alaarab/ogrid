import { Blob } from 'node:buffer';
import { expect, test } from 'bun:test';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { parseXml } from '../workbook/xml';
import { streamWorkbook } from '../streamWorkbook';
import { workbookFromBlob } from '../loadWorkbook';
import { dynamicArrayFixture } from './fixtures/dynamicArrayWorkbook';
import { mediaWorkbookBlob, PNG } from './fixtures/mediaWorkbook';
import { diskRoundTrip } from './fixtures/xlsxFile';

test('a large sheet arrives in parts, and its document keeps the sheet order and the last row', async () => {
  const wb = new ExcelJS.Workbook();
  const removed = wb.addWorksheet('Removed');
  const sheet = wb.addWorksheet('Large');
  wb.removeWorksheet(removed.id);
  for (let i = 1; i <= 20_000; i++) sheet.addRow([`row-${i}`, i, `${i} of many different texts`]);
  wb.addWorksheet('Other').addRow(['last sheet']);
  const blob = await diskRoundTrip(new Blob([await wb.xlsx.writeBuffer()]) as globalThis.Blob);
  const parts: number[] = [];
  const streamed = await streamWorkbook(blob, { headerRow: 'none', onChunk: ({ sheet, rows }) => { if (sheet.name === 'Large') parts.push(rows.length); } });
  expect(parts.length).toBeGreaterThan(2);
  expect(parts.reduce((sum, rows) => sum + rows, 0)).toBe(20_000);
  // Before there is a document, saving gives back the file itself.
  expect(await streamed.toBlob()).toBe(blob);
  const doc = await streamed.loadDocument();
  expect(doc.sheetNames).toEqual(['Large', 'Other']);
  doc.setCellValues('Large', [{ rowId: 19_999, columnId: 'B', value: 2000 }]);
  const reread = await workbookFromBlob(await diskRoundTrip(await streamed.toBlob()));
  expect(reread.getWorksheet('Large')!.getCell('A20000').value).toBe('row-20000');
  expect(reread.getWorksheet('Large')!.getCell('B20000').value).toBe(2000);
}, 20000);

test('dynamic arrays keep their results outside the loaded rows, and stay dynamic after a structure edit', async () => {
  const streamed = await streamWorkbook(await diskRoundTrip(await dynamicArrayFixture()), { headerRow: 'none', maxRows: 2 });
  const doc = await streamed.loadDocument();
  const state = doc.sheet('Arrays')!;
  expect(state.rows[0]!.B).toBe('=SEQUENCE(A1)');
  expect(state.rows[1]!.B).toBe('');
  expect(doc.getValue('Arrays', 1, 'B')).toBe(2);
  const { engine, accessor } = doc.formulaEngine('Arrays')!;
  expect([engine.getValue(1, 2, 'Arrays'), accessor.getCellValue(1, 2)]).toEqual([3, null]);
  doc.insertColumns('Arrays', 0);
  const exported = await diskRoundTrip(await doc.toBlob());
  const reread = await workbookFromBlob(exported);
  expect(reread.getWorksheet('Arrays')!.getCell('C3').value).toBe(3);
  const zip = await JSZip.loadAsync(await exported.arrayBuffer());
  expect(zip.file('xl/metadata.xml')).not.toBeNull();
  const xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  expect(xml).toMatch(/<c r="C1"[^>]*cm="2"/);
  expect(xml).toContain('ref="C1:C3"');
}, 20000);

test('images, charts and pivots of a streamed file survive an edit and an export', async () => {
  const original = await diskRoundTrip(await mediaWorkbookBlob({ externalConnection: true }));
  const streamed = await streamWorkbook(original);
  const doc = await streamed.loadDocument();
  doc.setCellValues('Sales', [{ rowId: 0, columnId: 'B', value: 99 }]);
  const exported = await diskRoundTrip(await streamed.toBlob());
  const reread = await workbookFromBlob(exported);
  const sales = reread.getWorksheet('Sales')!;
  expect(sales.getCell('B2').value).toBe(99);
  expect(sales.getImages()).toHaveLength(1);
  expect(Buffer.from(reread.getImage(sales.getImages()[0]!.imageId)!.buffer as Uint8Array).toString('base64')).toBe(PNG);
  const before = await JSZip.loadAsync(await original.arrayBuffer());
  const after = await JSZip.loadAsync(await exported.arrayBuffer());
  for (const path of ['xl/charts/chart1.xml', 'xl/pivotTables/pivotTable1.xml', 'xl/pivotCache/pivotCacheRecords1.xml', 'xl/connections.xml']) {
    expect(after.file(path)).not.toBeNull();
    expect(parseXml(await after.file(path)!.async('string'))).toEqual(parseXml(await before.file(path)!.async('string')));
  }
}, 20000);
