// Excel's data validation and the grid's rules, both ways. The workbook's own
// rules stay as they are until someone changes a rule; then those on loaded
// cells are replaced.

import { columnLetterToIndex, indexToColumnLetter, replaceDataValidationRange, validationDateSerial } from '@alaarab/ogrid-core';
import type { IDataValidationRule, IDataValidationChange } from '@alaarab/ogrid-core';
import { adjustFormulaReferences, FormulaError } from '@alaarab/ogrid-core/formula';
import { normalizeFormula, toFileFormula } from './formulaReferences';
import type { SheetRow } from './sheetMapper';
import type { DataValidation, Worksheet } from './workbook';
import type { SheetFormulaEngine } from './xlsxDocument';
import { encodeRange, parseRanges, type Range } from './workbook/address';
import { RangeIndex } from './workbook/rangeIndex';

type GridRule = IDataValidationRule<SheetRow>;
/** The part of a sheet that the grid has: `rowCount` rows from `firstRowNumber` on. */
export interface ValidationLayout { firstRowNumber: 1 | 2; columnCount: number; rowCount: number }

/** Days between the date system of old Mac files and the one the grid counts in. */
const DATE_1904 = 1462;

/** A rule, yet without the cells it is for. */
function readRule(rule: DataValidation, { workbook }: Worksheet): GridRule | undefined {
  const { type, formulae: [first, second] = [], errorStyle } = rule;
  // "Any value" only has a message to show, which the grid has no place for. It stays in the file.
  if (type === 'any') return undefined;
  const base = {
    columnIds: [],
    allowBlank: rule.allowBlank === true,
    inputMessage: { title: rule.promptTitle, text: rule.prompt ?? '', show: rule.showInputMessage === true },
    errorAlert: { style: errorStyle ?? 'stop', title: rule.errorTitle, message: rule.error, show: rule.showErrorMessage === true },
  };
  if (type === 'list') {
    const source = String(first ?? '');
    return {
      ...base, type, inCellDropdown: !rule.showDropDown,
      ...(source.startsWith('"') ? { values: source.slice(1, -1).replace(/""/g, '"').split(',').map((value) => value.trim()) } : { source: normalizeFormula(source).slice(1) }),
    };
  }
  if (type === 'custom') return { ...base, type, formula: normalizeFormula(String(first ?? '')) };
  const shift = type === 'date' && workbook.properties.date1904 ? DATE_1904 : 0;
  const bound = (value: string | number | Date): string | number =>
    typeof value === 'string' ? normalizeFormula(value) : typeof value === 'number' ? value + shift : validationDateSerial(value);
  return { ...base, type, operator: rule.operator ?? 'between', value: bound(first ?? ''), ...(second === undefined ? {} : { value2: bound(second) }) };
}

/** Rules on loaded cells. Their rows are those of the sheet, counted from zero. */
export function readDataValidations(sheet: Worksheet, layout: ValidationLayout): GridRule[] {
  const out: GridRule[] = [];
  for (const { sqref, rule } of sheet.dataValidations) {
    const ranges = parseRanges(sqref);
    const blocks = gridBlocks(ranges, layout);
    const [origin] = ranges;
    const mapped = blocks.length ? readRule(rule, sheet) : undefined;
    if (!mapped || !origin) continue;
    const anchor = { columnId: indexToColumnLetter(origin.left - 1), row: origin.top - 1 };
    for (const block of blocks) out.push({ ...mapped, ...block, id: `xlsx-validation-${out.length}`, anchor });
  }
  return out;
}

/** Loaded cells of some ranges, as few blocks of rows by columns: files often list a column cell by cell. */
function gridBlocks(ranges: readonly Range[], { firstRowNumber, rowCount, columnCount }: ValidationLayout): Array<{ columnIds: string[]; rows: { start: number; end: number } }> {
  const columns = new Map<number, Array<{ start: number; end: number }>>();
  for (const { top, left, bottom, right } of ranges) {
    const [start, end] = [Math.max(firstRowNumber, top) - 1, Math.min(rowCount + firstRowNumber - 1, bottom) - 1];
    if (end < start) continue;
    for (let col = left - 1; col < Math.min(right, columnCount); col++) {
      const spans = columns.get(col);
      if (spans) spans.push({ start, end });
      else columns.set(col, [{ start, end }]);
    }
  }
  const blocks = new Map<string, { columnIds: string[]; rows: { start: number; end: number } }>();
  for (const [col, spans] of [...columns].sort(([a], [b]) => a - b)) {
    const joined: Array<{ start: number; end: number }> = [];
    for (const span of spans.sort((a, b) => a.start - b.start)) {
      const last = joined[joined.length - 1];
      if (last && span.start <= last.end + 1) last.end = Math.max(last.end, span.end);
      else joined.push({ ...span });
    }
    for (const rows of joined) {
      const key = `${rows.start}:${rows.end}`;
      const block = blocks.get(key) ?? { columnIds: [], rows };
      block.columnIds.push(indexToColumnLetter(col));
      blocks.set(key, block);
    }
  }
  return [...blocks.values()];
}

/** Formulas that come to something else in another cell, even when they read the same. */
const BY_PLACE = /\b(?:ROW|COLUMN|INDIRECT)\s*\(/i;

/** Finds the choices that a list takes from cells, with the results formulas have now. Make a new one when those change. */
export function validationSourceResolver({ engine, accessor, sheet }: SheetFormulaEngine): (source: string, anchor?: { col: number; row: number }, cell?: { col: number; row: number }, changes?: readonly IDataValidationChange[]) => unknown[] | undefined {
  // Mostly all cells of a rule have the same choices, which can be many.
  const known = new Map<string, unknown[]>();
  return (source, anchor, cell, changes) => {
    const text = source.trim().replace(/^=/, '');
    const formula = anchor && cell ? adjustFormulaReferences(text, cell.col - anchor.col, cell.row - anchor.row) : text;
    const place = cell ?? { col: 0, row: 0 };
    const key = BY_PLACE.test(formula) ? `${formula} ${place.col}:${place.row}` : formula;
    const choices = changes?.length ? undefined : known.get(key);
    if (choices) return choices;
    const result = engine.createDetachedEvaluator(accessor, { home: sheet, preserveArrays: true, changes })(`=${formula}`, place, place);
    const values = result instanceof FormulaError ? [] : (Array.isArray(result) ? result.flat(Infinity) : [result]).filter((value) => value != null && value !== '');
    if (!changes?.length) known.set(key, values);
    return values;
  };
}

/** Put the grid's rules on the loaded cells, in place of those there. Rules elsewhere, such as on the header, stay. */
export function writeDataValidations(sheet: Worksheet, rules: GridRule[], layout: ValidationLayout, items?: SheetRow[]): void {
  const { firstRowNumber } = layout;
  const lastRow = firstRowNumber + layout.rowCount - 1;
  if (!layout.rowCount || !layout.columnCount) return;
  sheet.dataValidations.remove(encodeRange({ top: firstRowNumber, left: 1, bottom: lastRow, right: layout.columnCount }), (rule) => rule.type !== 'any');
  for (const rule of effectiveRules(rules, layout, items)) {
    const { start, end } = rowsOf(rule, layout);
    const columns = rule.columnIds.map(columnLetterToIndex).filter((col) => col >= 0 && col < layout.columnCount).sort((a, b) => a - b);
    const [first] = columns;
    if (first === undefined || start > end) continue;
    const ranges: Range[] = [];
    for (const col of columns) {
      const last = ranges[ranges.length - 1];
      if (last?.right === col) last.right++;
      else ranges.push({ top: start + 1, bottom: end + 1, left: col + 1, right: col + 1 });
    }
    // Excel reads a rule's formulas as written for its first cell.
    const anchor = rule.anchor ?? { columnId: rule.columnIds[0] ?? 'A', row: rule.rows?.start ?? start };
    const move = (formula: string) => adjustFormulaReferences(formula, first - columnLetterToIndex(anchor.columnId), start - anchor.row);
    sheet.dataValidations.add(ranges.map(encodeRange).join(' '), writeRule(rule, sheet, move));
  }
}

/** The rows of a rule that the grid has. */
function rowsOf({ rows }: GridRule, { firstRowNumber, rowCount }: ValidationLayout): { start: number; end: number } {
  const [first, last] = [firstRowNumber - 1, firstRowNumber + rowCount - 2];
  return { start: Math.max(first, rows?.start ?? first), end: Math.min(last, rows?.end ?? last) };
}

/** One rule per cell at most, the last one given, and none that need a function to say which rows they are for. */
function effectiveRules(rules: readonly GridRule[], layout: ValidationLayout, items: SheetRow[] | undefined): GridRule[] {
  let out: GridRule[] = [];
  // Mostly no rule has to make way for another, and then there is no need to go over all of them.
  const taken = new RangeIndex<Range>((range) => range);
  const put = (rule: GridRule, start: number, end: number) => {
    const places = rule.columnIds.map(columnLetterToIndex).map((col) => ({ top: start, bottom: end, left: col, right: col }));
    if (places.some((place) => !taken.crossing(place).next().done)) out = replaceDataValidationRange(out, rule.columnIds, { start, end }, rule);
    else out.push({ ...rule, rows: { start, end } });
    for (const place of places) taken.add(place);
  };
  for (const rule of rules) {
    const { start, end } = rowsOf(rule, layout);
    const { rowFilter } = rule;
    if (!rowFilter) { put(rule, start, end); continue; }
    if (!items) throw new Error('XLSX validation export with rowFilter requires the sheet rows.');
    const unfiltered = { ...rule, rowFilter: undefined, anchor: rule.anchor ?? { columnId: rule.columnIds[0] ?? 'A', row: start } };
    const isFor = (row: number) => { const item = items[row + 1 - layout.firstRowNumber]; return row <= end && item !== undefined && rowFilter(item, row); };
    for (let row = start; row <= end; row++) {
      const first = row;
      while (isFor(row)) row++;
      if (row > first) put(unfiltered, first, row - 1);
    }
  }
  return out;
}

function writeRule(rule: GridRule, sheet: Worksheet, move: (formula: string) => string): DataValidation {
  const { inputMessage, errorAlert } = rule;
  const inFile = (formula: string) => toFileFormula(move(formula));
  const bound = (value: number | string | Date | undefined): number | string => {
    if (typeof value === 'string' && value.startsWith('=')) return inFile(value);
    if (rule.type === 'date') {
      const serial = validationDateSerial(value);
      if (Number.isFinite(serial)) return serial - (sheet.workbook.properties.date1904 ? DATE_1904 : 0);
    }
    const clock = rule.type === 'time' ? /^(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?$/.exec(String(value)) : null;
    return clock ? (Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3] ?? 0)) / 86400 : typeof value === 'number' ? value : String(value ?? '');
  };
  const formulae = rule.type === 'list' ? [rule.values ? listSource(sheet, rule.values) : inFile(rule.source?.replace(/^=/, '') ?? '')]
    : rule.type === 'custom' ? [inFile(rule.formula)]
    : [bound(rule.value), ...(rule.value2 === undefined ? [] : [bound(rule.value2)])];
  return {
    type: rule.type, formulae,
    ...('operator' in rule && rule.operator ? { operator: rule.operator } : {}),
    ...(rule.type === 'list' && rule.inCellDropdown === false ? { showDropDown: true } : {}),
    allowBlank: rule.allowBlank === true,
    showInputMessage: inputMessage?.show !== false && !!inputMessage?.text,
    promptTitle: inputMessage?.title, prompt: inputMessage?.text,
    showErrorMessage: errorAlert?.show !== false, errorStyle: errorAlert?.style ?? 'stop',
    errorTitle: errorAlert?.title, error: errorAlert?.message,
  };
}

/** Choices written into a rule can't hold commas and take 255 characters at most; others go on a hidden sheet. */
function listSource(sheet: Worksheet, values: readonly unknown[]): string {
  const texts = values.map(String);
  const inline = `"${texts.join(',')}"`;
  if (inline.length <= 257 && texts.every((text) => !/[,;"\r\n]/.test(text))) return inline;
  const { workbook } = sheet;
  let name = '_OGridValidation';
  for (let n = 1; workbook.getWorksheet(name); n++) name = `_OGridValidation${n}`;
  const list = workbook.addWorksheet(name, { state: 'veryHidden' });
  texts.forEach((text, row) => { list.getCell(row + 1, 1).value = text; });
  const definedName = `${name}_List`;
  workbook.definedNames.add(`'${name}'!$A$1:$A$${texts.length}`, definedName);
  return definedName;
}
