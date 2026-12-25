// Values on their way between a workbook and the grid.

import { ERROR_CODES, type CellErrorValue, type CellInput, type FormulaResult } from './workbook';
import { needsTextMark } from './workbook/typedText';
import { DateValue, FormulaValue, type Stored } from './workbook/cells';

/** What the grid holds for a cell: text for rich text, the code of an error, '' for nothing, undefined for a formula without a result. */
export function gridValue(stored: Stored | undefined): unknown {
  if (stored === null || stored === undefined) return '';
  if (typeof stored !== 'object') return stored;
  if (stored instanceof DateValue) return stored.date;
  if (stored instanceof FormulaValue) return stored.result === null ? undefined : gridValue(stored.result);
  return 'error' in stored ? stored.error : stored.richText.map((run) => run.text).join('');
}

/** What a grid value is in a workbook. An error's code becomes the error, as when it is typed in Excel. */
export function cellInput(value: unknown): CellInput {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return ERROR_CODES.has(value) ? { error: value } as CellErrorValue : value;
  if (typeof value === 'boolean' || value instanceof Date) return value;
  // The formula engine's errors.
  const { type } = value as { type?: unknown };
  return typeof type === 'string' && ERROR_CODES.has(type) ? { error: type } as CellErrorValue : String(value);
}

/** What the grid's engine says when it can't work something out. Excel may know the name, and doesn't have the other two. */
const NO_RESULT = new Set(['#NAME?', '#CIRC!', '#ERROR!']);

/** The same for what a grid shows for a formula, where the code of an error is text. Undefined when it isn't known; then Excel works it out. */
export function shownResult(value: unknown): FormulaResult | undefined {
  if (value === '') return '';
  const input = NO_RESULT.has(String(value)) ? null : cellInput(value);
  return input === null ? undefined : input as FormulaResult;
}

/** The same for what the engine has. Its errors are objects, so text such as that of ="#N/A" stays text. */
export const formulaResult = (value: unknown): FormulaResult | undefined => typeof value === 'string' ? value : shownResult(value);

export const isBlank = (value: unknown): value is '' | null | undefined => value === '' || value === null || value === undefined;

/** Text the grid takes for a formula, which can turn out not to be one. */
export const isFormulaText = (value: unknown): value is string => typeof value === 'string' && value.length > 1 && value.startsWith('=');

/** Text that would be a formula or error without the apostrophe in front of it. */
export const isKeptText = (value: unknown): value is string => typeof value === 'string' && value.startsWith("'") && needsTextMark(value);
/** The same as the workbook has it, and as people see it. */
export const withoutMark = (value: unknown): unknown => isKeptText(value) ? value.slice(1) : value;
