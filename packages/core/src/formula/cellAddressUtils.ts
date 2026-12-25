/**
 * Cell address parsing and formatting utilities for the formula system.
 * Extends the existing cellReference.ts with reverse parsing and absolute reference support.
 */

import { indexToColumnLetter, columnLetterToIndex } from '../utils/cellReference';
import type { ICellAddress, ICellRange, CellKey } from './types';
import { SHEET_COLS, SHEET_ROWS } from './wholeReferences';

// Re-export columnLetterToIndex so existing formula/index.ts barrel keeps working
export { columnLetterToIndex };

/** Regex for a cell reference: optional $ before letters, optional $ before digits. */
const CELL_REF_RE = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/;

/**
 * Parse a cell reference string like "A1", "$B$2", "$A1", "A$1".
 * Returns null on invalid input.
 */
export function parseCellRef(ref: string): ICellAddress | null {
  const m = ref.match(CELL_REF_RE);
  if (!m) return null;
  const absCol = m[1] === '$';
  const colLetters = m[2];
  const absRow = m[3] === '$';
  const rowDigits = m[4];
  if (colLetters === undefined || rowDigits === undefined) return null;
  const rowNum = parseInt(rowDigits, 10);
  if (rowNum < 1 || rowNum > SHEET_ROWS || columnLetterToIndex(colLetters) >= SHEET_COLS) return null;
  return {
    col: columnLetterToIndex(colLetters),
    row: rowNum - 1, // 0-based internally
    absCol,
    absRow,
  };
}

/**
 * Parse a range string like "A1:B10".
 * Returns null on invalid input.
 */
export function parseRange(rangeStr: string): ICellRange | null {
  const parts = rangeStr.split(':');
  const startStr = parts[0];
  const endStr = parts[1];
  if (parts.length !== 2 || startStr === undefined || endStr === undefined) return null;
  const start = parseCellRef(startStr);
  const end = parseCellRef(endStr);
  if (!start || !end) return null;
  return { start, end };
}

/** A sheet name as formulas have it before a `!`. */
export function quoteSheetName(name: string): string {
  // `A1!` and `R1C1!` read as cells, `2024!` as a number.
  const isPlain = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$|^R\d*C?\d*$|^C\d*$/i.test(name);
  return isPlain ? name : `'${name.replace(/'/g, "''")}'`;
}

/**
 * Convert a cell address back to a display string like "A1", "$A$1", or "Sheet2!A1".
 */
export function formatAddress(addr: ICellAddress): string {
  const colStr = (addr.absCol ? '$' : '') + indexToColumnLetter(addr.col);
  const rowStr = (addr.absRow ? '$' : '') + (addr.row + 1);
  const cellStr = colStr + rowStr;
  if (addr.sheet) {
    return `${quoteSheetName(addr.sheet)}!${cellStr}`;
  }
  return cellStr;
}

/**
 * Convert (col, row) to a CellKey for Map storage.
 * When sheet is specified: "sheetName:col,row". Otherwise: "col,row".
 */
export function toCellKey(col: number, row: number, sheet?: string): CellKey {
  if (sheet) return `${sheet}:${col},${row}`;
  return `${col},${row}`;
}

/**
 * Parse a CellKey back to (col, row) and optional sheet.
 */
export function fromCellKey(key: CellKey): { col: number; row: number; sheet?: string } {
  // The "col,row" tail never contains ':', so the LAST colon splits off the
  // sheet  -  sheet names may themselves contain digits, ':' or ','.
  const colonIdx = key.lastIndexOf(':');
  if (colonIdx >= 0) {
    // Has sheet prefix: "sheetName:col,row"
    const sheet = key.substring(0, colonIdx);
    const rest = key.substring(colonIdx + 1);
    const commaIdx = rest.indexOf(',');
    return {
      col: parseInt(rest.substring(0, commaIdx), 10),
      row: parseInt(rest.substring(commaIdx + 1), 10),
      sheet,
    };
  }
  const i = key.indexOf(',');
  return {
    col: parseInt(key.substring(0, i), 10),
    row: parseInt(key.substring(i + 1), 10),
  };
}
