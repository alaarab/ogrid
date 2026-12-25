// Formulas as the grid has them, and as they are in files. A plain formula in
// a file takes one cell of a range where it needs one value, which Excel shows
// with an `@`. Without that, the formula is one that can spill.

import { addImplicitIntersections, createBuiltInFunctions, withoutIntersections, type IFormulaFunction, type IFormulaTable, type IIntersectionOptions } from '@alaarab/ogrid-core/formula';
import { normalizeFormula, withTableName } from './formulaReferences';
import { argumentsOf } from './moreFunctions';
import type { CellInput, Workbook, Worksheet } from './workbook';
import { contains, encodeAddress } from './workbook/address';
import type { FormulaValue } from './workbook/cells';
import type { Table } from './workbook/tables';

let builtIn: ReadonlyMap<string, IFormulaFunction> | undefined;
const functions = (name: string) => (builtIn ??= createBuiltInFunctions()).get(name) ?? argumentsOf(name);

/** A table as the formula engine knows it. */
function formulaTable({ displayName: name, worksheet, range, columns, headerRow, totalsRow }: Table): IFormulaTable {
  return {
    name, sheet: worksheet.name, headerRow, totalsRow, columns: columns.map((column) => column.name),
    start: { col: range.left - 1, row: range.top - 1 }, end: { col: range.right - 1, row: range.bottom - 1 },
  };
}
export const formulaTables = (workbook: Workbook): IFormulaTable[] => workbook.allTables().map(formulaTable);

/** Names and what they stand for, for formulas on a sheet or, without one, on any. */
export function formulaNames({ definedNames }: Workbook, sheet?: Worksheet): Record<string, string> {
  const entries = sheet ? definedNames.knownOn(sheet) : [...definedNames].filter(({ sheetId }) => sheetId === undefined);
  return Object.fromEntries(entries.map(({ name, formula }) => [name, normalizeFormula(formula).slice(1)]));
}

/** Reads and writes the formulas of a sheet. Make a new one when names or tables change. */
export class FileFormulas {
  private readonly options: IIntersectionOptions;

  constructor(private readonly sheet?: Worksheet) {
    let tables: readonly IFormulaTable[] | undefined;
    const names = new Map(sheet ? Object.entries(formulaNames(sheet.workbook, sheet)).map(([name, formula]) => [name.toUpperCase(), formula]) : []);
    this.options = { functions, names, get tables() { return (tables ??= sheet ? formulaTables(sheet.workbook) : []); } };
  }

  /** What the grid shows for a formula, with "=". */
  read(stored: FormulaValue, row: number, col: number): string {
    const formula = normalizeFormula(stored.textAt(row, col));
    return stored.array === undefined ? this.asPlain(formula, row, col) : formula;
  }
  /** What Excel would make of it in a plain formula. */
  private asPlain(formula: string, row: number, col: number): string {
    const { options, sheet } = this;
    return addImplicitIntersections(formula, { ...options, get tables() { return options.tables ?? []; }, cell: { col: col - 1, row: row - 1, absCol: false, absRow: false, ...(sheet ? { sheet: sheet.name } : {}) } });
  }

  /** What to put in a cell for a formula of the grid. */
  write(formula: string, row: number, col: number): Extract<CellInput, { formula: string }> {
    const text = formula.startsWith('=') ? formula : `=${formula}`;
    const plain = withoutIntersections(text);
    const table = text.includes('[') && this.sheet?.workbook.allTables().find(({ worksheet, range }) => worksheet === this.sheet && contains(range, row, col));
    const named = (each: string) => table ? withTableName(each, table.displayName) : each;
    if (this.asPlain(plain, row, col) === text) return { formula: named(plain) };
    // Excel would take one cell of a range where this formula takes all.
    return { formula: named(text), shareType: 'array', dynamic: true, ref: encodeAddress(row, col) };
  }
}
