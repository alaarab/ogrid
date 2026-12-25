import { expect, test } from 'bun:test';
import { FormulaError } from '@alaarab/ogrid-core/formula';
import { Calculator } from '../calculator';
import { workbookFromBlob } from '../loadWorkbook';
import { argumentsOf, loadMoreFunctions } from '../moreFunctions';
import { runThrough } from '../workbook/steps';
import { saveXlsx, Workbook, type CellValue } from '../workbook';
import { XlsxWorkbookDocument } from '../xlsxDocument';

/** A1:A3 are 1 to 3 and the formulas are from B1 down, with a result or without. */
async function open(formulas: Array<[formula: string, result?: number]>) {
  const wb = new Workbook();
  const sheet = wb.addWorksheet('S');
  sheet.addRows([[1], [2], [3]]);
  formulas.forEach(([formula, result], i) => { sheet.getCell(`B${i + 1}`).value = { formula, result: result as CellValue } as CellValue; });
  const doc = new XlsxWorkbookDocument(await workbookFromBlob(await saveXlsx(wb)), { headerRow: 'none' });
  doc.sheet('S');
  return { doc, value: (row: number, column = 'B') => doc.getValue('S', row, column) };
}

test('a calculator that gets them later goes on with the formulas that had to wait', async () => {
  const wb = new Workbook();
  const sheet = wb.addWorksheet('S');
  sheet.addRows([[1], [2]]);
  sheet.getCell('B1').value = { formula: 'HEX2DEC("FF")' };
  sheet.getCell('B2').value = { formula: 'IFERROR(BIN2DEC("11"),0)' };
  sheet.getCell('B3').value = { formula: 'HEX2DEC("0A")', result: 99 };
  const calculate = (isStale: boolean) => {
    const calculator = new Calculator(wb, { stateOf: () => undefined, isStale, hasMoreFunctions: false, onFiltered: () => {} });
    runThrough(calculator.open('S'));
    return { calculator, values: () => [0, 1, 2].map((row) => { const value = calculator.valueAt({ sheet: 'S', col: 1, row }); return value instanceof FormulaError ? value.type : value; }) };
  };
  const { calculator, values } = calculate(false);
  expect(values()).toEqual(['#NAME?', 0, 99]);
  expect(calculator.lacksFunctions).toBe(true);
  calculator.addFunctions(await loadMoreFunctions());
  // The file has a result for the last one, and nothing changed.
  expect(values()).toEqual([255, 3, 99]);
  expect(calculator.lacksFunctions).toBe(false);
  const stale = calculate(true);
  stale.calculator.addFunctions(await loadMoreFunctions());
  expect(stale.values()).toEqual([255, 3, 10]);
});

test('a workbook without results gets them, also where nobody edits', async () => {
  const { doc, value } = await open([['HEX2DEC("FF")'], ['SUM(A1:A3)', 6]]);
  await doc.completeFormulas();
  expect([value(0), value(1)]).toEqual([255, 6]);
});

test('formulas with them follow edits, and are saved as Excel wants them', async () => {
  const { doc, value } = await open([['BITAND(A1,3)', 99], ['A3*2', 6]]);
  await doc.prepareFormulas();
  expect(value(0)).toBe(99);
  doc.setCellValues('S', [{ rowId: 0, columnId: 'A', value: 7 }, { rowId: 1, columnId: 'A', value: '=TAKE(A3:A3,1,1)' }, { rowId: 2, columnId: 'B', value: '=TAKE(A1:A2,2)' }]);
  expect([value(0), value(1, 'A')]).toEqual([3, 3]);
  const sheet = (await workbookFromBlob(await doc.toBlob())).getWorksheet('S');
  expect(sheet?.getCell('B1').value).toEqual({ formula: '_xlfn.BITAND(A1,3)', result: 3 });
  expect(sheet?.getCell('B3').value).toMatchObject({ formula: '_xlfn.TAKE(A1:A2,2)', result: 7, shareType: 'array' });
});

test('edits made before they are there count too', async () => {
  const { doc, value } = await open([['BITOR(A1,8)', 9]]);
  doc.setCellValues('S', [{ rowId: 0, columnId: 'A', value: 2 }]);
  await doc.toBlob();
  expect(value(0)).toBe(10);
});

test('formulas of a file take one cell of a range where these functions want one value', async () => {
  // Also before the functions are there: the list has to be complete.
  for (const [name, { oneValue }] of Object.entries(await loadMoreFunctions())) expect([name, argumentsOf(name)?.oneValue]).toEqual([name, oneValue ?? []]);
  const { doc, value } = await open([['ACOSH(A1:A3)'], ['COSH(A1:A3)'], ['AVEDEV(A1:A3)']]);
  await doc.completeFormulas();
  expect([doc.sheet('S')?.formulaAt(1, 'B'), doc.sheet('S')?.formulaAt(2, 'B')]).toEqual(['=COSH(@A1:A3)', '=AVEDEV(A1:A3)']);
  expect(value(0)).toBe(0);
  expect(value(1)).toBeCloseTo(Math.cosh(2));
  expect(value(2)).toBeCloseTo(2 / 3);
});
