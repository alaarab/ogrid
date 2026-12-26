// Grid → .xlsx export: the inverse of sheetMapper. Mirrors the call shape of
// @alaarab/ogrid-core's exportToCsv (items, columns, getValue, filename) so
// the two exporters are interchangeable at the call site.

import { triggerBlobDownload, type CsvColumn, type ISpillRange } from '@alaarab/ogrid-core';
import { cellInput, shownResult } from './cellValues';
import { FileFormulas } from './fileFormulas';
import { saveXlsx, Workbook } from './workbook';
import { encodeRange } from './workbook/address';
import { isFormula } from './workbook/formulaSyntax';
import { shiftReferences } from './workbook/references';

export interface XlsxExportOptions {
  /** Worksheet name. Defaults to 'Sheet1'. */
  sheetName?: string;
  /** Current spill extents, with cached child values supplied by getValue. */
  spillRanges?: ISpillRange[];
  /**
   * Formula cells to emit, in the `{col, row, formula}` shape the grid's API
   * and `sheetToGridData` have. Each is written with its result, which Excel
   * shows at once and works out again on open.
   * Items and columns must retain the order used to key these formulas.
   */
  formulas?: Array<{ col: number; row: number; formula: string }>;
  /**
   * The grid's `firstRowNumber`, from which `formulas` and `spillRanges` count.
   * With 1, the default, they move down to make room for the column names; with
   * 2 they have that room already.
   */
  firstRowNumber?: 1 | 2;
}

/** Build a workbook from grid data: a header row from column names, then one row per item. */
export function workbookFromGridData<T>(
  items: T[],
  columns: CsvColumn[],
  getValue: (item: T, columnId: string) => unknown,
  { sheetName, spillRanges, formulas = [], firstRowNumber = 1 }: XlsxExportOptions = {},
): Workbook {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet(sanitizeSheetName(sheetName));
  sheet.addRow(columns.map((column) => column.name));
  for (const item of items) sheet.addRow(columns.map((column) => cellInput(getValue(item, column.columnId))));

  // From a place in the grid, which counts from zero, to one in the sheet, which has the names in row 1.
  const down = 2 - firstRowNumber;
  const formulasInFile = new FileFormulas(sheet);
  for (const { col, row, formula } of formulas) {
    const column = columns[col];
    const item = items[row + 1 - firstRowNumber];
    if (column === undefined || item === undefined) continue;
    // Excel can't open a file with a formula it can't parse.
    if (!isFormula(formula.replace(/^=/, ''))) { sheet.getCell(row + 1 + down, col + 1).value = formula; continue; }
    const spill = spillRanges?.find((range) => range.anchorCol === col && range.anchorRow === row);
    const [top, left] = [row + 1 + down, col + 1];
    sheet.getCell(top, left).value = {
      ...formulasInFile.write(down ? shiftReferences(formula.replace(/^=/, ''), sheet.name, sheet.name, 'row', 1, down) : formula, top, left),
      result: shownResult(getValue(item, column.columnId)),
      ...(spill ? { shareType: 'array', dynamic: true, ref: encodeRange({ top, left, bottom: spill.endRow + 1 + down, right: spill.endCol + 1 }) } : {}),
    };
  }
  return workbook;
}

/**
 * Export grid data as a downloaded .xlsx file (browser-only). Mirrors
 * `exportToCsv(items, columns, getValue, filename)` from @alaarab/ogrid-core.
 */
export async function exportToXlsx<T>(
  items: T[],
  columns: CsvColumn[],
  getValue: (item: T, columnId: string) => unknown,
  filename?: string,
  options?: XlsxExportOptions,
): Promise<void> {
  const blob = await saveXlsx(workbookFromGridData(items, columns, getValue, options));
  triggerBlobDownload(blob, filename ?? `export_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

function sanitizeSheetName(name = 'Sheet1'): string {
  const sanitized = name.replace(/[\\/*?:[\]]/g, '_').trim().slice(0, 31).replace(/^'+|'+$/g, '');
  return !sanitized || sanitized.toLowerCase() === 'history' ? 'Sheet1' : sanitized;
}
