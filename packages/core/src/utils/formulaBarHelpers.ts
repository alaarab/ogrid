/**
 * Formula bar helper utilities.
 *
 * Extracts cell/range references from a formula string for highlighting.
 * Uses the formula tokenizer to parse CELL_REF and range tokens.
 */

import { findReferences } from '../formula/referenceRewriter';
import { dateToEditText } from './dateFormatter';

/** A parsed reference from a formula  -  either a single cell or a range. */
export interface FormulaReference {
  type: 'cell' | 'range';
  col: number;
  row: number;
  endCol?: number;
  endRow?: number;
  /** Color palette index (cycles through 0-5). */
  colorIndex: number;
}

/**
 * Handle Enter/Escape key events in the formula bar input.
 * Shared by the React UI packages.
 */
export function handleFormulaBarKeyDown(
  key: string,
  preventDefault: () => void,
  onCommit: () => void,
  onCancel: () => void,
): void {
  if (key === 'Enter') {
    preventDefault();
    onCommit();
  } else if (key === 'Escape') {
    preventDefault();
    onCancel();
  }
}

/**
 * Process a formula bar commit: if the text starts with '=', set as formula;
 * otherwise clear any existing formula and commit as a plain value.
 */
export function processFormulaBarCommit(
  text: string,
  col: number,
  row: number,
  setFormula: (col: number, row: number, formula: string | null) => void,
  onCellValueChanged?: (col: number, row: number, value: unknown) => void,
): void {
  const trimmed = text.trim();
  if (trimmed.startsWith('=')) {
    setFormula(col, row, trimmed);
  } else {
    setFormula(col, row, null);
    onCellValueChanged?.(col, row, trimmed);
  }
}

/**
 * Derive the display text for a formula bar from the active cell.
 * Returns the formula string (with '=' prefix) if the cell has a formula,
 * otherwise the stringified raw value.
 */
export function deriveFormulaBarText(
  col: number | null,
  row: number | null,
  getFormula?: (col: number, row: number) => string | undefined,
  getRawValue?: (col: number, row: number) => unknown,
): string {
  if (col == null || row == null) return '';
  const formula = getFormula?.(col, row);
  if (formula) return formula; // formula already includes the leading '='
  const raw = getRawValue?.(col, row);
  return raw == null ? '' : raw instanceof Date ? dateToEditText(raw) : String(raw);
}

/**
 * Check whether a formula text is in a position where a cell reference can be inserted
 * at the cursor. Returns true when the text starts with '=' and the character before the
 * cursor is an operator, paren, comma, colon, whitespace, or the cursor is right after '='.
 */
export function canInsertReference(text: string, cursorPos: number): boolean {
  if (!text.startsWith('=')) return false;
  if (cursorPos <= 1) return true; // Right after '='
  const before = text[cursorPos - 1];
  if (before === undefined) return false;
  return /[+\-*/^%&=<>(,:\s]/.test(before);
}

/**
 * Insert a cell reference into formula text at the given cursor position.
 * If `canInsertReference` returns false (cursor is adjacent to a token), the reference
 * replaces the preceding token back to the last operator/delimiter.
 *
 * @returns Updated text and new cursor position after the inserted reference.
 */
export function insertReferenceAtCursor(
  text: string,
  cursorPos: number,
  reference: string,
): { text: string; cursorPos: number } {
  if (canInsertReference(text, cursorPos)) {
    // Simple insertion
    const newText = text.substring(0, cursorPos) + reference + text.substring(cursorPos);
    return { text: newText, cursorPos: cursorPos + reference.length };
  }
  // Replace the preceding token (e.g., a partial cell ref the user started typing)
  let replaceStart = cursorPos;
  while (replaceStart > 1) {
    const ch = text[replaceStart - 1];
    if (ch !== undefined && !/[A-Za-z0-9$]/.test(ch)) break;
    replaceStart--;
  }
  const newText = text.substring(0, replaceStart) + reference + text.substring(cursorPos);
  return { text: newText, cursorPos: replaceStart + reference.length };
}

/**
 * The cells to outline while a formula is typed. References to another sheet
 * are left out, and those to `sheet`, the name of the one on screen, are in.
 */
export function extractFormulaReferences(formula: string, sheet?: string): FormulaReference[] {
  if (formula?.[0] !== '=') return [];
  // Text or the name of a sheet may not be finished yet.
  for (const rest of ['', '"', "'!"]) {
    try {
      return findReferences(formula + rest)
        .filter((reference) => reference.sheet === undefined || reference.sheet.toLowerCase() === sheet?.toLowerCase())
        .map(({ kind, start, end }, i) => ({
          type: kind === 'cell' ? 'cell' : 'range', col: start.col, row: start.row, colorIndex: i % 6,
          ...(kind === 'cell' ? {} : { endCol: end.col, endRow: end.row }),
        }));
    } catch { /* Not finished in this way. */ }
  }
  return [];
}
