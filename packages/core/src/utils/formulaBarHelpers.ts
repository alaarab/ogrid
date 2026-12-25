/**
 * Formula bar helper utilities.
 *
 * Extracts cell/range references from a formula string for highlighting.
 * Uses the formula tokenizer to parse CELL_REF and range tokens.
 */

import { getFormulaCaretContext } from '../formula/formulaAutocomplete';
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
 * Whether a cell reference can go into a formula at the cursor: after `=`, an
 * operator, a parenthesis or a comma, with or without spaces, and not in text.
 */
export function canInsertReference(text: string, cursorPos: number): boolean {
  if (!text.startsWith('=')) return false;
  if (cursorPos <= 1) return true; // Right after '='
  return /[-+*/^&=<>(,:@]\s*$/.test(text.slice(0, cursorPos)) && !getFormulaCaretContext(text, cursorPos).inString;
}

/** A reference (`A1`, `C:C`, `4:4`) at the end of a text, with the sheet it names. */
const REFERENCE_BEFORE = /(?:(?:'(?:[^']|'')*'|[\p{L}_][\p{L}\d_.]*)!)?(?:\$?[a-z]{1,3}\$?\d+|\$?[a-z]{1,3}:\$?[a-z]{1,3}|\$?\d+:\$?\d+)$/iu;

/**
 * Insert a cell reference into formula text at the given cursor position. The
 * reference that the cursor is at is replaced, as is the letter or two of one
 * inside a function's parentheses.
 *
 * @returns The text and the cursor position after the reference, or null where
 * a reference can't go: the formula is finished, as `=A1*1.5` or `=SUM(A1:A5)` is.
 */
export function insertReferenceAtCursor(
  text: string,
  cursorPos: number,
  reference: string,
): { text: string; cursorPos: number } | null {
  if (!text.startsWith('=')) return null;
  const context = getFormulaCaretContext(text, cursorPos);
  if (context.inString) return null;
  // The rest of the reference that the cursor is in or before.
  const end = Math.max(cursorPos, 1) + (/^[$\w]*/.exec(text.slice(Math.max(cursorPos, 1)))?.[0].length ?? 0);
  const start = REFERENCE_BEFORE.exec(text.slice(0, end))?.index
    ?? (context.call ? /\$?[a-z]{1,3}$/i.exec(text.slice(0, end))?.index : undefined);
  const isReference = start !== undefined && start <= cursorPos && !/[\p{L}\d_.$]/u.test(text[start - 1] ?? '');
  if (!isReference && !canInsertReference(text, cursorPos)) return null;
  const from = isReference ? start : Math.max(cursorPos, 1);
  return { text: text.slice(0, from) + reference + text.slice(isReference ? end : from), cursorPos: from + reference.length };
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
