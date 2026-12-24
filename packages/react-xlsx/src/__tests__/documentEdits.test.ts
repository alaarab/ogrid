/** What an edited document saves: merges, results on other sheets, names in any case, and the kind of file. */
import { describe, expect, spyOn, test } from 'bun:test';
import { readDataValidations, validationSourceResolver, writeDataValidations } from '../dataValidation';
import { workbookFromGridData } from '../exportToXlsx';
import { streamWorkbook } from '../streamWorkbook';
import { readXlsx, saveXlsx, Workbook, writeXlsx } from '../workbook';
import { partsOf, patch } from '../workbook/__tests__/helpers';
import { XlsxWorkbookDocument } from '../xlsxDocument';
import { shownSheets } from '../XlsxWorkbookGrid';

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

describe('a block that starts in the header row', () => {
  const twoRowHeader = () => documentOf([['Name', 'Q1'], [null, 5], ['Ann', 7], ['Bo', 9]], (workbook) => workbook.getWorksheet('Data')?.mergeCells('A1:A2'), { headerRow: 'header' });

  test('makes way for what someone types under it', () => {
    const document = twoRowHeader();
    document.setCellValues('Data', [{ rowId: 0, columnId: 'A', value: 'typed' }]);
    const saved = readXlsx(writeXlsx(document.toWorkbook())).getWorksheet('Data');
    expect([saved?.getCell('A1').value, saved?.getCell('A2').value, saved?.merges]).toEqual(['Name', 'typed', []]);
    // Other edits leave it alone.
    const other = twoRowHeader();
    other.setCellValues('Data', [{ rowId: 1, columnId: 'A', value: 'typed' }]);
    expect(mergesOf(other)).toEqual(['A1:A2']);
  });

  test('stays in the way of arrays after other cells were merged', () => {
    const document = twoRowHeader();
    const accessor = document.formulaDataAccessor('Data');
    expect(accessor.isCellMerged?.(0, 0)).toBe(true);
    document.mergeCells('Data', { rowIds: [1, 2], columnIds: ['B'] });
    expect([accessor.isCellMerged?.(0, 0), accessor.isCellMerged?.(1, 1), accessor.isCellMerged?.(0, 1)]).toEqual([true, true, false]);
    document.unmergeCells('Data', { rowIds: [1], columnIds: ['B'] });
    expect([accessor.isCellMerged?.(0, 0), accessor.isCellMerged?.(1, 1)]).toEqual([true, false]);
  });
});

test('a value put under a new block is not saved', () => {
  const document = documentOf([[1, null], [3, 4]], undefined, { headerRow: 'none' });
  document.mergeCells('Data', { rowIds: [0], columnIds: ['A', 'B'] });
  document.setCellValues('Data', [{ rowId: 0, columnId: 'B', value: 'pasted' }]);
  expect(sheetXml(document)).not.toContain('r="B1" t=');
  expect(mergesOf(document)).toEqual(['A1:B1']);
});

test('results follow when a row goes', () => {
  const document = documentOf([[1], [2], [3], [{ formula: 'SUM(A1:A3)', result: 6 }]], undefined, { headerRow: 'none' });
  document.sheet('Data');
  document.deleteRows('Data', 0, 1);
  document.recordFormulaResults('Data', { updatedCells: [{ col: 0, row: 2, oldValue: 6, newValue: 5 }] } as never);
  expect(readXlsx(writeXlsx(document.toWorkbook())).getWorksheet('Data')?.getCell('A3').value).toEqual({ formula: 'SUM(A1:A2)', result: 5 });
  document.undo('Data');
  expect(document.toWorkbook().getWorksheet('Data')?.getCell('A4').value).toEqual({ formula: 'SUM(A1:A3)', result: 6 });
});

test('a formula that comes to empty text keeps that result', () => {
  const document = documentOf([[1, { formula: 'IF(A1=1,"","x")', result: '' }]], undefined, { headerRow: 'none' });
  document.setCellValues('Data', [{ rowId: 0, columnId: 'A', value: 1.5 }]);
  document.recordFormulaResults('Data', { updatedCells: [{ col: 1, row: 0, oldValue: '', newValue: '' }] } as never);
  expect(readXlsx(writeXlsx(document.toWorkbook())).getWorksheet('Data')?.getCell('B1').value).toEqual({ formula: 'IF(A1=1,"","x")', result: '' });
  const exported = workbookFromGridData([{ a: 1, b: '' }], [{ columnId: 'a', name: 'A' }, { columnId: 'b', name: 'B' }], (row, column) => row[column as 'a'], { formulas: [{ col: 1, row: 0, formula: '=IF(A1=1,"","x")' }] });
  expect(exported.worksheets[0]?.getCell('B2').value).toEqual({ formula: 'IF(A2=1,"","x")', result: '' });
});

test('new text in a cell with a link does not lead to the old address', () => {
  const document = documentOf([[{ text: 'old', hyperlink: 'https://old.example' }, { text: 'kept', hyperlink: 'https://kept.example' }]], undefined, { headerRow: 'none' });
  document.setCellValues('Data', [{ rowId: 0, columnId: 'A', value: 'https://new.example' }]);
  const sheet = document.toWorkbook().getWorksheet('Data');
  expect([sheet?.getCell('A1').value, sheet?.getCell('A1').hyperlink, sheet?.getCell('B1').hyperlink]).toEqual(['https://new.example', undefined, 'https://kept.example']);
});

test('tabs: a hidden first sheet stays out of sight while the rest is still loading', () => {
  const workbook = new Workbook();
  const [hidden, shown] = [workbook.addWorksheet('Hidden', { state: 'veryHidden' }), workbook.addWorksheet('Shown')];
  expect(shownSheets([hidden], undefined, true)).toEqual([]);
  expect(shownSheets([hidden], 'Hidden', true)).toEqual(['Hidden']);
  expect(shownSheets([hidden, shown], undefined, true)).toEqual(['Shown']);
  expect(shownSheets([hidden])).toEqual(['Hidden']);
});

describe('validation', () => {
  test('a list named on two sheets has the values of its own sheet', () => {
    const workbook = new Workbook();
    for (const name of ['A', 'B']) {
      workbook.addWorksheet(name).addRow([`${name}1`, `${name}2`]);
      workbook.definedNames.set('Choices', `${name}!$A$1:$B$1`, name);
    }
    for (const sheet of workbook.worksheets) expect(validationSourceResolver(sheet, {})('=Choices')).toEqual([`${sheet.name}1`, `${sheet.name}2`]);
  });

  test('a rule for some rows is saved in blocks, and the last rule for a cell wins', () => {
    const sheet = new Workbook().addWorksheet('Data');
    const items = Array.from({ length: 9 }, (_, i) => ({ __rowIdx: i, A: i }));
    const whole = (value: number) => ({ type: 'whole' as const, operator: 'equal' as const, value, columnIds: ['A'] });
    const layout = { rowCount: 9, columnCount: 2, headerPromoted: false };
    writeDataValidations(sheet, [
      { ...whole(1), rows: { start: 6, end: 8 } },
      { ...whole(2), rowFilter: (row: { A?: unknown }) => row.A !== 3 && Number(row.A) < 7 },
      { ...whole(3), columnIds: ['A', 'B'], rows: { start: 0, end: 0 } },
    ] as never, layout as never, items);
    expect(sheet.dataValidations.list().map(({ sqref, rule }) => [sqref, rule.formulae?.[0]])).toEqual([['A8:A9', 1], ['A2:A3 A5:A7', 2], ['A1:B1', 3]]);
    expect(readDataValidations(sheet, layout as never)).toHaveLength(4);
  });
});
