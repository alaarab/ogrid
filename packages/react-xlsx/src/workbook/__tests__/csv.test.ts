import { describe, expect, test } from 'bun:test';
import { parseCsv, readCsv, Workbook, writeCsv } from '../index';

describe('parseCsv', () => {
  const cases: Array<[string, string, string[][]]> = [
    ['nothing', '', []], ['one field', 'a', [['a']]], ['an empty last field', 'a,', [['a', '']]], ['empty lines', 'a\n\nb\n', [['a'], [''], ['b']]],
    ['quotes', '"a,1","say ""hi""","two\nlines"', [['a,1', 'say "hi"', 'two\nlines']]], ['every kind of line break', 'a\rb\nc\r\nd', [['a'], ['b'], ['c'], ['d']]],
    ['text after a closing quote', '"a"b,c', [['ab', 'c']]], ['a quote that is never closed', 'a,"b,\nc', [['a', 'b,\nc']]], ['a quote inside a field', 'a"b,c', [['a"b', 'c']]],
    ['a byte order mark', '\ufeffa,b', [['a', 'b']]], ['semicolons, with commas in the numbers', 'a;1,5\nc;2,6', [['a', '1,5'], ['c', '2,6']]], ['tabs', 'a\tb\nc\td', [['a', 'b'], ['c', 'd']]],
    ['the delimiter Excel names itself', 'sep=|\r\na|b,c', [['a', 'b,c']]], ['separators inside quotes don\'t count', '"a;b;c",1\n"d;e;f",2', [['a;b;c', '1'], ['d;e;f', '2']]],
  ];
  test.each(cases)('%s', (_, text, rows) => { expect(parseCsv(text)).toEqual(rows); });
  test('a delimiter of more than one character', () => { expect(parseCsv('a::b:c', { delimiter: '::' })).toEqual([['a', 'b:c']]); });
});

describe('readCsv', () => {
  const values = (text: string, options = {}) => readCsv(text, options).worksheets[0]?.getRow(1).values.slice(1);
  test('numbers, truth values, errors and dates', () => {
    expect(values('1.5,-2e3,TRUE,false,#N/A,2024-02-29,2024-02-29T10:30:00Z,2024-02-29T10:30:00+02:00')).toEqual([
      1.5, -2000, true, false, { error: '#N/A' }, new Date('2024-02-29T00:00:00Z'), new Date('2024-02-29T10:30:00Z'), new Date('2024-02-29T08:30:00Z'),
    ]);
  });
  test('what only looks like a number or date stays text', () => {
    const text = ['007', '12345678901234567890', '2023-02-29', '1,5', '+', '-', '1e', 'Infinity', '3/4/2024', '12e456', '1e-999', '0001-01-01', '1850-05-05', '1899-12-31', '1900-01-01T00:00:00+02:00'];
    expect(values(text.join(';'), { delimiter: ';' })).toEqual(text);
  });
  test('formulas, as when Excel opens the file', () => {
    const sheet = readCsv('n,total\n3,=A2*2\n4," =SUM(A2,A3) "\n5,=> see below').worksheets[0];
    expect([2, 3, 4].map((row) => sheet?.getCell(row, 2).value)).toEqual([{ formula: 'A2*2' }, { formula: 'SUM(A2,A3)' }, '=> see below']);
  });
  test('dates from the first one Excel has', () => {
    expect(values('1900-01-01,0e5')).toEqual([new Date('1900-01-01T00:00:00Z'), 0]);
    expect(values('3/4/1850', { dateOrder: 'mdy' })).toEqual(['3/4/1850']);
  });
  test('local dates once their order is known', () => {
    expect(values('3/4/2024', { dateOrder: 'mdy' })).toEqual([new Date('2024-03-04T00:00:00Z')]);
    expect(values('3/4/2024', { dateOrder: 'dmy' })).toEqual([new Date('2024-04-03T00:00:00Z')]);
    expect(values('13/4/2024', { dateOrder: 'mdy' })).toEqual(['13/4/2024']);
  });
  test('bytes in the encodings Excel writes', () => {
    const utf16 = new Uint8Array([0xff, 0xfe, ...[...'é\tb'].flatMap((ch) => [ch.charCodeAt(0), 0])]);
    for (const bytes of [new TextEncoder().encode('é,b'), new Uint8Array([0xe9, 0x2c, 0x62]), utf16]) {
      expect(readCsv(bytes).worksheets[0]?.getRow(1).values.slice(1)).toEqual(['é', 'b']);
    }
  });
});

describe('writeCsv', () => {
  function book(): Workbook {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    sheet.addRow(['a,b', 'say "x"', ' pad', null, 1234.5, true]);
    sheet.getCell('E1').numFmt = '#,##0.00';
    sheet.getCell('A3').value = { formula: '1+1', result: 2 };
    sheet.getCell('B3').value = new Date('2024-02-29T00:00:00Z');
    sheet.getCell('C3').value = { text: 'link', hyperlink: 'https://x.org' };
    return workbook;
  }
  test('plain values', () => {
    expect(writeCsv(book())).toBe('"a,b","say ""x"""," pad",,1234.5,TRUE\r\n\r\n2,2024-02-29,link\r\n');
  });
  test('values as shown, with other separators', () => {
    expect(writeCsv(book(), { formatted: true, delimiter: ';', newline: '\n', skipEmptyRows: true, bom: true })).toBe('\ufeffa,b;"say ""x""";" pad";;1,234.50;TRUE\n2;02-29-24;link\n');
  });
  test('what a number format hides stays hidden', () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    sheet.addRow([0, 5, { formula: 'A1', result: 0 }, 7]);
    for (const [address, numFmt] of [['A1', '0;-0;;@'], ['B1', ';;;'], ['C1', '0;-0;;@']] as const) sheet.getCell(address).numFmt = numFmt;
    expect(writeCsv(workbook, { formatted: true })).toBe(',,,7\r\n');
    expect(writeCsv(workbook)).toBe('0,5,0,7\r\n');
  });
  test('text a spreadsheet would run as a formula is made harmless', () => {
    const workbook = new Workbook();
    workbook.addWorksheet('S').addRow(['=1+1', '-5', '@x', -5]);
    expect(writeCsv(workbook)).toBe("'=1+1,-5,'@x,-5\r\n");
    expect(writeCsv(workbook, { preventFormulaInjection: false })).toBe('=1+1,-5,@x,-5\r\n');
  });
  test('comes back the same', () => {
    const text = 'a,"b\n""c""",1.5,TRUE,2024-02-29,007\r\n';
    expect(writeCsv(readCsv(text))).toBe(text);
  });
  test('a formula whose result is not known is written itself', () => {
    const workbook = readCsv('3,=A1*2');
    for (const formatted of [false, true]) expect(writeCsv(workbook, { formatted, preventFormulaInjection: false })).toBe('3,=A1*2\r\n');
    expect(writeCsv(workbook)).toBe("3,'=A1*2\r\n");
  });
});
