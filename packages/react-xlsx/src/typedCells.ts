// Typing into cells of the grid as in Excel: what a cell makes of the text,
// and the text a cell gives to edit.

import { dateToEditText } from '@alaarab/ogrid-core';
import { ERROR_CODES } from './workbook/types';
import { isBlank, isFormulaText, isKeptText } from './cellValues';
import { readTypedText, type DateOrder, type TypedValue } from './workbook/typedText';

const isGeneral = (numFmt: string | undefined) => !numFmt || numFmt === 'General';
/** Whether a cell shows percentages: `0.0%`, but not `0 "% of all"`. */
const isPercent = (numFmt: string | undefined) => !!numFmt?.includes('%') && numFmt.replace(/"[^"]*"|\\./g, '').includes('%');

/** What a cell with this number format makes of typed text. The result has a number format when the cell should get one. */
export function typeInto(text: string, numFmt: string | undefined, order: DateOrder): TypedValue {
  if (numFmt === '@') return { value: ERROR_CODES.has(text) ? `'${text}` : isKeptText(text.trim()) ? text.trim() : text };
  const typed = readTypedText(text, order);
  const { value } = typed;
  // 5 is 5% where percentages are shown, and 0.5 is 50%.
  if (typeof value === 'number' && isPercent(numFmt) && Math.abs(value) >= 1 && !text.includes('%')) return { value: Number((value / 100).toPrecision(15)) };
  return isGeneral(numFmt) ? typed : { value };
}

/** What to type into a cell to get the value it has. */
export function textToType(value: unknown, numFmt: string | undefined, order: DateOrder): string {
  if (isBlank(value)) return '';
  if (value instanceof Date) return dateToEditText(value).replace(/^1899-12-31 /, '');
  if (typeof value === 'number') return isPercent(numFmt) ? `${Number((value * 100).toPrecision(15))}%` : String(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  const text = String(value);
  return numFmt === '@' || isFormulaText(text) || readTypedText(text, order).value === text ? text : `'${text}`;
}
