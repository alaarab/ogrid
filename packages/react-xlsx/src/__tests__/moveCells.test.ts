import { describe, expect, test } from 'bun:test';
import { saveXlsx, Workbook } from '../workbook';
import { workbookFromBlob } from '../loadWorkbook';
import { XlsxWorkbookDocument } from '../xlsxDocument';
import { followCells, placeKey } from '../workbook/references';

/** Data!A2:B4 has numbers; formulas on both sheets, a name and a rule read them. */
async function open() {
  const wb = new Workbook();
  const data = wb.addWorksheet('Data');
  data.addRows([['Qty', 'Price', 'Total'], [1, 10, null], [2, 20, null], [3, 30, null], ['', '', '']]);
  for (const row of [2, 3, 4]) data.getCell(`C${row}`).value = { formula: `A${row}*$B$2`, result: row * 10 - 10 };
  data.getCell('A5').value = { formula: 'SUM(A2:A4)', result: 6 };
  data.getCell('B2').style = { font: { bold: true }, numFmt: '0.00' };
  data.getCell('B2').note = 'The price';
  data.addConditionalFormatting({ ref: 'A2:A4', rules: [{ type: 'expression', priority: 1, formulae: ['A2>$B$2'], style: { font: { bold: true } } }] });
  wb.definedNames.add('Data!$B$2', 'Price');
  const other = wb.addWorksheet('Other');
  other.addRows([['Out'], [{ formula: 'Data!B2+Data!B3', result: 30 }], [{ formula: 'Price', result: 10 }]]);
  return new XlsxWorkbookDocument(await workbookFromBlob(await saveXlsx(wb)));
}

/** From B2 to B5. The values move first, as in the grid, and then the document is told. */
function movePrice(doc: XlsxWorkbookDocument) {
  doc.setCellValues('Data', [{ rowId: 3, columnId: 'B', value: 10 }]);
  doc.setCellValues('Data', [{ rowId: 0, columnId: 'B', value: '' }]);
  doc.moveCells('Data', [{ from: { col: 1, row: 1 }, to: { col: 1, row: 4 } }]);
}

const formulasOf = (wb: Workbook) => wb.worksheets.map((sheet) => sheet.rowCount && ['C2', 'C4', 'A5', 'A2', 'A3'].map((at) => {
  const { value } = sheet.getCell(at);
  return value && typeof value === 'object' && 'formula' in value ? [value.formula, value.result] : value;
}));

describe('cells that were cut and pasted', () => {
  test.each(["'Data'!", 'Data!', 'data!'])('a repeated sheet qualifier %s still describes one range', qualifier => {
    const formula = `SUM('Data'!A1:${qualifier}A3)`;
    const places = new Map([1, 3].map(row => [placeKey(row, 1), { row, col: 2 }] as const));
    expect(followCells(formula, 'Other', 'Data', places)).toBe(formula);
    expect(followCells("SUM('Data'!A1:Other!A3)", 'Other', 'Data', places)).toBe("SUM('Data'!B1:Other!A3)");
    places.set(placeKey(2, 1), { row: 2, col: 2 });
    expect(followCells(formula, 'Other', 'Data', places)).toBe(`SUM('Data'!B1:${qualifier}B3)`);
  });

  test('a saved range follows a complete cut but stays when the middle cell was rejected', async () => {
    for (const rows of [[1, 3], [1, 2, 3]]) {
      const doc = await open();
      doc.sheet('Data');
      doc.moveCells('Data', rows.map(row => ({ from: { col: 0, row }, to: { col: 1, row } })));
      const saved = await workbookFromBlob(await doc.toBlob());
      expect(saved.getWorksheet('Data')?.getCell('A5').value).toMatchObject({ formula: rows.length === 3 ? 'SUM(B2:B4)' : 'SUM(A2:A4)' });
    }
  });

  test('formulas on every sheet, names and rules follow them', async () => {
    const doc = await open();
    movePrice(doc);
    expect(doc.getValue('Data', 2, 'C')).toBe(30);
    expect(doc.getValue('Other', 0, 'A')).toBe(30);
    const saved = await workbookFromBlob(await doc.toBlob());
    expect(formulasOf(saved)).toEqual([[['A2*$B$5', 10], ['A4*$B$5', 30], ['SUM(A2:A4)', 6], 1, 2], [null, null, null, ['Data!B5+Data!B3', 30], ['Price', 10]]]);
    expect(saved.definedNames.get('Price')?.formula).toBe('Data!$B$5');
    expect(saved.getWorksheet('Data')?.conditionalFormattings[0]?.rules[0]).toMatchObject({ formulae: ['A2>$B$5'] });
  });

  test('formatting and notes go along, and one undo takes everything back', async () => {
    const doc = await open();
    const sheet = () => doc.sheet('Data')!;
    movePrice(doc);
    await Promise.resolve();
    expect(sheet().styleAt(3, 'B')).toMatchObject({ font: { bold: true }, numFmt: '0.00' });
    expect(sheet().styleAt(0, 'B')?.numFmt).toBeUndefined();
    expect(sheet().notes.map(({ rowId, columnId }) => [rowId, columnId])).toEqual([[3, 'B']]);
    doc.undo('Data');
    expect([sheet().rows[0]?.B, sheet().rows[3]?.B, sheet().rows[2]?.C]).toEqual([10, '', '=A4*$B$2']);
    expect(sheet().styleAt(0, 'B')?.numFmt).toBe('0.00');
    expect(sheet().notes.map(({ rowId }) => rowId)).toEqual([0]);
    expect(doc.canUndo('Data')).toBe(false);
    doc.redo('Data');
    expect([sheet().rows[0]?.B, sheet().rows[3]?.B, sheet().rows[2]?.C]).toEqual(['', 10, '=A4*$B$5']);
    expect(doc.getValue('Other', 0, 'A')).toBe(30);
    const saved = await workbookFromBlob(await doc.toBlob());
    expect(saved.getWorksheet('Data')?.getCell('B5').numFmt).toBe('0.00');
    expect(saved.getWorksheet('Data')?.getCell('B5').note).toBeTruthy();
  });

  test('a range follows only when all of it moved, and later edits still work', async () => {
    const doc = await open();
    doc.setCellValues('Data', [2, 3, 4].map((row) => ({ rowId: row - 1, columnId: 'A', value: row - 1 })));
    doc.setCellValues('Data', [{ rowId: 0, columnId: 'A', value: '' }]);
    doc.moveCells('Data', [1, 2].map((row) => ({ from: { col: 0, row }, to: { col: 0, row: row + 1 } })));
    expect(doc.sheet('Data')?.rows.map((row) => row.C).slice(0, 3)).toEqual(['=A3*$B$2', '=A4*$B$2', '=A4*$B$2']);
    doc.insertRows('Data', 0, 1);
    expect(doc.sheet('Data')?.rows[1]?.C).toBe('=A4*$B$3');
    doc.undo('Data');
    doc.undo('Data');
    expect(doc.sheet('Data')?.rows.map((row) => row.C).slice(0, 3)).toEqual(['=A2*$B$2', '=A3*$B$2', '=A4*$B$2']);
  });
});

test('copied cells bring their formatting, also to another sheet', async () => {
  const doc = await open();
  doc.sheet('Other');
  doc.copyFormats('Data', [{ from: { col: 1, row: 1 }, to: { col: 2, row: 3 } }, { from: { col: 0, row: 0 }, to: { col: 9, row: 99 } }]);
  doc.copyFormats('Other', [{ from: { col: 1, row: 1 }, to: { col: 0, row: 1 } }], 'Data');
  expect(doc.sheet('Data')?.styleAt(2, 'C')?.numFmt).toBe('0.00');
  expect(doc.sheet('Other')?.styleAt(0, 'A')?.numFmt).toBe('0.00');
});
