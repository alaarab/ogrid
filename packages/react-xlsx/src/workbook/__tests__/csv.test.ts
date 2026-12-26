import { describe, expect, test } from 'bun:test';
import { parseCsv, readCsv, readXlsx, Workbook, writeCsv, writeXlsx, type Worksheet } from '../index';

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
  test.each(['insert row', 'delete row', 'insert column', 'delete column', 'append'])('restores omitted fields before %s', (edit) => {
    const roundTrip = (limits = {}) => {
      const book = readCsv('1,2,3\n4,5,6\n7,8,9', limits);
      const sheet = book.worksheets[0]!;
      if (edit === 'insert row') sheet.insertRow(1, []);
      if (edit === 'delete row') sheet.deleteRows(1);
      if (edit === 'insert column') sheet.insertColumns(1);
      if (edit === 'delete column') sheet.deleteColumns(1);
      if (edit === 'append') sheet.addRow([10]);
      expect(sheet.restoreCsv).toBeUndefined();
      return readXlsx(writeXlsx(book)).worksheets[0]!.getSheetValues();
    };
    expect(roundTrip({ maxRows: 2, maxColumns: 2 })).toEqual(roundTrip());
  });

  test('CSV export restores only the selected sheet and leaves the import limited', () => {
    const book = readCsv('other\nhidden', { sheetName: 'Other', maxRows: 1, map: (text, _col, row) => {
      if (row) throw new Error('Unexpected read of Other');
      return text;
    } });
    readCsv('a,1\nb,2\nc,3', { workbook: book, sheetName: 'Data', maxRows: 1, maxColumns: 1 });
    const sheet = book.getWorksheet('Data')!;
    sheet.getCell('A1').value = 'edited';
    for (const from of [book, sheet]) expect(writeCsv(from, { sheet: 'Data' })).toBe('edited,1\r\nb,2\r\nc,3\r\n');
    expect(sheet.rowCount).toBe(1);
    expect(sheet.columnCount).toBe(1);
  });

  test('reading an omitted cell preserves it while an explicit clear or replacement wins', () => {
    const book = readCsv('a\nb\nc\nd', { maxRows: 1 });
    const sheet = book.worksheets[0]!;
    expect(sheet.getCell('A2').value).toBeNull();
    sheet.getCell('A3').value = null;
    sheet.getCell('A4').value = 'changed';
    const check = (copy: Workbook, start: number) => {
      const out = readXlsx(writeXlsx(copy)).worksheets[0]!;
      expect([0, 1, 2].map(i => out.getCell(start + i, 1).value)).toEqual(['b', null, 'changed']);
    };
    check(book, 2);
    sheet.insertRow(1, ['new']);
    check(book, 3);
  });

  test('a merge discards covered CSV fields before they can replace the master', () => {
    const book = readCsv('first,second', { maxColumns: 1 });
    book.worksheets[0]!.mergeCells('A1:B1');
    const sheet = readXlsx(writeXlsx(book)).worksheets[0]!;
    expect(sheet.getCell('A1').value).toBe('first');
    sheet.unMergeCells('A1:B1');
    expect(sheet.getCell('B1').value).toBeNull();
  });

  test('omitted formulas on other sheets follow workbook moves', () => {
    const book = new Workbook();
    const data = book.addWorksheet('Data');
    data.getCell('A1').value = 10;
    readCsv('header\n=Data!A1', { workbook: book, sheetName: 'Other', maxRows: 1 });
    data.insertRow(1, []);
    expect(readXlsx(writeXlsx(book)).getWorksheet('Other')!.getCell('A2').formula).toBe('Data!A2');
  });

  test('omitted fields follow standalone edits just like loaded fields', () => {
    const csv = 'first,a,b\nsecond,c,d\nthird,e,f';
    const edits: Array<(sheet: Worksheet) => void> = [
      sheet => sheet.insertRow(1, ['new']),
      sheet => sheet.deleteRows(1),
      sheet => sheet.insertColumns(2),
      sheet => sheet.deleteColumns(1),
      sheet => sheet.addRow(['last']),
      sheet => sheet.spliceColumns(1, 1, ['new']),
    ];
    for (const edit of edits) {
      const saved = (limited: boolean) => {
        const book = readCsv(csv, limited ? { maxRows: 2, maxColumns: 2 } : {});
        const sheet = book.worksheets[0]!;
        edit(sheet);
        const values = readXlsx(writeXlsx(book)).worksheets[0]!.getSheetValues();
        expect(sheet.restoreCsv).toBeUndefined();
        expect(sheet.fullSize).toBeUndefined();
        return values;
      };
      expect(saved(true)).toEqual(saved(false));
    }
  });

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
  test('only whole numbers can have too many digits', () => {
    expect(values('0.30000000000000004,14.285714285714286,-1.2345678901234567e-20,1234567890123456')).toEqual([0.30000000000000004, 14.285714285714286, -1.2345678901234567e-20, '1234567890123456']);
  });
  test('a title above the table has no say in what separates the fields', () => {
    const rows = (text: string) => readCsv(text).worksheets[0]?.getSheetValues().slice(1).map((row) => (row as unknown[] | undefined)?.slice(1));
    expect(rows('Sales 2024\n\nName;Amount\nA;1,5\nB;2,5')).toEqual([['Sales 2024'], undefined, ['Name', 'Amount'], ['A', '1,5'], ['B', '2,5']]);
    expect(rows('Report\nName\tQty\nA\t1')).toEqual([['Report'], ['Name', 'Qty'], ['A', 1]]);
    // Just text, with a semicolon somewhere.
    expect(rows('One\nTwo; and more\nThree')).toEqual([['One'], ['Two; and more'], ['Three']]);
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
  test('but amounts and percentages below zero are no text', () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    sheet.addRow([-1234.5, -5, -0.15, '-5 kg', { formula: 'A1', result: -1234.5 }, { formula: 'D1', result: '-5 kg' }]);
    ['#,##0.00', '"$"0.00', '0%', '', '#,##0.00', ''].forEach((numFmt, i) => { if (numFmt) sheet.getCell(1, i + 1).numFmt = numFmt; });
    expect(writeCsv(workbook, { formatted: true })).toBe(`"-1,234.50",-$5.00,-15%,'-5 kg,"-1,234.50",'-5 kg\r\n`);
  });
  test('a time of no day, and counted hours, are written as such', () => {
    for (const date1904 of [false, true]) {
      const workbook = new Workbook();
      workbook.properties.date1904 = date1904;
      const sheet = workbook.addWorksheet('S');
      const day = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31);
      sheet.addRow([9.5, 30.25, 24.5, 30.25].map((hours) => new Date(day + hours * 3_600_000)));
      ['h:mm', '[h]:mm:ss', 'yyyy-mm-dd', 'yyyy-mm-dd hh:mm'].forEach((numFmt, i) => { sheet.getCell(1, i + 1).numFmt = numFmt; });
      const days = date1904 ? '1904-01-02T00:30:00Z,1904-01-02T06:15:00Z' : '1900-01-01T00:30:00Z,1900-01-01T06:15:00Z';
      expect(writeCsv(workbook)).toBe(`09:30:00,30:15:00,${days}\r\n`);
    }
  });
  test('a merged block has its value once', () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    sheet.addRows([['Total', null, 1], [null, null, 2]]);
    sheet.mergeCells('A1:B2');
    expect(writeCsv(workbook)).toBe('Total,,1\r\n,,2\r\n');
    expect(writeCsv(workbook, { formatted: true })).toBe('Total,,1\r\n,,2\r\n');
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
