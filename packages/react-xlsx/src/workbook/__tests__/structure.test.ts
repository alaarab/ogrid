/** Rows, columns and sheets that come and go, and everything that refers to them. */
import { describe, expect, test } from 'bun:test';
import { columnLetter, readXlsx, Workbook, writeXlsx, type Worksheet } from '../index';
import { partsOf, patch, PNG, withExcelJs } from './helpers';
import { XlsxWorkbookDocument } from '../../xlsxDocument';
import { FormulaValue } from '../cells';

const formulas = (sheet: Worksheet, ...cells: string[]) => cells.map((at) => sheet.getCell(at).formula);

describe('formulas follow', () => {
  function book() {
    const workbook = new Workbook();
    const data = workbook.addWorksheet('Data');
    const other = workbook.addWorksheet('My Sheet');
    return { workbook, data, other };
  }

  test('rows put in and taken out above, inside and below what they refer to', () => {
    const { data } = book();
    data.getCell('A20').value = { formula: 'SUM(B2:B10)+$C$5+D5' };
    data.insertRows(4, [[], []]);
    expect(formulas(data, 'A22')).toEqual(['SUM(B2:B12)+$C$7+D7']);
    data.deleteRows(6, 2);
    expect(formulas(data, 'A20')).toEqual(['SUM(B2:B10)+#REF!+#REF!']);
    data.deleteRows(1, 10);
    expect(formulas(data, 'A10')).toEqual(['SUM(#REF!)+#REF!+#REF!']);
  });

  test('columns, whole rows and whole columns', () => {
    const { data } = book();
    data.getCell('A1').value = { formula: 'SUM(C:D)+SUM(3:4)+E9' };
    data.insertColumns(4, 2);
    expect(formulas(data, 'A1')).toEqual(['SUM(C:F)+SUM(3:4)+G9']);
    data.deleteColumns(3);
    expect(formulas(data, 'A1')).toEqual(['SUM(C:E)+SUM(3:4)+F9']);
    data.insertRow(4, []);
    expect(formulas(data, 'A1')).toEqual(['SUM(C:E)+SUM(3:5)+F10']);
  });

  test('from other sheets, but not when they mean another sheet, a string or a name', () => {
    const { workbook, data, other } = book();
    other.getCell('A1').value = { formula: 'Data!B5&"Data!B5"&B5&DATA!$B$5' };
    data.getCell('A9').value = { formula: "'My Sheet'!B5+LOG10(5)+TAXES2024" };
    workbook.definedNames.set('Where', 'Data!$B$5:$B$9');
    data.insertRow(1, []);
    expect(formulas(other, 'A1')).toEqual(['Data!B6&"Data!B5"&B5&DATA!$B$6']);
    expect(formulas(data, 'A10')).toEqual(["'My Sheet'!B5+LOG10(5)+TAXES2024"]);
    expect(workbook.definedNames.get('Where')?.formula).toBe('Data!$B$6:$B$10');
  });

  test('ranges written in unusual ways', () => {
    const { data } = book();
    const cases = {
      'LOG10 (B5)+LOG10(100)': 'LOG10 (B6)+LOG10(100)',
      'SUM(A1 : B5)': 'SUM(A2:B6)',
      'SUM(A1:OFFSET(A1,B5,0))': 'SUM(A2:OFFSET(A2,B6,0))',
      'SUM(Data!A1:Data!B5)': 'SUM(Data!A2:Data!B6)',
      'SUM(A1:B2:C3)': 'SUM(A2:B3:C4)',
      'SUM(A1:Last)': 'SUM(A2:Last)',
    };
    Object.keys(cases).forEach((formula, i) => { data.getCell(10 + i, 5).value = { formula }; });
    data.insertRow(1, []);
    expect(Object.values(cases).map((_, i) => data.getCell(11 + i, 5).formula)).toEqual(Object.values(cases));
  });

  test('a renamed and a removed sheet', () => {
    const { workbook, data, other } = book();
    data.getCell('A1').value = { formula: "SUM('My Sheet'!A1:A3)+'my sheet'!B1" };
    workbook.definedNames.set('There', "'My Sheet'!$A$1");
    other.name = "It's";
    expect(formulas(data, 'A1')).toEqual(["SUM('It''s'!A1:A3)+'It''s'!B1"]);
    workbook.removeWorksheet("It's");
    expect(formulas(data, 'A1')).toEqual(['SUM(#REF!)+#REF!']);
    expect(workbook.definedNames.get('There')?.formula).toBe('#REF!');
  });

  test('rows deleted from under a shared formula leave each cell with the right one', () => {
    const { data } = book();
    // Its first cells lose what they refer to, so the others can't be based on them any more.
    data.fillFormula('A12:A17', 'SUM(C3:D4,5)');
    data.deleteRows(2, 3);
    expect(formulas(data, 'A9', 'A10', 'A11', 'A12', 'A13', 'A14')).toEqual(['SUM(#REF!,5)', 'SUM(C2:D2,5)', 'SUM(C2:D3,5)', 'SUM(C3:D4,5)', 'SUM(C4:D5,5)', 'SUM(C5:D6,5)']);
  });
});

/**
 * A shared formula is an economy: whatever happens to the sheet, its cells
 * have to end up with the same formulas as if each had been typed.
 */
test('invalid duplication leaves the source, destinations and references untouched', () => {
  const book = new Workbook();
  const sheet = book.addWorksheet('S');
  sheet.addRow(['old', { formula: 'A1', result: 'old' }]);
  expect(() => sheet.duplicateRow(0, 1, true)).toThrow(RangeError);
  expect(() => sheet.duplicateRow(1_048_575, 2)).toThrow(RangeError);
  expect(() => sheet.duplicateRow(1, 1.5)).toThrow(RangeError);
  expect(sheet.rowCount).toBe(1);
  expect(sheet.getCell('A1').value).toBe('old');
  expect(sheet.getCell('B1').formula).toBe('A1');
});

test('duplicating a what-if anchor copies its displayed value without duplicating the table', () => {
  const book = new Workbook();
  book.addWorksheet('S').getCell('D2').value = 17;
  const imported = readXlsx(patch(writeXlsx(book), {
    'xl/worksheets/sheet1.xml': xml => xml.replace('<v>17</v>', '<f t="dataTable" ref="D2:D4" r1="B1"/><v>17</v>'),
  }));
  imported.getWorksheet('S')!.duplicateRow(2);
  const out = readXlsx(writeXlsx(imported)).getWorksheet('S')!;
  expect(out.getCell('D2').stored).toMatchObject({ attrs: { t: 'dataTable', ref: 'D2:D4' } });
  expect(out.getCell('D3').value).toBe(17);
  expect(out.getCell('D3').formula).toBeUndefined();
});

test('duplicating a row discards the old result of a translated formula', () => {
  const book = new Workbook();
  const sheet = book.addWorksheet('S');
  book.addWorksheet('Other').addRows([[null, null, 10], [null, null, 20]]);
  sheet.getCell('A1').value = { formula: 'Other!C1', result: 10 };
  sheet.duplicateRow(1);
  const saved = readXlsx(writeXlsx(book)).getWorksheet('S')!;
  expect(saved.getCell('A1').result).toBe(10);
  expect(saved.getCell('A2').formula).toBe('Other!C2');
  expect([20, undefined]).toContain(saved.getCell('A2').result);
});

for (const dynamic of [true, false]) for (const vertical of [true, false]) {
  test(`deleting the anchor ${vertical ? 'row' : 'column'} clears a ${dynamic ? 'dynamic' : 'legacy'} array through undo and redo`, async () => {
    const book = new Workbook();
    const sheet = book.addWorksheet('S');
    const ref = vertical ? 'A1:A3' : 'A1:C1';
    const formula = dynamic ? (vertical ? 'SEQUENCE(3)' : 'SEQUENCE(1,3)') : '1+1';
    sheet.getCell(vertical ? 'A2' : 'B1').value = 2;
    sheet.getCell(vertical ? 'A3' : 'C1').value = dynamic ? 3 : 2;
    sheet.getCell('A1').value = { formula, shareType: 'array', ref, dynamic, result: dynamic ? 1 : 2 };
    sheet.getCell(vertical ? 'A4' : 'D1').value = 'end';
    const doc = new XlsxWorkbookDocument(readXlsx(writeXlsx(book)), { headerRow: 'none' });
    const saved = async () => readXlsx(new Uint8Array(await (await doc.toBlob()).arrayBuffer())).getWorksheet('S')!;
    const checkDeleted = async () => {
      expect(doc.getValue('S', 0, 'A') ?? '').toBe('');
      expect(doc.getValue('S', vertical ? 1 : 0, vertical ? 'A' : 'B') ?? '').toBe('');
      const out = await saved();
      expect(out.getCell('A1').value).toBeNull();
      expect(out.getCell(vertical ? 'A2' : 'B1').value).toBeNull();
      expect(out.getCell(vertical ? 'A3' : 'C1').value).toBe('end');
    };
    if (vertical) doc.deleteRows('S', 0);
    else doc.deleteColumns('S', 0);
    await checkDeleted();
    doc.undo('S');
    const restored = await saved();
    expect(restored.getCell('A1').value).toMatchObject({ shareType: 'array', ref });
    expect(restored.getCell(vertical ? 'A3' : 'C1').value).toBe(dynamic ? 3 : 2);
    doc.redo('S');
    await checkDeleted();
  });
}

test('initial spill results stay with their formula through recalculation, undo and redo', () => {
  const book = new Workbook();
  const sheet = book.addWorksheet('S');
  sheet.getCell('A1').value = 10;
  sheet.getCell('B1').value = { formula: 'SEQUENCE(1,3,A1)', shareType: 'array', dynamic: true, ref: 'B1:D1', result: 10 };
  sheet.getCell('C1').value = 11;
  sheet.getCell('D1').value = 12;
  const doc = new XlsxWorkbookDocument(readXlsx(writeXlsx(book)), { headerRow: 'none' });
  const check = (start: number) => {
    const out = readXlsx(writeXlsx(doc.toWorkbook())).getWorksheet('S')!;
    expect(out.getCell('B1').value).toMatchObject({ ref: 'B1:D1', result: start, dynamic: true });
    expect([out.getCell('C1').value, out.getCell('D1').value]).toEqual([start + 1, start + 2]);
  };
  check(10);
  doc.setCellValues('S', [{ rowId: 0, columnId: 'A', value: 20 }]);
  check(20);
  doc.undo('S');
  check(10);
  doc.redo('S');
  check(20);
  doc.setCellValues('S', [{ rowId: 0, columnId: 'B', value: '' }]);
  const children = () => {
    const out = doc.toWorkbook().getWorksheet('S')!;
    return [out.getCell('C1').value, out.getCell('D1').value];
  };
  expect(children()).toEqual([null, null]);
  doc.undo('S');
  check(20);
  doc.redo('S');
  expect(children()).toEqual([null, null]);
  sheet.getCell('C1').value = 99;
  expect(sheet.getCell('B1').value).toMatchObject({ ref: 'B1' });
  expect(sheet.getCell('D1').value).toBeNull();
});

test('overwriting an array child releases the block before its anchor is deleted', () => {
  const book = new Workbook();
  const sheet = book.addWorksheet('S');
  sheet.fillFormula('A1:A3', 'SEQUENCE(3)', [1, 2, 3], 'array');
  for (const copy of [readXlsx(writeXlsx(book)), book]) {
    const data = copy.getWorksheet('S')!;
    data.getCell('A2').value = 99;
    expect(data.getCell('A1').value).toMatchObject({ ref: 'A1' });
    expect(data.getCell('A3').value).toBeNull();
    data.deleteRows(1);
    expect(readXlsx(writeXlsx(copy)).getWorksheet('S')!.getCell('A1').value).toBe(99);
  }
});

test('an explicit value inside an uncached array also survives deleting its anchor', () => {
  const sheet = new Workbook().addWorksheet('S');
  sheet.getCell('A1').value = { formula: 'SEQUENCE(1,3)', shareType: 'array', ref: 'A1:C1', dynamic: true };
  sheet.getCell('B1').value = 99;
  sheet.deleteColumns(1);
  expect(sheet.getCell('A1').value).toBe(99);
});

test('table growth at the last row and column fails before changing records', () => {
  const book = new Workbook();
  const sheet = book.addWorksheet('S');
  const table = sheet.addTable({ name: 'Records', ref: 'XFD1048575', columns: [{ name: 'Name' }], rows: [['old']] });
  expect(() => table.addRow(['new'], 0)).toThrow(RangeError);
  expect(() => table.addColumn({ name: 'Extra' }, ['new'], 0)).toThrow(RangeError);
  expect(() => { table.totalsRow = true; }).toThrow(RangeError);
  expect(table.totalsRow).toBe(false);
  expect(table.columns.map(column => column.name)).toEqual(['Name']);
  expect(table.rows).toEqual([['old']]);
  const saved = readXlsx(writeXlsx(book)).getWorksheet('S')!;
  expect(saved.getCell('XFD1048576').value).toBe('old');
  expect(saved.getTable('Records')!.ref).toBe('XFD1048575:XFD1048576');
});

test('a row splice moves horizontal merges and rejects a partial merge before writing', () => {
  const book = new Workbook();
  const sheet = book.addWorksheet('S');
  const row = sheet.addRow(['x', 'Title']);
  sheet.mergeCells('B1:C1');
  row.splice(1, 0, 'new');
  expect(sheet.merges).toEqual(['C1:D1']);
  expect(() => row.splice(4, 0, 'inside')).toThrow();
  sheet.mergeCells('E1:E2');
  expect(() => row.splice(1, 1)).toThrow();
  expect(row.getCell(1).value).toBe('new');
  row.splice(1, 1, 'replacement');
  const saved = readXlsx(writeXlsx(book)).getWorksheet('S')!;
  expect(saved.merges).toEqual(['C1:D1', 'E1:E2']);
  expect(['A1', 'B1', 'C1', 'D1'].map(at => saved.getCell(at).value)).toEqual(['replacement', 'x', 'Title', 'Title']);
});

test('what-if tables follow rows and columns and mark deleted inputs', () => {
  const book = new Workbook();
  const sheet = book.addWorksheet('S');
  sheet.getCell('D2').value = 1;
  sheet.getCell('F2').value = 2;
  const imported = readXlsx(patch(writeXlsx(book), {
    'xl/worksheets/sheet1.xml': xml => xml
      .replace('<v>1</v>', '<f t="dataTable" ref="D2:D4" r1="B1"/><v>1</v>')
      .replace('<v>2</v>', '<f t="dataTable" ref="F2:G4" dt2D="1" r1="B1" r2="$C$2"/><v>2</v>'),
  }));
  const data = imported.getWorksheet('S')!;
  const attributes = (...addresses: string[]) => {
    const saved = readXlsx(writeXlsx(imported)).getWorksheet('S')!;
    return addresses.map(address => {
      const { stored } = saved.getCell(address);
      return stored instanceof FormulaValue ? stored.attrs : undefined;
    });
  };
  data.insertRow(1, []);
  data.insertColumns(1);
  expect(attributes('E3', 'G3')).toEqual([
    { t: 'dataTable', ref: 'E3:E5', r1: 'C2' },
    { t: 'dataTable', ref: 'G3:H5', dt2D: '1', r1: 'C2', r2: '$D$3' },
  ]);
  data.deleteRows(2);
  data.deleteColumns(4);
  expect(attributes('D2', 'F2')).toEqual([
    { t: 'dataTable', ref: 'D2:D4', del1: '1' },
    { t: 'dataTable', ref: 'F2:G4', dt2D: '1', del1: '1', del2: '1' },
  ]);
});

test('shared formulas and typed ones stay the same through random edits', () => {
  let state = 42;
  const random = (from: number, to: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return from + Math.floor((state / 2147483648) * (to - from + 1));
  };
  const reference = () => {
    const cell = (fixed: boolean) => `${fixed && random(0, 1) ? '$' : ''}${columnLetter(random(3, 9))}${fixed && random(0, 1) ? '$' : ''}${random(3, 20)}`;
    return `${['', '', 'Data!', "'My Sheet'!"][random(0, 3)]}${random(0, 1) ? cell(true) : `${columnLetter(random(3, 5))}${random(3, 9)}:${columnLetter(random(6, 9))}${random(10, 20)}`}`;
  };
  for (let round = 0; round < 150; round++) {
    const [shared, typed] = [new Workbook(), new Workbook()];
    const text = `SUM(${reference()},${reference()})`;
    const [top, left] = [random(2, 15), random(2, 8)];
    for (const workbook of [shared, typed]) {
      workbook.addWorksheet('Data');
      workbook.addWorksheet('My Sheet');
    }
    const target = random(0, 1) ? 'Data' : 'My Sheet';
    const block = `${columnLetter(left)}${top}:${columnLetter(left + 1)}${top + 5}`;
    shared.getWorksheet(target)?.fillFormula(block, text);
    shared.getWorksheet(target)?.eachRow((row) => {
      row.eachCell(({ row: number, col, formula = '' }) => {
        const cell = typed.getWorksheet(target)?.getCell(number, col);
        if (cell) cell.value = { formula };
      });
    });
    const steps: string[] = [];
    for (let i = random(1, 4); i > 0; i--) {
      const [name, at, count, kind] = [random(0, 1) ? 'Data' : 'My Sheet', random(1, 22), random(1, 3), random(0, 3)];
      steps.push(`${['insertRows', 'deleteRows', 'insertColumns', 'deleteColumns'][kind]} ${at} ${count} on ${name}`);
      for (const workbook of [shared, typed]) {
        const sheet = workbook.getWorksheet(name);
        if (kind === 0) sheet?.insertRows(at, Array.from({ length: count }, () => []));
        if (kind === 1) sheet?.deleteRows(at, count);
        if (kind === 2) sheet?.insertColumns(at, count);
        if (kind === 3) sheet?.deleteColumns(at, count);
      }
    }
    const all = (workbook: Workbook) => {
      const out: string[] = [];
      workbook.getWorksheet(target)?.eachRow((row) => { row.eachCell((cell) => { out.push(`${cell.address} ${cell.formula}`); }); });
      return out;
    };
    expect({ text, block, steps, formulas: all(shared) }).toEqual({ text, block, steps, formulas: all(typed) });
    // And saved, where Excel's own rules for sharing apply.
    expect(all(readXlsx(writeXlsx(shared)))).toEqual(all(typed));
  }
});

describe('what isn\'t a formula follows as well', () => {
  function book(): Workbook {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    sheet.addRows([['h1', 'h2', 'h3'], [1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12]]);
    sheet.getCell('A8').value = 'merged';
    sheet.mergeCells('A8:C9');
    sheet.getCell('B4').note = 'note';
    sheet.getCell('C4').value = { text: 'link', hyperlink: 'https://x.org' };
    sheet.dataValidations.add('B2:B5', { type: 'whole', operator: 'greaterThan', formulae: ['$A2'] });
    sheet.addConditionalFormatting({ ref: 'A2:C5', rules: [{ type: 'expression', formulae: ['$A2>3'], style: { font: { bold: true } } }] });
    sheet.addTable({ name: 'T', ref: 'E1', columns: [{ name: 'a' }, { name: 'b' }], rows: [[1, 2], [3, 4], [5, 6]] });
    sheet.addImage(workbook.addImage({ extension: 'png', base64: PNG }), 'H3:I6');
    sheet.pageSetup.printArea = 'A1:C9';
    sheet.autoFilter = 'A1:C5';
    sheet.getRow(5).addPageBreak();
    sheet.getRow(4).height = 50;
    return workbook;
  }
  const summary = (workbook: Workbook) => {
    const [sheet] = workbook.worksheets;
    if (!sheet) throw new Error('No sheet');
    const rule = sheet.conditionalFormattings[0];
    return {
      merges: sheet.merges, notes: ['B4', 'B6', 'B3', 'C4'].filter((at) => sheet.getCell(at).note), links: ['C4', 'C6', 'C3', 'D4'].filter((at) => sheet.getCell(at).hyperlink),
      validation: ['B2', 'B3', 'B4', 'B6', 'B7', 'C3'].filter((at) => sheet.getCell(at).dataValidation), format: `${rule?.ref} ${rule?.rules[0]?.formulae?.[0]}`,
      table: sheet.getTable('T')?.ref, image: `${sheet.getImages()[0]?.range.tl.col},${sheet.getImages()[0]?.range.tl.row}`,
      print: sheet.pageSetup.printArea, filter: sheet.autoFilter, breaks: sheet.rowBreaks.map(({ id }) => id), tall: [3, 4, 5, 6].filter((row) => sheet.getRow(row).height === 50),
    };
  };
  const inserted = {
    merges: ['A10:C11'], notes: ['B6'], links: ['C6'], validation: ['B2', 'B3', 'B4', 'B6', 'B7'], format: 'A2:C7 $A2>3', table: 'E1:F6', image: '7,4',
    print: 'A1:C11', filter: 'A1:C7', breaks: [7], tall: [6],
  };

  test('when rows are inserted, in memory and in the file', async () => {
    const workbook = book();
    workbook.worksheets[0]?.insertRows(3, [[], []]);
    expect(summary(workbook)).toEqual(inserted);
    const bytes = writeXlsx(workbook);
    expect(summary(readXlsx(bytes))).toEqual(inserted);
    expect((await withExcelJs(bytes)).worksheets[0]?.getCell('C10').isMerged).toBe(true);
  });

  test('when the sheet is one nobody opened yet', () => {
    const workbook = readXlsx(writeXlsx(book()));
    workbook.worksheets[0]?.insertRows(3, [[], []]);
    expect(summary(workbook)).toEqual(inserted);
  });

  test('when rows are deleted', () => {
    const workbook = book();
    workbook.worksheets[0]?.deleteRows(2, 1);
    expect(summary(workbook)).toEqual({
      merges: ['A7:C8'], notes: ['B3'], links: ['C3'], validation: ['B2', 'B3', 'B4'], format: 'A2:C4 $A2>3', table: 'E1:F3', image: '7,1',
      print: 'A1:C8', filter: 'A1:C4', breaks: [4], tall: [3],
    });
  });

  test('when columns are inserted', () => {
    const workbook = book();
    workbook.worksheets[0]?.insertColumns(2);
    expect(summary(workbook)).toMatchObject({ merges: ['A8:D9'], links: ['D4'], validation: ['C3'], format: 'A2:D5 $A2>3', table: 'F1:G4', image: '8,2', print: 'A1:D9', filter: 'A1:D5' });
  });

  test('a merge that is down to one cell is gone, one that lost its first column is not', () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    sheet.mergeCells('A1:B1');
    sheet.mergeCells('A3:C4');
    sheet.deleteColumns(1);
    expect(sheet.merges).toEqual(['A3:B4']);
  });

  test('bulk replacements skip covered cells and still write unmerged neighbors', () => {
    const book = new Workbook();
    const sheet = book.addWorksheet('S');
    sheet.addRows([['Title'], ['covered'], [null, 'Label', 'covered']]);
    sheet.mergeCells('A1:A2');
    sheet.mergeCells('B3:C3');
    sheet.getRow(2).values = [];
    sheet.spliceColumns(3, 1, []);
    expect(sheet.getCell('A1').value).toBe('Title');
    expect(sheet.getCell('B3').value).toBe('Label');
    sheet.getRow(2).values = ['ignored', 'next'];
    sheet.getColumn(3).values = ['top', null, 'ignored'];
    const saved = readXlsx(writeXlsx(book)).getWorksheet('S')!;
    expect(saved.getCell('A1').value).toBe('Title');
    expect(saved.getCell('B3').value).toBe('Label');
    expect(saved.getCell('B2').value).toBe('next');
    expect(saved.getCell('C1').value).toBe('top');
  });

  test('appending beyond the final row fails before changing a sparse sheet', () => {
    const book = new Workbook();
    const sheet = book.addWorksheet('S');
    sheet.getCell('A1048576').value = 'last';
    expect(() => sheet.addRow(['total'])).toThrow(RangeError);
    for (const row of [0, -1, 1.5, NaN]) expect(() => sheet.getRow(row)).toThrow(RangeError);
    expect(sheet.rowCount).toBe(1_048_576);
    expect(readXlsx(writeXlsx(book)).getWorksheet('S')!.getCell('A1048576').value).toBe('last');
  });

  test('rows can\'t be pushed off the end of the sheet', () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    sheet.getCell(1_048_576, 1).value = 'last';
    expect(() => sheet.insertRow(1, [])).toThrow();
    expect(sheet.getCell(1_048_576, 1).value).toBe('last');
  });
});

describe('sheets nobody opened', () => {
  function file(): Uint8Array {
    const workbook = new Workbook();
    workbook.addWorksheet('One').addRows([[1], [2], [3]]);
    workbook.addWorksheet('Two').getCell('A1').value = { formula: 'One!A3', result: 3 };
    workbook.addWorksheet('Three').getCell('A1').value = 'far away';
    // Something only the file knows about.
    return patch(writeXlsx(workbook), { 'xl/worksheets/sheet3.xml': (xml) => xml.replace('</worksheet>', '<!-- untouched --></worksheet>') });
  }

  test('follow a change when they are read', () => {
    const workbook = readXlsx(file());
    workbook.getWorksheet('One')?.insertRow(1, []);
    expect(workbook.getWorksheet('Two')?.getCell('A1').formula).toBe('One!A4');
  });

  test('follow it when they are only saved, and are copied as they were if it doesn\'t concern them', () => {
    const workbook = readXlsx(file());
    const [one] = workbook.worksheets;
    if (one) one.name = 'Uno';
    workbook.getWorksheet('Uno')?.insertRow(1, []);
    const parts = partsOf(workbook);
    expect(parts['xl/worksheets/sheet2.xml']).toContain('<f>Uno!A4</f>');
    expect(parts['xl/worksheets/sheet3.xml']).toContain('<!-- untouched -->');
    expect(readXlsx(writeXlsx(workbook)).getWorksheet('Three')?.getCell('A1').value).toBe('far away');
  });

  test('follow a sheet whose name is escaped in the file, in any of the ways there are', () => {
    const name = `R&D "O'Brien"`;
    for (const [ampersand, apostrophe] of [['&amp;', "'"], ['&#38;', '&apos;'], ['&#x26;', '&#39;']] as const) {
      const workbook = new Workbook();
      workbook.addWorksheet(name).getCell('A3').value = 3;
      workbook.addWorksheet('Two').getCell('A1').value = { formula: `'${name.replaceAll("'", "''")}'!A3`, result: 3 };
      const bytes = patch(writeXlsx(workbook), {
        'xl/worksheets/sheet2.xml': (xml) => xml.replace(/<f>.*<\/f>/, `<f>${apostrophe}R${ampersand}D &quot;O${apostrophe}${apostrophe}Brien&quot;${apostrophe}!A3</f>`),
      });
      const read = readXlsx(bytes);
      read.getWorksheet(name)?.insertRow(1, []);
      expect(readXlsx(writeXlsx(read)).getWorksheet('Two')?.getCell('A1').formula).toBe(`'R&D "O''Brien"'!A4`);
    }
  });

  test('nothing is read or written anew for a workbook that is only opened and saved', () => {
    const bytes = file();
    const [before, after] = [partsOf(bytes), partsOf(readXlsx(bytes))];
    for (const name of Object.keys(before)) if (!/Content_Types|\.rels$|workbook\.xml$/.test(name)) expect(after[name]).toBe(before[name] as string);
  });
});

test('text that no sheet uses any more is not left behind in the file', () => {
  const workbook = new Workbook();
  workbook.addWorksheet('A').getCell('A1').value = 'secret';
  workbook.addWorksheet('B').getCell('A1').value = 'public';
  const read = readXlsx(writeXlsx(workbook));
  const [sheet] = read.worksheets;
  if (sheet) sheet.getCell('A1').value = null;
  const parts = partsOf(read);
  expect(parts['xl/sharedStrings.xml']).not.toContain('secret');
  // Sheet B wasn't opened and still points at the same entry.
  expect(readXlsx(writeXlsx(read)).getWorksheet('B')?.getCell('A1').value).toBe('public');
});

test('sparklines, slicers and macros stay, and sparklines follow their cells', () => {
  const workbook = new Workbook();
  workbook.addWorksheet('Data').addRows([[1, 2, 3], [4, 5, 6]]);
  const x14 = 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/main';
  const spark = `<ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}" xmlns:x14="${x14}"><x14:sparklineGroups xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>Data!A1:C1</xm:f><xm:sqref>E1</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext>`;
  const slicers = `<ext uri="{A8765BA9-456A-4dab-B4F3-ACF838C121DE}" xmlns:x14="${x14}"><x14:slicerList><x14:slicer xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId7"/></x14:slicerList></ext>`;
  const slicerPart = `<slicers xmlns="${x14}"><slicer name="Region" cache="Slicer_Region" rowHeight="230716"/></slicers>`;
  const bytes = patch(writeXlsx(workbook), {
    'xl/worksheets/sheet1.xml': (xml) => xml.replace('</worksheet>', `<extLst>${spark}${slicers}</extLst></worksheet>`),
    'xl/worksheets/_rels/sheet1.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Type="http://schemas.microsoft.com/office/2007/relationships/slicer" Target="../slicers/slicer1.xml"/></Relationships>',
    'xl/slicers/slicer1.xml': slicerPart,
    'xl/vbaProject.bin': 'macros',
    'xl/_rels/workbook.xml.rels': (xml) => xml.replace('</Relationships>', '<Relationship Id="rIdVba" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/></Relationships>'),
    '[Content_Types].xml': (xml) => xml.replace('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml', 'application/vnd.ms-excel.sheet.macroEnabled.main+xml').replace('</Types>', '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/><Override PartName="/xl/slicers/slicer1.xml" ContentType="application/vnd.ms-excel.slicer+xml"/></Types>'),
  });
  const read = readXlsx(bytes);
  read.worksheets[0]?.insertRow(1, ['new']);
  const parts = partsOf(read);
  const sheet = parts['xl/worksheets/sheet1.xml'] as string;
  expect(sheet).toContain('<xm:f>Data!A2:C2</xm:f><xm:sqref>E2</xm:sqref>');
  const id = /<x14:slicer\b[^>]*r:id="(\w+)"/.exec(sheet)?.[1];
  expect(parts['xl/worksheets/_rels/sheet1.xml.rels']).toMatch(new RegExp(`Id="${id}"[^>]*slicer1\\.xml|slicer1\\.xml[^>]*Id="${id}"`));
  expect(parts['xl/slicers/slicer1.xml']).toBe(slicerPart);
  expect(parts['xl/vbaProject.bin']).toBe('macros');
  expect(parts['[Content_Types].xml']).toContain('macroEnabled');
});

describe('the end of a sheet', () => {
  const EMPTY = '<row r="1048575" customFormat="false" ht="12.8" customHeight="false"/><row r="1048576" customFormat="false" ht="12.8" customHeight="false"></row>';

  test('empty rows that LibreOffice writes there count for nothing', () => {
    const workbook = new Workbook();
    workbook.addWorksheet('S').addRows([[1], [2]]);
    const read = readXlsx(patch(writeXlsx(workbook), { 'xl/worksheets/sheet1.xml': (xml) => xml.replace('</sheetData>', `<row r="5" ht="30" customHeight="1"/>${EMPTY}</sheetData>`) }));
    const sheet = read.worksheets[0] as Worksheet;
    expect(sheet.rowCount).toBe(5);
    sheet.insertRow(1, ['new']);
    sheet.addRow(['last']);
    expect([sheet.getCell('A3').value, sheet.getRow(6).height, sheet.getCell('A7').value]).toEqual([2, 30, 'last']);
  });

  test('values stay on the sheet, and empty cells with a look can go', () => {
    const sheet = new Workbook().addWorksheet('S');
    sheet.getCell('A1').value = 1;
    sheet.getCell('B1048576').font = { bold: true };
    sheet.getCell('XFD1').font = { bold: true };
    sheet.insertRows(1, [[], []]);
    sheet.insertColumns(1, 1);
    expect([sheet.rowCount, sheet.columnCount, sheet.getCell('B3').value]).toEqual([3, 2, 1]);
    sheet.getCell('A1048575').value = 'x';
    expect(() => sheet.insertRows(1, [[], []])).toThrow('push cells off the sheet');
    sheet.insertRow(1, []);
    expect(sheet.getCell('A1048576').value).toBe('x');
    sheet.getCell('XFD2').value = { formula: 'A1' };
    expect(() => sheet.insertColumns(2, 1)).toThrow('push cells off the sheet');
  });
});

test('a macro sheet of Excel 5, which has no part of its own, stays', () => {
  const workbook = new Workbook();
  workbook.addWorksheet('Data').addRow([1]);
  const read = readXlsx(patch(writeXlsx(workbook), { 'xl/workbook.xml': (xml) => xml.replace('</sheets>', '<sheet name="Module" sheetId="2" r:id=""/></sheets>') }));
  expect(read.worksheets.map(({ name }) => name)).toEqual(['Data']);
  (read.worksheets[0] as Worksheet).getCell('A1').value = 2;
  read.addWorksheet('Module 2');
  const saved = partsOf(read)['xl/workbook.xml'];
  expect(saved).toContain('<sheet name="Module" sheetId="2" r:id=""/>');
  expect(readXlsx(writeXlsx(read)).worksheets.map(({ name }) => name)).toEqual(['Data', 'Module 2']);
});
