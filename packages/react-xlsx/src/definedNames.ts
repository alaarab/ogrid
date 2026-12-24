import type ExcelJS from 'exceljs';

/**
 * A defined name as the file wrote it. ExcelJS keeps only names that are plain
 * cell ranges: constants, formulas and whole columns lose their value, and
 * names scoped to a sheet lose their scope. Saving writes the original back.
 */
export interface SourceDefinedName {
  attrs: Record<string, string>;
  /** Sheet the name is scoped to; undefined for the whole workbook. */
  scope?: string;
  text: string;
  /** What ExcelJS held for the name when it was read, to tell when a caller changed it since. */
  held: string;
}

const names = new WeakMap<ExcelJS.Workbook, SourceDefinedName[]>();

/** What ExcelJS holds for a name: its ranges, or the page setup that print names are read into. */
function heldByExcelJS(workbook: ExcelJS.Workbook, name: string, scope: string | undefined): string {
  const pageSetup = scope === undefined ? undefined : workbook.getWorksheet(scope)?.pageSetup;
  if (name === '_xlnm.Print_Area') return JSON.stringify(pageSetup?.printArea ?? null);
  if (name === '_xlnm.Print_Titles') return JSON.stringify([pageSetup?.printTitlesRow ?? null, pageSetup?.printTitlesColumn ?? null]);
  return JSON.stringify(workbook.definedNames.model.find((entry) => entry.name === name)?.ranges ?? []);
}

export function setSourceDefinedNames(workbook: ExcelJS.Workbook, entries: Array<Omit<SourceDefinedName, 'held'>>): void {
  names.set(workbook, entries.map((entry) => ({ ...entry, held: heldByExcelJS(workbook, entry.attrs.name ?? '', entry.scope) })));
}

/** The original names still in force: their sheet exists and no caller changed them through ExcelJS. */
export function sourceDefinedNamesOf(workbook: ExcelJS.Workbook): SourceDefinedName[] {
  return (names.get(workbook) ?? []).filter((entry) =>
    (entry.scope === undefined || workbook.getWorksheet(entry.scope) !== undefined)
    && heldByExcelJS(workbook, entry.attrs.name ?? '', entry.scope) === entry.held);
}

/** Carry the names to a copy of the workbook, shifting their references after a structure edit. */
export function copyDefinedNames(from: ExcelJS.Workbook, to: ExcelJS.Workbook, shift: (text: string) => string = (text) => text): void {
  const entries = sourceDefinedNamesOf(from);
  if (entries.length) setSourceDefinedNames(to, entries.map(({ attrs, scope, text }) => ({ attrs, scope, text: shift(text) })));
}
