import { columnLetterToIndex } from '../utils/cellReference';
import type { ICellAddress, ICellRange } from './types';

export const SHEET_ROWS = 1_048_576;
export const SHEET_COLS = 16_384;

/** `A:C` or `$2:$5`. */
export interface IWholeRef {
  axis: 'row' | 'col';
  /** As written, so not necessarily in order. */
  ends: [IWholeRefEnd, IWholeRefEnd];
}
interface IWholeRefEnd { index: number; abs: boolean }

export function parseWholeRef(text: string): IWholeRef | null {
  const match = /^(\$?)([A-Za-z]+|\d+):(\$?)([A-Za-z]+|\d+)$/.exec(text);
  if (!match) return null;
  const [, startAbs, start = '', endAbs, end = ''] = match;
  const axis = /\d/.test(start) ? 'row' : 'col';
  if (/\d/.test(end) !== (axis === 'row')) return null;
  const indexOf = (part: string) => axis === 'row' ? Number(part) - 1 : columnLetterToIndex(part);
  const ends: IWholeRef['ends'] = [{ index: indexOf(start), abs: startAbs === '$' }, { index: indexOf(end), abs: endAbs === '$' }];
  return ends.every(({ index }) => index >= 0 && index < (axis === 'row' ? SHEET_ROWS : SHEET_COLS)) ? { axis, ends } : null;
}

/** The cells of it. `sheet` is left out when there is none. */
export function wholeRange({ axis, ends: [first, last] }: IWholeRef, sheet?: string): ICellRange {
  const at = (end: IWholeRefEnd, other: number): ICellAddress => ({
    ...(axis === 'row' ? { col: other, row: end.index, absCol: true, absRow: end.abs } : { col: end.index, row: other, absCol: end.abs, absRow: true }),
    ...(sheet === undefined ? {} : { sheet }),
  });
  return { start: at(first, 0), end: at(last, (axis === 'row' ? SHEET_COLS : SHEET_ROWS) - 1) };
}

/** Whether a range has every row or every column of a sheet, and so mostly cells that nobody uses. */
export function isWhole({ start, end }: ICellRange): boolean {
  return Math.abs(end.row - start.row) === SHEET_ROWS - 1 || Math.abs(end.col - start.col) === SHEET_COLS - 1;
}
