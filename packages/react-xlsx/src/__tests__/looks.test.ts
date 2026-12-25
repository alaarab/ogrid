/** How cells look: colors of the theme, and styles that come from a row or a column. */
import { describe, expect, test } from 'bun:test';
import { colorToCss, type XlsxCellStyle } from '../cellStyles';
import { sheetToGridData } from '../sheetMapper';
import { readXlsx, Workbook, writeXlsx } from '../workbook';
import { XlsxWorkbookDocument } from '../xlsxDocument';

test('a tint makes a theme color lighter or darker as Excel does', () => {
  // What LibreOffice makes of them, from the theme of Office 2007.
  const palette = ['#FFFFFF', '#000000', '#EEECE1', '#1F497D', '#4F81BD', '#C0504D', '#9BBB59', '#8064A2', '#4BACC6', '#F79646'];
  const near = (theme: number, tint: number, wanted: string) => {
    const color = colorToCss({ theme, tint }, palette) ?? '';
    const parts = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
    expect(Math.max(...parts(color).map((value, i) => Math.abs(value - (parts(wanted)[i] ?? 0))))).toBeLessThanOrEqual(1);
  };
  near(5, -0.249977111117893, '#953735');
  near(8, -0.249977111117893, '#31859C');
  near(3, 0.7999816888943144, '#C6D9F1');
  near(0, -0.499984740745262, '#808080');
  near(1, 0.499984740745262, '#7F7F7F');
  expect([colorToCss({ theme: 5, tint: -1 }, palette), colorToCss({ theme: 5, tint: 1 }, palette), colorToCss({ theme: 5 }, palette)]).toEqual(['#000000', '#FFFFFF', '#C0504D']);
});

describe('empty cells', () => {
  const YELLOW: XlsxCellStyle = { fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } }, numFmt: '"$"0.00' };
  const open = () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('S');
    for (const row of [1, 2, 3, 4]) for (const column of ['A', 'C']) sheet.getCell(`${column}${row}`).value = column;
    sheet.getColumn(2).style = YELLOW;
    // A cell of its own, without any style.
    sheet.getCell('B3').style = {};
    sheet.getRow(4).style = { font: { bold: true } };
    return new XlsxWorkbookDocument(readXlsx(writeXlsx(workbook)), { headerRow: 'none' });
  };
  const again = (document: XlsxWorkbookDocument) => readXlsx(writeXlsx(document.toWorkbook())).getWorksheet('S');

  test('look like their row and column', () => {
    const state = open().sheet('S');
    expect(state?.styles.has('0:B')).toBe(false);
    expect(state?.styleAt(0, 'B')).toMatchObject(YELLOW);
    expect([state?.styleAt(2, 'B'), state?.styleAt(0, 'A'), state?.styleAt(9, 'B'), state?.styleAt(0, 'Z')]).toEqual([undefined, undefined, undefined, undefined]);
    expect(state?.styleAt(3, 'A')?.font?.bold).toBe(true);
  });

  test('keep that when something is added, and lose it when it is taken away', () => {
    const document = open();
    document.applyStyle('S', { rowIds: [0], columnIds: ['B'] }, { kind: 'italic' });
    document.applyStyle('S', { rowIds: [1], columnIds: ['B'] }, { kind: 'fill', argb: null });
    document.applyStyle('S', { rowIds: [1], columnIds: ['B'] }, { kind: 'numFmt', value: null });
    document.setCellValues('S', [{ rowId: 1, columnId: 'B', value: 7 }]);
    expect(document.sheet('S')?.styleAt(0, 'B')).toMatchObject({ ...YELLOW, font: { italic: true } });
    expect(document.sheet('S')?.styleAt(1, 'B')).toEqual({ font: expect.anything() });
    const sheet = again(document);
    expect(sheet?.getCell('B1').style).toMatchObject({ ...YELLOW, font: { italic: true } });
    expect([sheet?.getCell('B2').numFmt, sheet?.getCell('B2').fill, sheet?.getCell('B2').value]).toEqual([undefined, undefined, 7]);
    document.undo('S');
    document.undo('S');
    expect([...document.sheet('S')?.styles.keys() ?? []]).toEqual(['3:A', '3:C']);
  });
});

test('one block over a whole sheet does not make a grid of that size', () => {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('S');
  sheet.addRows([['name'], ['note'], ['x']]);
  sheet.mergeCells('A2:XFD1048576');
  const { rows, columns, formatting } = sheetToGridData(sheet, { headerRow: 'none' });
  expect([rows.length, columns.length]).toEqual([202, 201]);
  expect(formatting.merges).toEqual([{ rowId: 1, columnId: 'A', rowSpan: 201, colSpan: 201 }]);
});
