/** Programs write the same XML in different ways. All of it has to read the same. */
import { describe, expect, test } from 'bun:test';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { streamWorkbook } from '../../streamWorkbook';
import { readXlsx, Workbook, writeXlsx } from '../index';
import type { WorkbookFile } from '../readWorkbook';
import { partsOf, patch, PNG } from './helpers';

function sample(): Uint8Array<ArrayBuffer> {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Data', { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
  sheet.addRows([['Name', 'Amount', 'Double'], ['Ann & Bo', 12.5, { formula: 'B2*2', result: 25 }], [true, new Date('2026-01-02T00:00:00Z'), { formula: 'IF(B2>1,"","x")', result: '' }]]);
  sheet.getCell('A4').value = { richText: [{ text: 'plain ' }, { font: { bold: true }, text: 'bold' }] };
  sheet.getCell('B2').font = { italic: true, color: { argb: 'FF217346' } };
  sheet.getCell('B2').note = 'A note';
  sheet.getCell('A5').value = { text: 'link', hyperlink: 'https://example.com/?a=1&b=2' };
  sheet.mergeCells('A6:C7');
  sheet.getCell('B3').dataValidation = { type: 'list', formulae: ['"a,b"'] };
  sheet.addConditionalFormatting({ ref: 'B2:B3', rules: [{ type: 'cellIs', operator: 'greaterThan', formulae: ['0'], priority: 1, style: { font: { bold: true } } }] });
  sheet.getRow(2).height = 30;
  sheet.getColumn(2).width = 20;
  sheet.addImage(workbook.addImage({ base64: PNG, extension: 'png' }), 'E1:F3');
  const other = workbook.addWorksheet('Hidden', { state: 'hidden' });
  other.addTable({ name: 'Sales', ref: 'A1', columns: [{ name: 'Region' }, { name: 'Note' }], rows: [['North', 'only here'], ['South', 'plain ']] });
  other.getCell('C9').value = 'x';
  workbook.definedNames.set('Total', 'Data!$B$2:$B$3');
  return writeXlsx(workbook);
}

interface Tag { close: boolean; name: string; attrs: Array<[string, string]>; empty: boolean }
const attributes = (attrs: Tag['attrs']) => attrs.map(([name, value]) => ` ${name}="${value}"`).join('');
const standard = ({ close, name, attrs, empty }: Tag) => close ? `</${name}>` : `<${name}${attributes(attrs)}${empty ? '/' : ''}>`;
const spellings: Record<string, (tag: Tag) => string> = {
  'spaces before the end of a tag': (tag) => standard(tag).replace(/(\/?>)$/, ' $1'),
  'every attribute on its own line': (tag) => tag.close ? `</${tag.name}\n>` : `<${tag.name}${tag.attrs.map(([name, value]) => `\r\n\t${name}="${value}"`).join('')}\n${tag.empty ? '/' : ''}>`,
  'single quotes': (tag) => tag.close ? standard(tag) : `<${tag.name}${tag.attrs.map(([name, value]) => ` ${name}='${value}'`).join('')}${tag.empty ? '/' : ''}>`,
  'spaces around the equals sign': (tag) => tag.close ? standard(tag) : `<${tag.name}${tag.attrs.map(([name, value]) => ` ${name} = "${value}"`).join('')}${tag.empty ? '/' : ''}>`,
  'empty elements written out': (tag) => tag.empty ? `${standard({ ...tag, empty: false })}</${tag.name}>` : standard(tag),
  'attributes in another order': (tag) => standard({ ...tag, attrs: [...tag.attrs].reverse() }),
  'attributes nobody knows': (tag) => tag.close || /^(?:worksheet|sst|styleSheet|workbook|Types|Relationships|definedName)$/.test(tag.name) ? standard(tag) : standard({ ...tag, attrs: [['xmlns:zz', 'urn:a>b'], ...tag.attrs] }),
  'comments in between': (tag) => `${standard(tag)}${tag.close ? '<!-- <c r="A1"> --><?tool x?>' : ''}`,
};

const TAG = /<(\/?)([\w.:-]+)((?:\s+[\w.:-]+="[^"]*")*)\s*(\/?)>/g;
function respell(bytes: Uint8Array, spell: (tag: Tag) => string): Uint8Array<ArrayBuffer> {
  const files = unzipSync(bytes);
  for (const [part, content] of Object.entries(files)) {
    if (/theme|vml|media/.test(part)) continue;
    files[part] = strToU8(new TextDecoder().decode(content).replace(TAG, (_, close: string, name: string, attrs: string, empty: string) =>
      spell({ close: close !== '', name, attrs: [...attrs.matchAll(/([\w.:-]+)="([^"]*)"/g)].map(([, key, value]) => [key ?? '', value ?? '']), empty: empty !== '' })));
  }
  return zipSync(files) as Uint8Array<ArrayBuffer>;
}

function contentOf(workbook: Workbook): unknown {
  return [[...workbook.definedNames], workbook.worksheets.map((sheet) => {
    const cells: unknown[] = [];
    sheet.eachRow((row) => { row.eachCell({ includeEmpty: true }, (cell) => { cells.push([cell.address, cell.value, cell.style, cell.note, cell.hyperlink]); }); });
    return { name: sheet.name, state: sheet.state, cells, merges: sheet.merges, rules: sheet.dataValidations.list(), formats: sheet.conditionalFormattings, views: sheet.views, images: sheet.getImages().length, height: sheet.getRow(2).height, width: sheet.getColumn(2).width };
  })];
}

const original = sample();

test.each(Object.keys(spellings))('%s', async (name) => {
  const bytes = respell(original, spellings[name] as (tag: Tag) => string);
  expect(contentOf(readXlsx(bytes))).toEqual(contentOf(readXlsx(original)));
  // Again after everything was written anew.
  const opened = readXlsx(bytes);
  for (const sheet of opened.worksheets) sheet.getCell('H9').value = 'new';
  const expected = readXlsx(original);
  for (const sheet of expected.worksheets) sheet.getCell('H9').value = 'new';
  expect(contentOf(readXlsx(writeXlsx(opened)))).toEqual(contentOf(readXlsx(writeXlsx(expected))));
  // And with one sheet written anew and the other copied, texts and all.
  const partly = readXlsx(bytes);
  partly.getWorksheet('Data')?.addTable({ name: 'Costs', ref: 'H20', columns: [{ name: 'Item' }], rows: [['Paper']] });
  const saved = writeXlsx(partly);
  expect(partsOf(saved)['xl/worksheets/sheet2.xml']).toBe(partsOf(bytes)['xl/worksheets/sheet2.xml'] ?? '');
  const again = readXlsx(saved);
  expect((contentOf(again) as [unknown, unknown[]])[1][1]).toEqual((contentOf(readXlsx(original)) as [unknown, unknown[]])[1][1]);
  expect(new Set(again.worksheets.flatMap((sheet) => sheet.part === undefined ? [] : (again.source as WorkbookFile).tableIds(sheet.part).map(({ id }) => id))).size).toBe(2);
  const rowsOf = async (data: Uint8Array<ArrayBuffer>) => [...(await streamWorkbook(new Blob([data]))).sheets.values()].map(({ rows }) => rows);
  expect(await rowsOf(bytes)).toEqual(await rowsOf(original));
});

test('rows without a number take it from their first cell', () => {
  const bytes = patch(original, { 'xl/worksheets/sheet1.xml': (text) => text.replace(/<sheetData>.*<\/sheetData>/s, "<sheetData><row><c r = 'B4'><v>1</v></c></row><row><c><v>2</v></c></row></sheetData>") });
  const sheet = readXlsx(bytes).getWorksheet('Data');
  expect([sheet?.getCell('B4').value, sheet?.getCell('A5').value]).toEqual([1, 2]);
});

test('a damaged sheet that is copied keeps its texts', () => {
  const workbook = readXlsx(patch(original, { 'xl/worksheets/sheet2.xml': (text) => text.replace('</sheetData>', '</oops>') }));
  workbook.getWorksheet('Data')?.getRow(1).getCell(1);
  expect(partsOf(writeXlsx(workbook))['xl/sharedStrings.xml']).toContain('only here');
});

describe('a sheet whose rows cannot be found', () => {
  test.each(['<sheetData oops>', '<sheetData'])('%s: is an error, not an empty sheet', (start) => {
    const workbook = readXlsx(patch(original, { 'xl/worksheets/sheet1.xml': (text) => text.replace('<sheetData>', start) }));
    expect(() => workbook.getWorksheet('Data')?.getCell('A1')).toThrow();
  });
});
