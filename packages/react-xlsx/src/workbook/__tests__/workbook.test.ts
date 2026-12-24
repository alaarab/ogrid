/** Parts of the engine that a grid leans on: saving and reading in turns, results, rules and names cell by cell. */
import { describe, expect, test } from 'bun:test';
import { readCsv, readXlsx, saveXlsx, Workbook, writeXlsx, XLSX_MIME_TYPE } from '../index';
import { patch } from './helpers';

function twoSheets(): Workbook {
  const workbook = new Workbook();
  workbook.addWorksheet('Data').addRows(Array.from({ length: 2000 }, (_, i) => [i, `text ${i}`]));
  workbook.addWorksheet('Sum').getCell('A1').value = { formula: 'SUM(Data!A1:A9)', result: 36 };
  return workbook;
}

describe('in turns, so that a page stays responsive', () => {
  test('saves the same file as in one go', async () => {
    const workbook = twoSheets();
    const blob = await saveXlsx(workbook);
    expect(blob.type).toBe(XLSX_MIME_TYPE);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(writeXlsx(workbook));
  });

  test('reads a sheet ahead of time', async () => {
    const [data] = readXlsx(writeXlsx(twoSheets())).worksheets;
    expect(data?.opened).toBeUndefined();
    await data?.load();
    expect(data?.opened).toBeDefined();
    expect(data?.getRow(2000).values).toEqual([undefined, 1999, 'text 1999'] as never);
  });

  test('stops when told to, and can still be read afterwards', async () => {
    const stop = new AbortController();
    stop.abort();
    const workbook = readXlsx(writeXlsx(twoSheets()));
    const [data] = workbook.worksheets;
    expect(saveXlsx(workbook, { signal: stop.signal })).rejects.toThrow(/abort/i);
    expect(data?.load(stop.signal)).rejects.toThrow(/abort/i);
    expect(data?.getCell('B3').value).toBe('text 2');
  });
});

test('a result can be set without touching its formula', () => {
  const cell = twoSheets().getWorksheet('Sum')?.getCell('A1');
  if (!cell) throw new Error('No cell');
  cell.result = new Date(Date.UTC(2024, 4, 6));
  expect(cell.formula).toBe('SUM(Data!A1:A9)');
  expect(cell.value).toMatchObject({ formula: 'SUM(Data!A1:A9)' });
  cell.result = 0;
  expect(cell.result).toBe(0);
  cell.result = undefined;
  expect(cell.value).toEqual({ formula: 'SUM(Data!A1:A9)' });
});

describe('validation rules', () => {
  function ruled() {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Data');
    return { workbook, sheet, saved: () => readXlsx(writeXlsx(workbook)).worksheets[0] as typeof sheet };
  }

  test('read as they apply to each cell', () => {
    const { sheet, saved } = ruled();
    sheet.dataValidations.add('B2:C9', { type: 'custom', formulae: ['B2>$A2'] });
    for (const at of [sheet, saved()]) {
      expect(at.getCell('B2').dataValidation?.formulae).toEqual(['B2>$A2']);
      expect(at.getCell('C5').dataValidation?.formulae).toEqual(['C5>$A5']);
    }
  });

  test('set cell by cell are one rule in the file', () => {
    const { sheet, saved } = ruled();
    for (let row = 2; row <= 9; row++) sheet.getCell(row, 2).dataValidation = { type: 'custom', formulae: [`B${row}>0`] };
    sheet.getCell('D4').dataValidation = { type: 'custom', formulae: ['B4>0'] };
    expect(saved().dataValidations.list().map(({ sqref }) => sqref)).toEqual(['B2:B9', 'D4']);
  });

  test('on dates have dates as bounds', () => {
    const { sheet, saved } = ruled();
    const day = new Date(Date.UTC(2024, 0, 31));
    sheet.getCell('A1').dataValidation = { type: 'date', operator: 'greaterThan', formulae: [day] };
    sheet.getCell('A2').dataValidation = { type: 'date', operator: 'between', formulae: ['TODAY()', 'B2'] };
    expect(saved().getCell('A1').dataValidation?.formulae).toEqual([day]);
    expect(saved().getCell('A2').dataValidation?.formulae).toEqual(['TODAY()', 'B2']);
  });

  test('come off some cells, or only some of them do', () => {
    const { sheet } = ruled();
    sheet.dataValidations.add('A1:A9', { type: 'whole', operator: 'greaterThan', formulae: [1] });
    sheet.dataValidations.add('B1:B9', { type: 'list', formulae: ['"a,b"'] });
    sheet.dataValidations.remove('A4:B5', (rule) => rule.type === 'whole');
    expect(sheet.dataValidations.list().map(({ sqref }) => sqref)).toEqual(['A1:A3 A6:A9', 'B1:B9']);
    sheet.dataValidations.remove(undefined, (rule) => rule.type === 'list');
    expect(sheet.dataValidations.list()).toHaveLength(1);
  });
});

test('single cells come off a named range', () => {
  const { definedNames } = twoSheets();
  definedNames.set('Total', 'Data!$A$1:$B$3,Sum!$A$1');
  definedNames.remove('Data!B2', 'Total');
  expect(definedNames.getRanges('Total').ranges.sort()).toEqual(['Data!$A$1:$B$1', 'Data!$A$2', 'Data!$A$3:$B$3', 'Sum!$A$1']);
  definedNames.remove('Data!A1:B3', 'Total');
  definedNames.remove('Sum!A1', 'Total');
  expect(definedNames.get('Total')).toBeUndefined();
});

test('a CSV file is read up to a limit, and its full size is known', () => {
  const sheet = (options: object) => readCsv('a,b,c\n1,2,3\n4,5,6\n7,8,9\n', options).worksheets[0];
  const small = sheet({ maxRows: 2, maxColumns: 2 });
  expect(small?.getSheetValues()).toEqual([undefined, [undefined, 'a', 'b'], [undefined, 1, 2]] as never);
  expect(small?.fullSize).toEqual({ rowCount: 4, columnCount: 3 });
  // Rows are taken whole.
  expect(sheet({ maxCells: 5 })?.getCell('C2').value).toBe(3);
  expect(sheet({ maxCells: 5 })?.getCell('A3').value).toBeNull();
  expect(sheet({})?.fullSize).toBeUndefined();
});

test('a file that starts with the letters PK is not a workbook because of that', () => {
  expect(() => readXlsx(new TextEncoder().encode('PK,Name\n1,a'))).toThrow();
  expect(patch(writeXlsx(twoSheets()), {}).subarray(0, 4)).toEqual(new Uint8Array([0x50, 0x4b, 3, 4]));
});

test('damaged shared strings are reported to everyone who asks', () => {
  const bytes = patch(writeXlsx(twoSheets()), { 'xl/sharedStrings.xml': (text) => text.replace('<si>', '<si><r><t>text</r></si><si>') });
  const workbook = readXlsx(bytes);
  for (let i = 0; i < 3; i++) expect(() => workbook.getWorksheet('Data')?.getCell('B1')).toThrow();
  expect(() => workbook.getWorksheet('Sum')?.getCell('A1')).toThrow();
});
