/** Formulas that name a table or its columns follow what happens to them. */
import { describe, expect, test } from 'bun:test';
import { readXlsx, Workbook, writeXlsx, type Worksheet } from '../index';
import { partsOf } from './helpers';

const FORMULAS = [
  'SUM(Tab[b])', 'SUM(tab[B])', 'Tab[[#Totals],[b]]', 'SUM(Tab[[a]:[c]])', 'SUM(Tab[[#All],[b]:[c]])', 'ROWS(Tab)', 'Tab[#All]', '"Tab[b]"&Tab[[#Headers],[a]]',
  // None of these is the table.
  'Tab!B2+\'Tab\'!B3', 'Table[b]+MyTab[b]+Tab2[b]', '[1]!Tab[b]', 'Tab(1)', "SUM(Tab:Data!A1)",
];
/** A table on "Data", with formulas on it, below it, and on a sheet called like the table. */
function book(formulas = FORMULAS): Workbook {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Data');
  sheet.addTable({ name: 'Tab', ref: 'B2', totalsRow: true, columns: [{ name: 'a' }, { name: 'b', totalsRowFunction: 'sum' }, { name: 'c' }], rows: [[1, 2, 3], [4, 5, 6]] });
  sheet.getCell('D3').value = { formula: '[b]*2', result: 4 };
  sheet.getCell('D4').value = { formula: 'Tab[[#This Row],[b]]*2', result: 10 };
  sheet.getCell('G1').value = { formula: '[b]*2', result: 0 };
  const other = workbook.addWorksheet('Tab');
  formulas.forEach((formula, i) => { other.getCell(i + 1, 1).value = { formula, result: 1 }; });
  workbook.definedNames.set('Total', 'SUM(Tab[b])');
  return workbook;
}
const formulasOf = (sheet: Worksheet | undefined) => {
  const out: string[] = [];
  sheet?.eachRow((row) => { row.eachCell((cell) => { if (cell.formula) out.push(cell.formula); }); });
  return out;
};
const saved = (workbook: Workbook) => readXlsx(writeXlsx(workbook));
const UNTOUCHED = FORMULAS.slice(8);

describe('table references', () => {
  test('moves references found only in an unopened table part', () => {
    const source = new Workbook();
    source.addWorksheet('Data').addRow([7]);
    const sheet = source.addWorksheet('Other');
    sheet.addTable({ name: 'Tab', ref: 'A1', columns: [{ name: 'Amount', formula: 'Data!A1' }], rows: [[7]] });
    sheet.getCell('A2').value = 7;
    const workbook = saved(source);
    workbook.getWorksheet('Data')!.insertRow(1, []);
    expect(workbook.getWorksheet('Other')!.opened).toBeUndefined();
    const out = saved(workbook).getWorksheet('Other')!;
    expect(out.getCell('A2').value).toBe(7);
    expect(out.getTable('Tab')!.columns[0]?.formula).toBe('Data!A2');
  });

  test('follow a new name in the header', () => {
    const workbook = book();
    workbook.getWorksheet('Data')!.getCell('C2').value = 'net #1';
    const after = saved(workbook);
    expect(after.getWorksheet('Data')!.getTable('Tab')!.columns.map(({ name }) => name)).toEqual(['a', 'net #1', 'c']);
    expect(formulasOf(after.getWorksheet('Data'))).toEqual(['[b]*2', "[net '#1]*2", "Tab[[#This Row],[net '#1]]*2", "SUBTOTAL(109,Tab[net '#1])"]);
    expect(formulasOf(after.getWorksheet('Tab'))).toEqual([
      "SUM(Tab[net '#1])", "SUM(tab[net '#1])", "Tab[[#Totals],[net '#1]]", 'SUM(Tab[[a]:[c]])', "SUM(Tab[[#All],[net '#1]:[c]])", 'ROWS(Tab)', 'Tab[#All]', '"Tab[b]"&Tab[[#Headers],[a]]', ...UNTOUCHED,
    ]);
    expect(after.definedNames.get('Total')).toMatchObject({ formula: "SUM(Tab[net '#1])" });
    // Nothing has to be worked out again.
    expect(after.getWorksheet('Tab')!.getCell('A1').value).toMatchObject({ result: 1 });
    expect(workbook.calcProperties.fullCalcOnLoad).toBeFalsy();
  });

  test('follow two names that trade places', () => {
    const workbook = book();
    const sheet = workbook.getWorksheet('Data')!;
    [sheet.getCell('B2').value, sheet.getCell('C2').value] = ['b', 'a'];
    const after = saved(workbook);
    expect(formulasOf(after.getWorksheet('Tab')).slice(0, 5)).toEqual(['SUM(Tab[a])', 'SUM(tab[a])', 'Tab[[#Totals],[a]]', 'SUM(Tab[[b]:[c]])', 'SUM(Tab[[#All],[a]:[c]])']);
  });

  test('become #REF! where a column is gone, and keep the rest of several', () => {
    const workbook = book();
    workbook.getWorksheet('Data')!.deleteColumns(3, 1);
    const after = saved(workbook);
    expect(formulasOf(after.getWorksheet('Data'))).toEqual(['[b]*2', '#REF!*2', '#REF!*2']);
    expect(formulasOf(after.getWorksheet('Tab'))).toEqual([
      'SUM(#REF!)', 'SUM(#REF!)', '#REF!', 'SUM(Tab[[a]:[c]])', 'SUM(Tab[[#All],[c]:[c]])', 'ROWS(Tab)', 'Tab[#All]', '"Tab[b]"&Tab[[#Headers],[a]]',
      "Tab!B2+'Tab'!B3", ...UNTOUCHED.slice(1),
    ]);
    expect(after.calcProperties.fullCalcOnLoad).toBe(true);
  });

  test('stay as they are when a column or a row is added', () => {
    const workbook = book();
    workbook.getWorksheet('Data')!.insertColumns(3, 1);
    workbook.getWorksheet('Data')!.insertRows(4, [[], []]);
    const after = saved(workbook);
    expect(after.getWorksheet('Data')!.getTable('Tab')!.columns.map(({ name }) => name)).toEqual(['a', 'Column2', 'b', 'c']);
    expect(formulasOf(after.getWorksheet('Tab'))).toEqual(FORMULAS);
  });

  test('a new column takes no name another one has', () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    const table = sheet.addTable({ name: 'T', ref: 'A1', columns: [{ name: 'Column1' }, { name: 'Column2' }], rows: [[1, 2]] });
    sheet.getCell('D1').value = { formula: 'SUM(T[Column2])' };
    sheet.insertColumns(2, 1);
    expect(table.columns.map(({ name }) => name)).toEqual(['Column1', 'Column22', 'Column2']);
    expect(sheet.getCell('E1').formula).toBe('SUM(T[Column2])');
  });

  for (const [how, remove] of [
    ['its rows', (workbook: Workbook) => workbook.getWorksheet('Data')!.deleteRows(2, 4)],
    ['its columns', (workbook: Workbook) => workbook.getWorksheet('Data')!.deleteColumns(1, 5)],
    ['its data rows', (workbook: Workbook) => workbook.getWorksheet('Data')!.deleteRows(3, 2)],
    ['its sheet', (workbook: Workbook) => workbook.removeWorksheet('Data')],
  ] as const) test(`become #REF! when the table goes with ${how}`, () => {
    // The sheet may not have been read yet.
    for (const workbook of [book(), saved(book())]) {
      remove(workbook);
      const formulas = formulasOf(saved(workbook).getWorksheet('Tab'));
      expect(formulas.slice(0, 8)).toEqual(['SUM(#REF!)', 'SUM(#REF!)', '#REF!', 'SUM(#REF!)', 'SUM(#REF!)', 'ROWS(#REF!)', '#REF!', '"Tab[b]"&#REF!']);
      expect(formulas.slice(9, 12)).toEqual(UNTOUCHED.slice(1, 4));
      expect(workbook.definedNames.get('Total')).toMatchObject({ formula: 'SUM(#REF!)' });
    }
  });

  test('become plain cells when only the table goes', () => {
    const workbook = book();
    workbook.getWorksheet('Data')!.removeTable('Tab');
    const after = saved(workbook);
    expect(formulasOf(after.getWorksheet('Data'))).toEqual(['[b]*2', 'Data!$C$3:$C$4*2', 'Data!$C4*2', 'SUBTOTAL(109,Data!$C$3:$C$4)']);
    expect(formulasOf(after.getWorksheet('Tab'))).toEqual([
      'SUM(Data!$C$3:$C$4)', 'SUM(Data!$C$3:$C$4)', 'Data!$C$5', 'SUM(Data!$B$3:$D$4)', 'SUM(Data!$C$2:$D$5)', 'ROWS(Data!$B$3:$D$4)', 'Data!$B$2:$D$5', '"Tab[b]"&Data!$B$2', ...UNTOUCHED,
    ]);
    expect(after.getWorksheet('Data')!.getTables()).toEqual([]);
  });

  test('follow changes made to the table itself', () => {
    const workbook = book(['SUM(Tab[b])', 'SUM(Tab[c])']);
    const table = workbook.getWorksheet('Data')!.getTable('Tab')!;
    const other = workbook.getWorksheet('Tab');
    table.updateColumn(1, { name: 'x, y' });
    expect(formulasOf(other)).toEqual(['SUM(Tab[[x, y]])', 'SUM(Tab[c])']);
    table.removeColumns(1);
    expect(formulasOf(other)).toEqual(['SUM(#REF!)', 'SUM(Tab[c])']);
    table.displayName = 'Sales';
    table.addRow([7, 8]);
    expect(formulasOf(other)).toEqual(['SUM(#REF!)', 'SUM(Sales[c])']);
  });

  test('follow on sheets nobody opened, and in the table\'s own column formulas', () => {
    const before = book();
    before.getWorksheet('Data')!.getTable('Tab')!.updateColumn(2, { formula: 'Tab[[#This Row],[b]]*2' });
    before.addWorksheet('Unrelated').getCell('A1').value = { formula: 'SUM(Other[b])', result: 1 };
    const workbook = saved(before);
    workbook.getWorksheet('Data')!.getCell('C2').value = 'net';
    const bytes = writeXlsx(workbook);
    expect(workbook.worksheets.map((sheet) => sheet.opened !== undefined)).toEqual([true, true, false]);
    const after = readXlsx(bytes);
    expect(formulasOf(after.getWorksheet('Tab'))[0]).toBe('SUM(Tab[net])');
    expect(after.getWorksheet('Data')!.getTable('Tab')!.columns[2]?.formula).toBe('Tab[[#This Row],[net]]*2');
    const table = Object.entries(partsOf(bytes)).find(([name]) => name.includes('tables/'))?.[1];
    expect(table).toContain('<calculatedColumnFormula>Tab[[#This Row],[net]]*2</calculatedColumnFormula>');
  });

  test('a copy follows on its own', () => {
    const workbook = book(['SUM(Tab[b])']);
    const copy = workbook.clone();
    copy.getWorksheet('Data')!.getTable('Tab')!.updateColumn(1, { name: 'x' });
    expect(formulasOf(copy.getWorksheet('Tab'))).toEqual(['SUM(Tab[x])']);
    expect(formulasOf(workbook.getWorksheet('Tab'))).toEqual(['SUM(Tab[b])']);
  });
});

test('merged header cells keep their text, and the table its column names', () => {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('S');
  sheet.addTable({ name: 'T', ref: 'A1', columns: [{ name: 'a' }, { name: 'b' }], rows: [[1, 2]] });
  sheet.mergeCells('A1:B1');
  const after = saved(workbook).getWorksheet('S')!;
  expect(after.getCell('A1').value).toBe('a');
  expect(after.getTable('T')!.columns.map(({ name }) => name)).toEqual(['a', 'b']);
});
