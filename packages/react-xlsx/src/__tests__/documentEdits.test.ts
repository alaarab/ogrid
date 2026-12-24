/** What an edited document saves: merges, results on other sheets, names in any case, and the kind of file. */
import { describe, expect, spyOn, test } from 'bun:test';
import { streamWorkbook } from '../streamWorkbook';
import { saveXlsx, Workbook, writeXlsx } from '../workbook';
import { partsOf, patch } from '../workbook/__tests__/helpers';
import { XlsxWorkbookDocument } from '../xlsxDocument';

const sheetXml = (document: XlsxWorkbookDocument) => partsOf(document.toWorkbook())['xl/worksheets/sheet1.xml'] ?? '';
const mergesOf = (document: XlsxWorkbookDocument) => [...sheetXml(document).matchAll(/<mergeCell ref="([^"]+)"/g)].map((match) => match[1]);

function documentOf(rows: unknown[][], change?: (workbook: Workbook) => void, options = {}): XlsxWorkbookDocument {
  const workbook = new Workbook();
  workbook.addWorksheet('Data').addRows(rows as never);
  change?.(workbook);
  return new XlsxWorkbookDocument(workbook, options);
}

describe('merging cells', () => {
  const merged = () => {
    const document = documentOf([[1, 2], [3, 4]], undefined, { headerRow: 'none' });
    document.mergeCells('Data', { rowIds: [0], columnIds: ['A', 'B'] });
    return document;
  };

  test('the values it covers are gone from the file too', () => {
    const document = merged();
    expect(mergesOf(document)).toEqual(['A1:B1']);
    expect(document.toWorkbook().getWorksheet('Data')?.findCell(1, 2)?.stored ?? null).toBeNull();
    expect(sheetXml(document)).not.toContain('<v>2</v>');
  });

  test('and stay gone when the block is moved and taken apart', () => {
    const document = merged();
    document.insertRows('Data', 0, 1);
    document.unmergeCells('Data', { rowIds: [1], columnIds: ['A'] });
    expect(document.toWorkbook().getWorksheet('Data')?.getRow(2).values.slice(1)).toEqual([1]);
  });

  test('a cell of a block taken apart can get a value', () => {
    const document = documentOf([[1, null], [3, 4]], (workbook) => workbook.getWorksheet('Data')?.mergeCells('A1:B1'), { headerRow: 'none' });
    document.unmergeCells('Data', { rowIds: [0], columnIds: ['A'] });
    document.setCellValues('Data', [{ rowId: 0, columnId: 'B', value: 9 }]);
    expect(mergesOf(document)).toEqual([]);
    expect(document.toWorkbook().getWorksheet('Data')?.getCell('B1').value).toBe(9);
  });

  test('never overlaps a block that starts in the header row', () => {
    const document = documentOf([['Name', 'City'], [null, 'Oslo'], ['Ann', 'Rome']], (workbook) => workbook.getWorksheet('Data')?.mergeCells('A1:A2'), { headerRow: 'header' });
    document.mergeCells('Data', { rowIds: [0, 1], columnIds: ['A', 'B'] });
    expect(mergesOf(document)).toEqual(['A2:B3']);
  });

  test('leaves blocks alone that reach past the loaded rows', () => {
    const rows = Array.from({ length: 8 }, (_, i) => [null, i, i]);
    const document = documentOf(rows, (workbook) => workbook.getWorksheet('Data')?.mergeCells('A3:A8'), { headerRow: 'none', maxRows: 4 });
    document.mergeCells('Data', { rowIds: [0], columnIds: ['B', 'C'] });
    expect(mergesOf(document).sort()).toEqual(['A3:A8', 'B1:C1']);
  });
});

test('Excel works out results again on sheets that were not opened', () => {
  const document = documentOf([[1]], (workbook) => { workbook.addWorksheet('Other').getCell('A1').value = { formula: 'Data!A1*2', result: 2 }; }, { headerRow: 'none' });
  expect(partsOf(document.toWorkbook())['xl/workbook.xml']).not.toContain('fullCalcOnLoad');
  document.setCellValues('Data', [{ rowId: 0, columnId: 'A', value: 10 }]);
  expect(partsOf(document.toWorkbook())['xl/workbook.xml']).toContain('fullCalcOnLoad="1"');
});

test('a sheet is the same one in any case', async () => {
  const document = documentOf([[1]], undefined, { headerRow: 'none' });
  await document.loadSheet('DATA');
  document.setCellValues('data', [{ rowId: 0, columnId: 'A', value: 10 }]);
  expect(document.sheet('Data')?.rows[0]?.A).toBe(10);
  document.insertRows('daTa', 0, 1);
  document.setCellValues('Data', [{ rowId: 0, columnId: 'A', value: 5 }]);
  expect(document.toWorkbook().getWorksheet('Data')?.getColumn('A').values.slice(1)).toEqual([5, 10]);
  document.undo('data');
  document.undo('DATA');
  expect(document.sheet('Data')?.rows.map((row) => row.A)).toEqual([10]);
});

describe('the kind of file', () => {
  const MAIN = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
  const kinds = { xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.main+xml', xltx: MAIN.replace('.sheet.', '.template.'), xltm: 'application/vnd.ms-excel.template.macroEnabled.main+xml' };
  const fileOf = (kind: keyof typeof kinds) => {
    const workbook = new Workbook();
    workbook.addWorksheet('Data').addRow([1]);
    return new Blob([patch(writeXlsx(workbook), { '[Content_Types].xml': (text) => text.replace(MAIN, kinds[kind]) }) as Uint8Array<ArrayBuffer>]);
  };
  /** Names of the files that were downloaded meanwhile. */
  async function downloads(run: () => Promise<void>): Promise<string[]> {
    const names: string[] = [];
    const click = spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    try { await run(); } finally { click.mockRestore(); }
    return names;
  }

  test.each([['xlsm', 'xlsm', 'xlsm'], ['xltx', 'xltx', 'xlsx'], ['xltm', 'xltm', 'xlsm']] as const)('%s: the name of a download fits', async (kind, asItWas, saved) => {
    const streamed = await streamWorkbook(fileOf(kind));
    expect(await downloads(() => streamed.download('Budget.xlsx'))).toEqual([`Budget.${asItWas}`]);
    const document = await streamed.loadDocument();
    document.setCellValues('Data', [{ rowId: 0, columnId: 'A', value: 2 }]);
    expect(await downloads(async () => { await document.download('Budget.xlsx'); await document.download(); await streamed.download('Budget.XLSX'); }))
      .toEqual([`Budget.${saved}`, `workbook.${saved}`, `Budget.${saved}`]);
    // A template that was filled in is a workbook.
    expect(partsOf(document.toWorkbook())['[Content_Types].xml']).toContain(saved === 'xlsm' ? kinds.xlsm : MAIN);
  });

  test('without macros the name stays, and one that claims macros is corrected', async () => {
    const document = documentOf([[1]]);
    expect(await downloads(async () => { await document.download('a.b.xlsx'); await document.download('Budget'); await document.download('Budget.xlsm'); })).toEqual(['a.b.xlsx', 'Budget', 'Budget.xlsx']);
    const streamed = await streamWorkbook(await saveXlsx(document.workbook));
    expect(await downloads(() => streamed.download())).toEqual(['workbook.xlsx']);
  });
});
