import { describe, expect, it } from 'bun:test';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { workbookFromBlob } from '../sheetMapper';
import { XlsxWorkbookDocument } from '../xlsxDocument';

const NAMES = [
  '<definedName name="_xlnm.Print_Area" localSheetId="1">\'Rate card\'!$A$1:$C$20</definedName>',
  '<definedName name="_xlnm.Print_Titles" localSheetId="0">Data!$1:$2</definedName>',
  '<definedName name="AllItems">Data!$A:$A</definedName>',
  '<definedName name="Limit" localSheetId="0">Data!$B$3</definedName>',
  '<definedName name="Limit" localSheetId="1">\'Rate card\'!$B$9</definedName>',
  '<definedName name="Recent" comment="last rows">OFFSET(Data!$A$2,0,0,COUNTA(Data!$A:$A)-1,1)</definedName>',
  '<definedName name="Region">"North &amp; South"</definedName>',
  '<definedName name="TaxRate" hidden="1">0.2</definedName>',
  '<definedName name="Total">Data!$B$2:$B$4</definedName>',
];

/** A two-sheet workbook whose `definedNames` are exactly the given XML. */
async function workbookBlob(names = NAMES): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('Data').addRows([['Item', 'Price'], ['Apples', 1], ['Pears', 2], ['Plums', 3]]);
  wb.addWorksheet('Rate card').addRow(['x']);
  const zip = await JSZip.loadAsync(await wb.xlsx.writeBuffer());
  const xml = await zip.file('xl/workbook.xml')?.async('string') ?? '';
  zip.file('xl/workbook.xml', xml.replace(/<definedNames\s*\/>|<definedNames>.*?<\/definedNames>/s, '').replace('</sheets>', `</sheets><definedNames>${names.join('')}</definedNames>`));
  return new Blob([await zip.generateAsync({ type: 'arraybuffer' })]);
}

async function namesIn(blob: Blob): Promise<string[]> {
  const xml = await (await JSZip.loadAsync(await blob.arrayBuffer())).file('xl/workbook.xml')?.async('string') ?? '';
  // Part of a valid file: one list, after the sheets and before the calculation settings.
  expect(xml.match(/<definedNames>/g)?.length ?? 0).toBeLessThanOrEqual(1);
  if (xml.includes('<calcPr')) expect(xml.indexOf('<definedNames>')).toBeLessThan(xml.indexOf('<calcPr'));
  return (xml.match(/<definedName .*?<\/definedName>/gs) ?? []).map((name) => name.replace(/&quot;/g, '"')).sort();
}

const open = async (names?: string[]) => new XlsxWorkbookDocument(await workbookFromBlob(await workbookBlob(names)));

describe('defined names in a saved workbook', () => {
  it('come back as they were: constants, formulas, whole columns, sheet scopes and print areas', async () => {
    const doc = await open();
    doc.setCellValues('Data', [{ rowId: 0, columnId: 'A', value: 'Oranges' }]);
    const saved = await doc.toBlob();
    expect(await namesIn(saved)).toEqual([...NAMES].sort());
    // And again from the saved file.
    expect(await namesIn(await new XlsxWorkbookDocument(await workbookFromBlob(saved)).toBlob())).toEqual([...NAMES].sort());
  });

  it('follow inserted rows on their own sheet', async () => {
    const doc = await open();
    doc.insertRows('Data', 0, 2);
    const names = await namesIn(await doc.toBlob());
    expect(names).toContain('<definedName name="Total">Data!$B$4:$B$6</definedName>');
    expect(names).toContain('<definedName name="Limit" localSheetId="0">Data!$B$5</definedName>');
    expect(names).toContain('<definedName name="Limit" localSheetId="1">\'Rate card\'!$B$9</definedName>');
    expect(names).toContain('<definedName name="Recent" comment="last rows">OFFSET(Data!$A$4,0,0,COUNTA(Data!$A:$A)-1,1)</definedName>');
    expect(names).toContain('<definedName name="TaxRate" hidden="1">0.2</definedName>');
  });

  it('leave changes made through ExcelJS alone', async () => {
    const workbook = await workbookFromBlob(await workbookBlob());
    workbook.definedNames.add("'Data'!$A$2:$A$4", 'Fruit');
    for (const cell of ['B2', 'B3', 'B4']) workbook.definedNames.remove(`Data!${cell}`, 'Total');
    const names = await namesIn(await new XlsxWorkbookDocument(workbook).toBlob());
    expect(names.some((name) => name.includes('name="Fruit"'))).toBe(true);
    expect(names.some((name) => name.includes('name="Total"'))).toBe(false);
    expect(names).toContain('<definedName name="TaxRate" hidden="1">0.2</definedName>');
  });

  it('drop names that point into another workbook, whose link is not saved', async () => {
    const doc = await open(['<definedName name="Linked">[1]Prices!$A$1</definedName>', '<definedName name="Sales2024">Sales[2024]</definedName>']);
    expect(await namesIn(await doc.toBlob())).toEqual(['<definedName name="Sales2024">Sales[2024]</definedName>']);
  });
});
