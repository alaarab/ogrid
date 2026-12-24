// Grid → .xlsx export: the inverse of sheetMapper. Mirrors the call shape of
// @alaarab/ogrid-core's exportToCsv (items, columns, getValue, filename) so
// the two exporters are interchangeable at the call site.

import { triggerBlobDownload, type CsvColumn, type ISpillRange } from '@alaarab/ogrid-core';
import { cellInput, formulaResult } from './cellValues';
import { rebaseFormulaRows } from './formulaReferences';
import { saveXlsx, Workbook } from './workbook';
import { encodeRange } from './workbook/address';
import { isFormula } from './workbook/formulaSyntax';

export interface XlsxExportOptions {
  /** Worksheet name. Defaults to 'Sheet1'. */
  sheetName?: string;
  /** Current spill extents, with cached child values supplied by getValue. */
  spillRanges?: ISpillRange[];
  /**
   * Formula cells to emit, in the same `{col, row, formula}` shape
   * `sheetToGridData` produces on import (0-based data coordinates, header
   * row excluded). Each is written with its result, which Excel shows at once
   * and works out again on open. The public grid API does not expose
   * formulas, so pass this through from the `initialFormulas` you already hold
   * (e.g. from an imported workbook).
   * References use grid data coordinates; export adds one row for headers.
   * Items and columns must retain the order used to key these formulas.
   */
  formulas?: Array<{ col: number; row: number; formula: string }>;
}

/** Build a workbook from grid data: a header row from column names, then one row per item. */
export function workbookFromGridData<T>(
  items: T[],
  columns: CsvColumn[],
  getValue: (item: T, columnId: string) => unknown,
  { sheetName, spillRanges, formulas = [] }: XlsxExportOptions = {},
): Workbook {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet(sanitizeSheetName(sheetName));
  sheet.addRow(columns.map((column) => column.name));
  for (const item of items) sheet.addRow(columns.map((column) => cellInput(getValue(item, column.columnId))));

  for (const { col, row, formula } of formulas) {
    const column = columns[col];
    const item = items[row];
    if (column === undefined || item === undefined) continue;
    // Excel can't open a file with a formula it can't parse.
    if (!isFormula(formula.replace(/^=/, ''))) { sheet.getCell(row + 2, col + 1).value = formula; continue; }
    const spill = spillRanges?.find((range) => range.anchorCol === col && range.anchorRow === row);
    // One row down for the header, and one because sheets count from 1.
    const [top, left] = [row + 2, col + 1];
    sheet.getCell(top, left).value = {
      formula: rebaseFormulaRows(formula, 1),
      result: formulaResult(getValue(item, column.columnId)),
      ...(spill ? { shareType: 'array', dynamic: true, ref: encodeRange({ top, left, bottom: spill.endRow + 2, right: spill.endCol + 1 }) } : {}),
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
