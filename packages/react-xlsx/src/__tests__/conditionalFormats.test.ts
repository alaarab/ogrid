/**
 * Excel conditional formats → OGrid rules, through a real .xlsx round trip
 * (write, then parse, the file), plus export pass-through.
 */
import { describe, expect, test } from 'bun:test';
import { type ConditionalFormattingRule, saveXlsx, Workbook, type Worksheet } from '../workbook';
import { createConditionalFormatter } from '@alaarab/ogrid-core';
import { FormulaEngine } from '@alaarab/ogrid-core/formula';
import { createGridDataAccessor } from '@alaarab/ogrid-core';
import { conditionalFormatsOf } from '../conditionalFormats';
import { workbookFromBlob } from '../loadWorkbook';
import { sheetToGridData } from '../sheetMapper';
import { XlsxWorkbookDocument } from '../xlsxDocument';

const RED = { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFFC7CE' } }, font: { color: { argb: 'FF9C0006' }, bold: true } } as const;

function buildSource(): Workbook {
  const wb = new Workbook();
  const ws = wb.addWorksheet('Sales');
  ws.addRows([
    ['Region', 'Sales', 'Target'],
    ['North', 100, 150],
    ['South', 300, 200],
    ['East', 200, 250],
    ['West', 300, 100],
  ]);
  const add = (ref: string, rule: Record<string, unknown>) =>
    ws.addConditionalFormatting({ ref, rules: [rule as unknown as ConditionalFormattingRule] });
  add('B2:B5', { type: 'cellIs', operator: 'greaterThan', formulae: ['250'], style: RED, priority: 1 });
  add('A2:A5', { type: 'containsText', operator: 'containsText', text: 'th', style: RED, priority: 2 });
  add('B2:B5', { type: 'top10', rank: 1, style: RED, priority: 3 });
  add('B2:B5', { type: 'aboveAverage', aboveAverage: false, style: RED, priority: 4 });
  add('A2:C5', { type: 'expression', formulae: ['$B2<$C2'], style: RED, priority: 5 });
  add('C2:C5', {
    type: 'colorScale', priority: 6,
    cfvo: [{ type: 'min' }, { type: 'max' }],
    color: [{ argb: 'FFF8696B' }, { argb: 'FF63BE7B' }],
  });
  add('B2:B5', { type: 'dataBar', priority: 7, cfvo: [{ type: 'min' }, { type: 'max' }], color: { argb: 'FF638EC6' } });
  return wb;
}

async function reload(wb: Workbook): Promise<Workbook> {
  return workbookFromBlob(await saveXlsx(wb));
}

describe('conditionalFormatsOf', () => {
  test('maps Excel rule kinds onto grid columns and rows', async () => {
    const wb = await reload(buildSource());
    const ws = wb.getWorksheet('Sales') as Worksheet;
    const grid = sheetToGridData(ws);
    expect(grid.formatting.headerPromoted).toBe(true);
    const rules = conditionalFormatsOf(ws, { firstRowNumber: 2, columnCount: grid.columns.length, rowCount: grid.rows.length });
    const byPriority = Object.fromEntries(rules.map((r) => [r.priority, r]));
    expect(byPriority[1]).toMatchObject({
      type: 'cellValue', operator: 'greaterThan', value: 250, columnIds: ['B'], rows: { start: 1, end: 4 },
      style: { background: '#FFC7CE', color: '#9C0006', bold: true },
    });
    expect(byPriority[2]).toMatchObject({ type: 'text', operator: 'contains', text: 'th', columnIds: ['A'] });
    expect(byPriority[3]).toMatchObject({ type: 'topBottom', direction: 'top', rank: 1, percent: false });
    expect(byPriority[4]).toMatchObject({ type: 'average', direction: 'below' });
    expect(byPriority[5]).toMatchObject({ type: 'formula', formula: '=$B2<$C2', columnIds: ['A', 'B', 'C'] });
    expect(byPriority[6]).toMatchObject({ type: 'colorScale', stops: [{ type: 'min', color: '#F8696B' }, { type: 'max', color: '#63BE7B' }] });
    expect(byPriority[7]).toMatchObject({ type: 'dataBar', color: '#638EC6', columnIds: ['B'] });
  });

  test('mapped rules highlight the same cells Excel would', async () => {
    const wb = await reload(buildSource());
    const ws = wb.getWorksheet('Sales') as Worksheet;
    const grid = sheetToGridData(ws);
    const rules = conditionalFormatsOf(ws, { firstRowNumber: 2, columnCount: grid.columns.length, rowCount: grid.rows.length })
      .filter((r) => r.priority === 1 || r.priority === 2 || r.priority === 5)
      .map((r) => ({ ...r, style: { background: `p${r.priority}` } }));
    // The grid's rows start below the one with the names.
    const items = [{ __rowIdx: -1 }, ...grid.rows];
    const evaluateFormula = new FormulaEngine().createDetachedEvaluator(createGridDataAccessor(items, grid.columns));
    const f = createConditionalFormatter(rules, { items, columns: grid.columns, evaluateFormula });
    const bg = (row: number, col: string) => f?.getCellFormat(grid.rows[row] as (typeof grid.rows)[number], col)?.style.background;
    // > 250: South (300) and West (300); priority 1 beats the formula rule
    expect(grid.rows.map((_, i) => bg(i, 'B'))).toEqual(['p5', 'p1', 'p5', 'p1']);
    // contains "th": North, South
    expect(grid.rows.map((_, i) => bg(i, 'A'))).toEqual(['p2', 'p2', 'p5', undefined]);
    // $B<$C: North, East
    expect(grid.rows.map((_, i) => bg(i, 'C'))).toEqual(['p5', undefined, 'p5', undefined]);
  });

  test('a range can start on the header row', async () => {
    const wb = new Workbook();
    const ws = wb.addWorksheet('S');
    ws.addRows([['H'], [1], [2]]);
    ws.addConditionalFormatting({ ref: 'A1:A3', rules: [{ type: 'expression', formulae: ['A1>1'], priority: 1 } as ConditionalFormattingRule] });
    const loaded = (await reload(wb)).getWorksheet('S') as Worksheet;
    const [rule] = conditionalFormatsOf(loaded, { firstRowNumber: 2, columnCount: 1, rowCount: 2 });
    expect(rule).toMatchObject({ type: 'formula', formula: '=A2>1', rows: { start: 1, end: 2 } });
  });

  test('a sheet without conditional formats maps to no rules', async () => {
    const wb = new Workbook();
    wb.addWorksheet('S').addRows([['a'], [1]]);
    expect(conditionalFormatsOf((await reload(wb)).getWorksheet('S'), { firstRowNumber: 2, columnCount: 1, rowCount: 1 })).toEqual([]);
  });

  test('export keeps the original conditional formats after edits', async () => {
    const wb = await reload(buildSource());
    const doc = new XlsxWorkbookDocument(wb);
    doc.setCellValues('Sales', [{ rowId: 0, columnId: 'B', value: 999 }]);
    const out = await workbookFromBlob(await doc.toBlob());
    const original = wb.getWorksheet('Sales')!.conditionalFormattings;
    const written = out.getWorksheet('Sales')!.conditionalFormattings;
    expect(written.map((c) => [c.ref, c.rules.map((r) => r.type)])).toEqual(original.map((c) => [c.ref, c.rules.map((r) => r.type)]));
    expect(out.getWorksheet('Sales')?.getCell('B2').value).toBe(999);
  });

  test('a rule over several ranges reads its formula from the first one', async () => {
    const wb = new Workbook();
    const ws = wb.addWorksheet('Data');
    ws.addRows([['A', 'B', 'C'], [1, 0, 9], [9, 0, 1], [1, 0, 9]]);
    ws.addConditionalFormatting({ ref: 'A2:A4 C3:C4', rules: [{ type: 'expression', formulae: ['A2>5'], style: RED, priority: 1 } as unknown as ConditionalFormattingRule] });
    const loaded = (await reload(wb)).getWorksheet('Data') as Worksheet;
    const rules = conditionalFormatsOf(loaded, { firstRowNumber: 2, columnCount: 3, rowCount: 3 });
    expect(rules).toMatchObject([{ columnIds: ['A'], rows: { start: 1, end: 3 }, moreRanges: [{ columnIds: ['C'], rows: { start: 2, end: 3 } }], formula: '=A2>5' }]);
    // The upper left cell counts, also when its range isn't the first, or not in the grid.
    ws.addConditionalFormatting({ ref: 'C2:C4 A1:A1', rules: [{ type: 'expression', formulae: ['A1>5'], style: RED, priority: 2 } as unknown as ConditionalFormattingRule] });
    const [, moved] = conditionalFormatsOf(ws, { firstRowNumber: 2, columnCount: 3, rowCount: 3 });
    expect(moved).toMatchObject({ columnIds: ['C'], formula: '=C2>5' });
  });
});

test('ends without a number, and numbers where none is needed', () => {
  const ws = new Workbook().addWorksheet('S');
  ws.addRows([['A'], [1], [2], [3]]);
  const add = (rule: Record<string, unknown>) => ws.addConditionalFormatting({ ref: 'A2:A4', rules: [rule as unknown as ConditionalFormattingRule] });
  add({ type: 'iconSet', priority: 1, iconSet: '3Arrows', cfvo: [{ type: 'percent', value: 0 }, { type: 'percent' }, { type: 'percent' }] });
  add({ type: 'iconSet', priority: 2, iconSet: '3Arrows', cfvo: [{ type: 'percent', value: 0 }, { type: 'percent', value: 0 }, { type: 'percent', value: 50 }] });
  add({ type: 'colorScale', priority: 3, cfvo: [{ type: 'min', value: 'x' }, { type: 'max', value: 'A1' }], color: [{ argb: 'FFF8696B' }, { argb: 'FF63BE7B' }] });
  add({ type: 'colorScale', priority: 4, cfvo: [{ type: 'formula', value: 'A1' }, { type: 'max' }], color: [{ argb: 'FFF8696B' }, { argb: 'FF63BE7B' }] });
  const rules = conditionalFormatsOf(ws, { firstRowNumber: 2, columnCount: 1, rowCount: 3 });
  expect(rules).toMatchObject([{ type: 'iconSet', thresholds: [33, 67] }, { type: 'iconSet', thresholds: [0, 50] }, { type: 'colorScale' }]);
});

test('averages with standard deviations, and with those equal to them', () => {
  const ws = new Workbook().addWorksheet('S');
  ws.addRows([['A'], [1], [2]]);
  for (const more of [{ stdDev: 1 }, { equalAverage: true }]) ws.addConditionalFormatting({ ref: 'A2:A3', rules: [{ type: 'aboveAverage', priority: 1, style: RED, ...more } as unknown as ConditionalFormattingRule] });
  expect(conditionalFormatsOf(ws, { firstRowNumber: 2, columnCount: 1, rowCount: 2 })).toMatchObject([{ type: 'average', stdDev: 1 }, { type: 'average', orEqual: true }]);
});
