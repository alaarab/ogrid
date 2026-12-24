import { describe, expect, it } from 'bun:test';
import { Workbook, writeXlsx } from '../workbook';
import JSZip from 'jszip';
import { workbookFromBlob } from '../loadWorkbook';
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
  const wb = new Workbook();
  wb.addWorksheet('Data').addRows([['Item', 'Price'], ['Apples', 1], ['Pears', 2], ['Plums', 3]]);
  wb.addWorksheet('Rate card').addRow(['x']);
  const zip = await JSZip.loadAsync(writeXlsx(wb));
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

  it('include changes made on the workbook itself', async () => {
    const workbook = await workbookFromBlob(await workbookBlob());
    workbook.definedNames.add("'Data'!$A$2:$A$4", 'Fruit');
    for (const cell of ['B2', 'B3', 'B4']) workbook.definedNames.remove(`Data!${cell}`, 'Total');
    const names = await namesIn(await new XlsxWorkbookDocument(workbook).toBlob());
    expect(names.some((name) => name.includes('name="Fruit"'))).toBe(true);
    expect(names.some((name) => name.includes('name="Total"'))).toBe(false);
    expect(names).toContain('<definedName name="TaxRate" hidden="1">0.2</definedName>');
  });

  it('that point into another workbook stay, with the link to that workbook', async () => {
    const names = ['<definedName name="Linked">[1]Prices!$A$1</definedName>', '<definedName name="Sales2024">Sales[2024]</definedName>'];
    const zip = await JSZip.loadAsync(await (await workbookBlob(names)).arrayBuffer());
    const change = async (path: string, from: string, to: string) => { zip.file(path, (await zip.file(path)!.async('string')).replace(from, to)); };
    const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const root = '<externalLink xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><externalBook xmlns:r="' + office + '" r:id="rId1"><sheetNames><sheetName val="Prices"/></sheetNames></externalBook></externalLink>';
    const relation = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="${office}/${type}" Target="${target}"`;
    zip.file('xl/externalLinks/externalLink1.xml', root);
    zip.file('xl/externalLinks/_rels/externalLink1.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relation('rId1', 'externalLinkPath', 'prices.xlsx')} TargetMode="External"/></Relationships>`);
    await change('xl/_rels/workbook.xml.rels', '</Relationships>', `${relation('rIdLink', 'externalLink', 'externalLinks/externalLink1.xml')}/></Relationships>`);
    await change('[Content_Types].xml', '</Types>', '<Override PartName="/xl/externalLinks/externalLink1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.externalLink+xml"/></Types>');
    await change('xl/workbook.xml', '<definedNames>', '<externalReferences><externalReference r:id="rIdLink"/></externalReferences><definedNames>');
    const doc = new XlsxWorkbookDocument(await workbookFromBlob(new Blob([await zip.generateAsync({ type: 'arraybuffer' })])));
    doc.setCellValues('Data', [{ rowId: 0, columnId: 'A', value: 'Oranges' }]);
    const saved = await doc.toBlob();
    expect(await namesIn(saved)).toEqual(names);
    const out = await JSZip.loadAsync(await saved.arrayBuffer());
    expect(await out.file('xl/externalLinks/externalLink1.xml')!.async('string')).toBe(root);
    expect(await out.file('xl/externalLinks/_rels/externalLink1.xml.rels')!.async('string')).toContain('prices.xlsx');
    expect(await out.file('xl/workbook.xml')!.async('string')).toContain('<externalReference ');
  });
});
