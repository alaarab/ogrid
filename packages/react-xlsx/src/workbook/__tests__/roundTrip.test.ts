/** What we write, read back by us and by ExcelJS; and what ExcelJS writes, read by us. */
import { describe, expect, test } from 'bun:test';
import ExcelJS from 'exceljs';
import { readXlsx, Workbook, writeXlsx, type CellInput, type CellStyle } from '../index';
import { fromExcelJs, partsOf, patch, PNG, withExcelJs, zipEntries } from './helpers';
import { imageRange } from '../../__tests__/fixtures/excelJsTypes';

const again = (workbook: Workbook) => readXlsx(writeXlsx(workbook));
const first = (workbook: Workbook) => {
  const [sheet] = workbook.worksheets;
  if (!sheet) throw new Error('No worksheet');
  return sheet;
};

describe('cell values', () => {
  const values: Array<[string, CellInput]> = [
    ['text', 'plain'], ['text with markup', 'a < b & "c" > d'], ['text with spaces at its ends', '  x '], ['line breaks', 'one\ntwo'],
    ['control characters', 'a\u0001b'], ['text that looks like an escape', '_x0041_'], ['emoji', '👩‍👧 ok'], ['empty text', ''],
    ['zero', 0], ['negative', -12.5], ['tiny', 1.5e-300], ['huge', 1e300], ['many digits', 0.1 + 0.2],
    ['true', true], ['false', false], ['error', { error: '#DIV/0!' }], ['date', new Date('2024-02-29T00:00:00Z')], ['date and time', new Date('2024-02-29T13:45:30Z')],
    ['rich text', { richText: [{ text: 'bold', font: { bold: true } }, { text: ' and not' }] }],
    ['formula', { formula: 'SUM(B1:B2)', result: 3 }], ['formula with text result', { formula: '"a"&"<"', result: 'a<' }],
    ['formula with result 0', { formula: 'B1-B1', result: 0 }], ['formula with result false', { formula: 'FALSE()', result: false }],
    ['formula with an error', { formula: '1/0', result: { error: '#DIV/0!' } }], ['formula without result', { formula: 'NOW()' }],
    ['array formula', { formula: 'SUM(B1:B2*C1:C2)', shareType: 'array', ref: 'A1', result: 5 }],
  ];
  test.each(values)('%s', (_, value) => {
    const workbook = new Workbook();
    workbook.addWorksheet('S').getCell('A1').value = value;
    expect(first(again(workbook)).getCell('A1').value).toEqual(value as never);
  });

  test('a date without a format gets one, so it stays a date', async () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    sheet.getCell('A1').value = new Date('2024-02-29T00:00:00Z');
    sheet.getCell('A2').value = new Date('2024-02-29T06:00:00Z');
    sheet.getCell('A2').font = { bold: true };
    expect(sheet.getCell('A1').text).toBe('02-29-24');
    const bytes = writeXlsx(workbook);
    expect(first(readXlsx(bytes)).getCell('A1').numFmt).toBe('mm-dd-yy');
    expect(first(readXlsx(bytes)).getCell('A2').style).toMatchObject({ numFmt: 'm/d/yy h:mm', font: { bold: true } });
    expect((await withExcelJs(bytes)).worksheets[0]?.getCell('A1').value).toEqual(new Date('2024-02-29T00:00:00Z'));
  });

  test('workbooks that count days from 1904', async () => {
    const workbook = new Workbook();
    workbook.properties.date1904 = true;
    workbook.addWorksheet('S').getCell('A1').value = new Date('2024-02-29T00:00:00Z');
    const bytes = writeXlsx(workbook);
    expect(partsOf(bytes)['xl/worksheets/sheet1.xml']).toContain('<v>43889</v>');
    expect(first(readXlsx(bytes)).getCell('A1').value).toEqual(new Date('2024-02-29T00:00:00Z'));
    expect((await withExcelJs(bytes)).worksheets[0]?.getCell('A1').value).toEqual(new Date('2024-02-29T00:00:00Z'));
  });

  test('text longer than Excel can hold is cut off instead of giving a file Excel rejects', () => {
    const workbook = new Workbook();
    workbook.addWorksheet('S').getCell('A1').value = 'x'.repeat(40_000);
    expect(first(again(workbook)).getCell('A1').value).toHaveLength(32_767);
  });

  test('shared formulas are stored once and read as each cell has them', async () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    sheet.fillFormula('C1:C3', 'A1*$B$1', [1, 2, 3]);
    const bytes = writeXlsx(workbook);
    expect(partsOf(bytes)['xl/worksheets/sheet1.xml']?.match(/A1\*\$B\$1/g)).toHaveLength(1);
    expect(first(readXlsx(bytes)).getCell('C3')).toMatchObject({ formula: 'A3*$B$1', result: 3 });
    expect((await withExcelJs(bytes)).worksheets[0]?.getCell('C3').formula).toBe('A3*$B$1');
  });

  test('formulas that spill are told apart from ones typed with Ctrl+Shift+Enter', () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    sheet.getCell('A1').value = { formula: 'SEQUENCE(3)', shareType: 'array', ref: 'A1:A3', dynamic: true, result: 1 };
    sheet.getCell('C1').value = { formula: 'SUM(A1:A3)', shareType: 'array', ref: 'C1', result: 6 };
    const parts = partsOf(workbook);
    expect(parts['xl/metadata.xml']).toContain('fDynamic="1"');
    expect(parts['xl/worksheets/sheet1.xml']).toContain('_xlfn.SEQUENCE(3)');
    const read = first(again(workbook));
    expect(read.getCell('A1').value).toMatchObject({ dynamic: true });
    expect(read.getCell('C1').value).not.toHaveProperty('dynamic');
  });
});

describe('looks', () => {
  test('table header and total styles follow their columns and new cells start with their own style', () => {
    const book = new Workbook();
    const sheet = book.addWorksheet('Data');
    sheet.addTable({ name: 'Names', ref: 'A1', columns: [{ name: 'Name' }], rows: [['Ada']], totalsRow: true });
    sheet.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF0000' } };
    sheet.getCell('A2').numFmt = '0.000';
    sheet.getCell('A3').font = { bold: true };
    const imported = again(book);
    const data = first(imported);
    data.getTable('Names')!.addColumn({ name: 'Index', style: { numFmt: '0.00' } }, [1], 0);
    const out = first(again(imported));
    expect(out.getCell('B1').fill).toMatchObject({ fgColor: { argb: 'FFFF0000' } });
    expect(out.getCell('B2').numFmt).toBe('0.000');
    expect(out.getCell('B3').font?.bold).toBe(true);
    expect(out.getCell('A1').fill ?? {}).not.toMatchObject({ fgColor: { argb: 'FFFF0000' } });
    expect(out.getCell('A2').numFmt).toBe('0.00');
    expect(out.getCell('A3').font?.bold).not.toBe(true);
  });

  test('moved table formulas do not keep a result from another row', () => {
    const book = new Workbook();
    const sheet = book.addWorksheet('Data');
    sheet.getCell('C2').value = 10;
    sheet.getCell('C3').value = 20;
    const table = sheet.addTable({ name: 'Amounts', ref: 'A1', columns: [{ name: 'Value' }], rows: [[{ formula: 'C2', result: 10 }]] });
    table.addRow(['new'], 0);
    const moved = first(again(book)).getCell('A3');
    expect(moved.formula).toBe('C3');
    expect([20, undefined]).toContain(moved.result);
  });

  const style: CellStyle = {
    numFmt: '#,##0.00 "kg"',
    font: { name: 'Arial', size: 9, bold: true, italic: true, underline: 'double', strike: true, color: { argb: 'FF112233' }, family: 2 },
    fill: { type: 'pattern', pattern: 'lightUp', fgColor: { argb: 'FFFF0000' }, bgColor: { theme: 4, tint: 0.4 } },
    border: { top: { style: 'thin', color: { argb: 'FF00FF00' } }, left: { style: 'mediumDashed' }, diagonal: { style: 'hair', up: true } },
    alignment: { horizontal: 'right', vertical: 'top', wrapText: true, indent: 2, textRotation: 45 },
    protection: { locked: false },
  };
  test('every part of a style survives, for us and for ExcelJS', async () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    sheet.getCell('A1').value = 1;
    sheet.getCell('A1').style = style;
    sheet.getCell('A2').fill = { type: 'gradient', gradient: 'angle', degree: 90, stops: [{ position: 0, color: { argb: 'FFFFFFFF' } }, { position: 1, color: { argb: 'FF000000' } }] };
    const bytes = writeXlsx(workbook);
    expect(first(readXlsx(bytes)).getCell('A1').style).toEqual(style);
    const other = (await withExcelJs(bytes)).worksheets[0];
    expect(other?.getCell('A1').style).toMatchObject({ numFmt: style.numFmt, font: style.font, border: { top: style.border?.top, left: { style: 'mediumDashed' } }, alignment: style.alignment } as object);
    expect(other?.getCell('A2').fill).toMatchObject({ type: 'gradient', degree: 90 });
  });

  test('changing one property of a cell leaves the cells that looked the same alone', () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    for (const at of ['A1', 'B1']) sheet.getCell(at).font = { bold: true };
    sheet.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF0000' } };
    expect(sheet.getCell('A1').font).toEqual({ bold: true });
    expect(sheet.getCell('B1').fill).toBeUndefined();
  });

  test('sizes, groups and hidden rows and columns', async () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    sheet.getColumn('B').width = 30.5;
    sheet.getColumn('C').hidden = true;
    sheet.getColumn('D').outlineLevel = 1;
    sheet.getRow(2).height = 42;
    sheet.getRow(3).hidden = true;
    sheet.getRow(4).outlineLevel = 2;
    const bytes = writeXlsx(workbook);
    const read = first(readXlsx(bytes));
    const other = (await withExcelJs(bytes)).worksheets[0];
    for (const it of [read, other]) {
      expect(it?.getColumn('B').width).toBe(30.5);
      expect(it?.getColumn('C').hidden).toBe(true);
      expect(it?.getColumn('D').outlineLevel).toBe(1);
      expect(it?.getRow(2).height).toBe(42);
      expect(it?.getRow(3).hidden).toBe(true);
      expect(it?.getRow(4).outlineLevel).toBe(2);
    }
  });
});

describe('what hangs on a sheet', () => {
  function rich(): Workbook {
    const workbook = new Workbook();
    workbook.creator = 'Someone';
    workbook.title = 'T & <T>';
    workbook.created = new Date('2024-01-02T03:04:05Z');
    const sheet = workbook.addWorksheet("Q1's Data", { views: [{ state: 'frozen', ySplit: 1, xSplit: 1 }], properties: { tabColor: { argb: 'FFFF0000' } } });
    sheet.addRows([['Name', 'Amount'], ['a', 1], ['b', 2], ['c', 3]]);
    sheet.getCell('D1').value = { text: 'web', hyperlink: 'https://example.com/a b?x=1&y=2#part', tooltip: 'Tip' };
    sheet.getCell('D2').value = { text: 'place', hyperlink: "#'Other'!A1" };
    sheet.getCell('A2').note = { texts: [{ text: 'Bold ', font: { bold: true } }, { text: 'note' }], author: 'Me' };
    // Empty until its note is read.
    sheet.getCell('F9').note = 'on an empty cell';
    sheet.getCell('A6').value = 'merged';
    sheet.mergeCells('A6:B7');
    sheet.dataValidations.add('B2:B4', { type: 'decimal', operator: 'between', formulae: [0, 10], showErrorMessage: true, errorTitle: 'No', error: 'Between 0 and 10' });
    sheet.dataValidations.add('C2', { type: 'list', formulae: ['Other!$A$1:$A$3'], allowBlank: true });
    sheet.addConditionalFormatting({ ref: 'B2:B4', rules: [
      { type: 'cellIs', operator: 'greaterThan', formulae: [2], style: { font: { color: { argb: 'FFFF0000' } } } },
      { type: 'dataBar', cfvo: [{ type: 'min' }, { type: 'max' }], color: { argb: 'FF638EC6' } },
      { type: 'iconSet', iconSet: '3Arrows', cfvo: [{ type: 'percent', value: 0 }, { type: 'percent', value: 33 }, { type: 'percent', value: 67 }] },
    ] });
    sheet.addTable({ name: 'Sales', ref: 'H1', totalsRow: true, columns: [{ name: 'Item' }, { name: 'Qty', totalsRowFunction: 'sum' }], rows: [['x', 1], ['y', 2]] });
    const image = workbook.addImage({ extension: 'png', base64: PNG });
    sheet.addImage(image, 'L2:M5');
    sheet.addImage(image, { tl: { col: 14.5, row: 1.25 }, ext: { width: 40, height: 30 }, hyperlinks: { hyperlink: 'https://x.org' } });
    sheet.addBackgroundImage(image);
    sheet.pageSetup = { orientation: 'landscape', printArea: 'A1:E6', printTitlesRow: '1:1', fitToPage: true, fitToHeight: 0 };
    sheet.headerFooter = { oddHeader: '&CTitle' };
    sheet.autoFilter = 'A1:B4';
    sheet.getRow(3).addPageBreak();
    workbook.addWorksheet('Other', { state: 'hidden' }).addRows([['p'], ['q'], ['r']]);
    workbook.definedNames.add("'Q1''s Data'!B2:B4", 'Amounts');
    workbook.definedNames.set('Rate', '0.2');
    return workbook;
  }
  function check(workbook: Workbook): void {
    const sheet = first(workbook);
    expect(workbook).toMatchObject({ creator: 'Someone', title: 'T & <T>', created: new Date('2024-01-02T03:04:05Z') });
    expect(sheet.name).toBe("Q1's Data");
    expect(sheet.tabColor).toEqual({ argb: 'FFFF0000' });
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', xSplit: 1, ySplit: 1 });
    const { value, hyperlink = '', tooltip } = sheet.getCell('D1');
    // A space is only written as %20 on saving.
    expect({ value, hyperlink: decodeURI(hyperlink), tooltip }).toEqual({ value: 'web', hyperlink: 'https://example.com/a b?x=1&y=2#part', tooltip: 'Tip' });
    expect(sheet.getCell('D2').hyperlink).toBe("#'Other'!A1");
    expect(sheet.getCell('A2').note).toMatchObject({ texts: [{ text: 'Bold ', font: { bold: true } }, { text: 'note' }], author: 'Me' });
    expect(sheet.getCell('F9').note?.texts.map(({ text }) => text)).toEqual(['on an empty cell']);
    expect(sheet.merges).toEqual(['A6:B7']);
    expect(sheet.getCell('B7').value).toBe('merged');
    expect(sheet.getCell('B3').dataValidation).toMatchObject({ type: 'decimal', operator: 'between', formulae: [0, 10], error: 'Between 0 and 10' });
    expect(sheet.getCell('C2').dataValidation).toMatchObject({ type: 'list', formulae: ['Other!$A$1:$A$3'] });
    expect(sheet.conditionalFormattings.flatMap(({ rules }) => rules.map(({ type }) => type))).toEqual(['cellIs', 'dataBar', 'iconSet']);
    expect(sheet.conditionalFormattings[0]?.rules[0]?.style?.font?.color).toEqual({ argb: 'FFFF0000' });
    const table = sheet.getTable('Sales');
    expect(table).toMatchObject({ ref: 'H1:I4', totalsRow: true });
    expect(sheet.getCell('I4').value).toMatchObject({ formula: 'SUBTOTAL(109,Sales[Qty])' });
    expect(sheet.getImages()).toHaveLength(2);
    expect(sheet.getImages()[1]?.range).toMatchObject({ ext: { width: 40, height: 30 }, hyperlinks: { hyperlink: 'https://x.org' } });
    expect(sheet.getImages()[1]?.range.tl.col).toBeCloseTo(14.5, 2);
    expect(sheet.getImages()[1]?.range.tl.row).toBeCloseTo(1.25, 2);
    expect(sheet.pageSetup).toMatchObject({ orientation: 'landscape', printArea: 'A1:E6', printTitlesRow: '1:1', fitToPage: true });
    expect(sheet.headerFooter.oddHeader).toBe('&CTitle');
    expect(sheet.autoFilter).toBe('A1:B4');
    expect(sheet.rowBreaks).toMatchObject([{ id: 3 }]);
    expect(workbook.getWorksheet('Other')?.state).toBe('hidden');
    expect(workbook.definedNames.get('Amounts')?.formula).toBe("'Q1''s Data'!$B$2:$B$4");
    expect(workbook.definedNames.get('Rate')?.formula).toBe('0.2');
  }

  test('comes back the same, however often it is saved', () => {
    const once = again(rich());
    check(once);
    const twice = again(once);
    check(twice);
  });

  test('makes a package without gaps or strays, new and copied', () => {
    const bytes = writeXlsx(rich());
    // Readers that take the first part first want to know the types before anything else.
    expect(zipEntries(bytes).slice(0, 2)).toEqual(['[Content_Types].xml', '_rels/.rels']);
    expect(zipEntries(writeXlsx(readXlsx(bytes))).sort()).toEqual(zipEntries(bytes).sort());
  });

  test('is all there for ExcelJS too', async () => {
    const other = await withExcelJs(writeXlsx(rich()));
    const sheet = other.getWorksheet("Q1's Data");
    if (!sheet) throw new Error('No sheet');
    expect(other.creator).toBe('Someone');
    expect(sheet.getCell('A2').note).toMatchObject({ texts: [{ text: 'Bold ' }, { text: 'note' }] });
    expect(sheet.getCell('B3').dataValidation).toMatchObject({ type: 'decimal', formulae: [0, 10] });
    expect(sheet.getTable('Sales')).toBeDefined();
    expect(sheet.getImages()).toHaveLength(2);
    expect(sheet.pageSetup).toMatchObject({ printArea: 'A1:E6', printTitlesRow: '1:1' });
    expect(sheet.getCell('B7').isMerged).toBe(true);
    expect(other.getWorksheet('Other')?.state).toBe('hidden');
  });

  test('copies share nothing that can change', () => {
    const workbook = rich();
    const copy = workbook.clone();
    first(copy).deleteRows(1, 3);
    copy.removeWorksheet('Other');
    first(copy).name = 'Changed';
    check(workbook);
  });
});

test('a password-protected sheet accepts its password and no other', async () => {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('S');
  await sheet.protect('sécret', { formatCells: true, spinCount: 1000 });
  const read = first(again(workbook));
  expect(read.protection).toMatchObject({ sheet: true, formatCells: true, spinCount: 1000 });
  const { checkPassword } = await import('../protection');
  if (!read.protection) throw new Error('Not protected');
  expect(checkPassword(read.protection, 'sécret')).toBe(true);
  expect(checkPassword(read.protection, 'secret')).toBe(false);
  // The same rules in ExcelJS give the same hash.
  const other = new ExcelJS.Workbook();
  const theirs = other.addWorksheet('S');
  await theirs.protect('sécret', { spinCount: 1000 });
  expect(checkPassword(first(readXlsx(await fromExcelJs(other))).protection ?? {}, 'sécret')).toBe(true);
});

describe('files written by ExcelJS', () => {
  test('read the same as ExcelJS reads them', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('S', { views: [{ state: 'frozen', ySplit: 2 }] });
    sheet.columns = [{ header: 'A', key: 'a', width: 12 }, { header: 'B', key: 'b', style: { numFmt: '0.0%' } }];
    sheet.addRow({ a: 'x', b: 0.5 });
    sheet.addRow({ a: { text: 'link', hyperlink: 'https://example.com' }, b: { formula: 'B2*2', result: 1 } });
    sheet.getCell('C1').value = { richText: [{ text: 'r', font: { italic: true, size: 8, name: 'Arial' } }] };
    sheet.getCell('C2').value = new Date('2020-05-06T00:00:00Z');
    sheet.getCell('C3').note = { texts: [{ text: 'hi' }], margins: { insetmode: 'custom', inset: [0.25, 0.25, 0.35, 0.35] }, protection: { locked: 'False', lockText: 'False' }, editAs: 'twoCells' };
    sheet.mergeCells('D1:E2');
    const image = workbook.addImage({ base64: PNG, extension: 'png' });
    sheet.addImage(image, imageRange({ tl: { col: 0.5, row: 1.25 }, br: { col: 3, row: 5 }, editAs: 'oneCell' }));
    const read = first(readXlsx(await fromExcelJs(workbook)));
    expect(read.views[0]).toMatchObject({ state: 'frozen', ySplit: 2 });
    expect(read.getColumn(1).width).toBe(12);
    expect(read.getCell('B2')).toMatchObject({ value: 0.5, numFmt: '0.0%' });
    expect(read.getCell('A3')).toMatchObject({ value: 'link', hyperlink: 'https://example.com' });
    expect(read.getCell('B3').value).toEqual({ formula: 'B2*2', result: 1 });
    expect(read.getCell('C1').value).toEqual({ richText: [{ text: 'r', font: { italic: true, size: 8, name: 'Arial' } }] });
    expect(read.getCell('C2').value).toEqual(new Date('2020-05-06T00:00:00Z'));
    expect(read.getCell('C3').note).toMatchObject({ texts: [{ text: 'hi' }], margins: { inset: [0.25, 0.25, 0.35, 0.35] }, protection: { locked: 'False', lockText: 'False' }, editAs: 'twoCells' });
    expect(read.merges).toEqual(['D1:E2']);
    expect(read.getImages()[0]?.range).toMatchObject({ editAs: 'oneCell', br: { col: 3, row: 5 } });
  });
});

describe('files that are odd but valid', () => {
  const plain = () => { const workbook = new Workbook(); workbook.addWorksheet('S').addRows([['a', 1], ['b', 2]]); return writeXlsx(workbook); };
  const sheetXml = 'xl/worksheets/sheet1.xml';

  test('prefixed element names, as some libraries write them', () => {
    const bytes = patch(plain(), { [sheetXml]: () => `<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData><x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t>hi</x:t></x:is></x:c><x:c r="B1"><x:f>1+1</x:f><x:v>2</x:v></x:c></x:row></x:sheetData><x:mergeCells count="1"><x:mergeCell ref="C1:D1"/></x:mergeCells></x:worksheet>` });
    const sheet = first(readXlsx(bytes));
    expect(sheet.getCell('A1').value).toBe('hi');
    expect(sheet.getCell('B1').value).toEqual({ formula: '1+1', result: 2 });
    expect(sheet.merges).toEqual(['C1:D1']);
    sheet.getCell('A2').value = 'new';
    expect(first(again(sheet.workbook)).getCell('A2').value).toBe('new');
  });

  test('rows and cells without addresses', () => {
    const bytes = patch(plain(), { [sheetXml]: (xml) => xml.replace(/<sheetData>.*<\/sheetData>/, '<sheetData><row><c><v>1</v></c><c><v>2</v></c></row><row><c><v>3</v></c></row></sheetData>') });
    expect(first(readXlsx(bytes)).getSheetValues()).toEqual([undefined, [undefined, 1, 2], [undefined, 3]] as never);
  });

  test('rows listed without cells stay visible in a sheet that hides rows by default', () => {
    const bytes = patch(plain(), { [sheetXml]: (xml) => xml.replace(/<sheetFormatPr[^>]*>/, '<sheetFormatPr defaultRowHeight="15" zeroHeight="1"/>').replace('</sheetData>', '<row r="3"/><row r="4"/></sheetData>') });
    const workbook = readXlsx(bytes);
    const sheet = first(workbook);
    expect(sheet.getRow(3).hidden).toBe(false);
    expect(sheet.getRow(5).hidden).toBe(true);
    sheet.getCell('A1').value = 'changed';
    expect(partsOf(workbook)[sheetXml]).toContain('<row r="3"/><row r="4"/>');
  });

  test.each([
    ['an old .xls file', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), /Old \.xls files are not supported/],
    ['something else', new TextEncoder().encode('hello'), /Invalid XLSX ZIP directory/],
  ])('%s is refused in plain words', (_, bytes, message) => {
    expect(() => readXlsx(bytes)).toThrow(message);
  });

  test('a file that unpacks to more than allowed is refused before it is unpacked', () => {
    expect(() => readXlsx(plain(), { maxUncompressedBytes: 1000 })).toThrow('XLSX exceeds maxUncompressedBytes (1000)');
  });
});

describe('conversations', () => {
  const TYPE = 'http://schemas.microsoft.com/office/2017/10/relationships/threadedComment';
  const file = () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Data');
    for (const address of ['A1', 'B2']) {
      sheet.getCell(address).value = address;
      sheet.getCell(address).note = { texts: [{ text: `[Threaded comment] ${address}` }], author: 'tc={1}' };
    }
    return patch(writeXlsx(workbook), {
      'xl/worksheets/_rels/sheet1.xml.rels': (text) => text.replace('</Relationships>', `<Relationship Id="rId90" Type="${TYPE}" Target="../threadedComments/threadedComment1.xml"/></Relationships>`),
      '[Content_Types].xml': (text) => text.replace('</Types>', '<Override PartName="/xl/threadedComments/threadedComment1.xml" ContentType="application/vnd.ms-excel.threadedcomments+xml"/></Types>'),
      'xl/threadedComments/threadedComment1.xml': `<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments">${['A1', 'B2'].map((ref) => `<threadedComment ref="${ref}" id="{${ref}}"><text>about ${ref}</text></threadedComment>`).join('')}</ThreadedComments>`,
    });
  };
  const saved = (change: (workbook: Workbook) => void) => {
    const workbook = readXlsx(file());
    change(workbook);
    const parts = partsOf(workbook);
    return { threads: parts['xl/threadedComments/threadedComment1.xml'] ?? '', comments: Object.entries(parts).find(([name]) => name.startsWith('xl/comments'))?.[1] ?? '' };
  };

  test('move with their cell', () => {
    expect([...saved((workbook) => workbook.getWorksheet('Data')?.insertRow(1, [])).threads.matchAll(/ref="(\w+)"/g)].map((match) => match[1])).toEqual(['A2', 'B3']);
  });
  test('table edits keep links, notes, threads and metadata with their records', () => {
    const book = readXlsx(file());
    const sheet = book.getWorksheet('Data')!;
    const table = sheet.addTable({ name: 'Names', ref: 'B1', columns: [{ name: 'Name' }], rows: [['Ada'], ['Bob']], totalsRow: true });
    sheet.getCell('C2').note = 'old';
    for (const [index, name] of ['Name', 'Ada', 'Bob', 'Total'].entries()) {
      const cell = sheet.getCell(index + 1, 2);
      cell.hyperlink = `https://example.com/${name}`;
      if (name !== 'Ada') cell.note = name;
      sheet.content.cellMetadata.set(cell, { vm: String(index + 1) });
    }
    const check = (column: string, added: boolean) => {
      const out = readXlsx(writeXlsx(book)).getWorksheet('Data')!;
      for (const [index, name] of ['Name', 'Ada', 'Bob', 'Total'].entries()) {
        const cell = out.getCell(column + (index + 1 + (added && index > 0 ? 1 : 0)));
        expect(cell.value).toBe(name);
        expect(cell.hyperlink).toBe(`https://example.com/${name}`);
        expect(cell.note?.texts[0]?.text).toBe(name === 'Ada' ? '[Threaded comment] B2' : name);
        expect(out.content.threads.get(cell)?.[0]?.attrs.id).toBe(name === 'Ada' ? '{B2}' : undefined);
        expect(out.content.cellMetadata.get(cell)).toEqual({ vm: String(index + 1) });
      }
      for (const address of added ? ['B2', 'C2'] : ['B5', 'C3']) {
        const cell = out.getCell(address);
        expect(cell.hyperlink).toBeUndefined();
        expect(cell.note).toBeUndefined();
        expect(out.content.threads.has(cell)).toBe(false);
        expect(out.content.cellMetadata.has(cell)).toBe(false);
      }
    };
    table.addRow(['New'], 0);
    table.addColumn({ name: 'Index' }, [1, 2, 3], 0);
    check('C', true);
    table.removeRows(0);
    table.removeColumns(0);
    check('B', false);
    table.removeRows(0);
    const out = readXlsx(writeXlsx(book)).getWorksheet('Data')!;
    const first = out.getCell('B2');
    expect(first.value).toBe('Bob');
    expect(first.note?.texts[0]?.text).toBe('Bob');
    expect(first.hyperlink).toBe('https://example.com/Bob');
    expect(out.content.threads.has(first)).toBe(false);
    expect(out.content.cellMetadata.get(first)).toEqual({ vm: '3' });
  });
  test('make way for a new note, which Excel would not show otherwise', () => {
    const { threads, comments } = saved((workbook) => { const cell = workbook.getWorksheet('Data')?.getCell('A1'); if (cell) cell.note = 'new'; });
    expect([threads.includes('about A1'), threads.includes('about B2')]).toEqual([false, true]);
    expect(comments).toContain('<t>new</t>');
    expect(comments.match(/<author>|<author\/>/g)).toHaveLength(2);
  });
  test('go with their note', () => {
    expect(saved((workbook) => { for (const address of ['A1', 'B2']) { const cell = workbook.getWorksheet('Data')?.getCell(address); if (cell) cell.note = undefined; } }).threads).toBe('');
  });
});
