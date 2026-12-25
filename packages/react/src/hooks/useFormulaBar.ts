/**
 * useFormulaBar  -  React hook for formula bar state.
 *
 * Manages the formula bar text, editing mode, and reference extraction.
 */

import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { extractFormulaReferences, processFormulaBarCommit, deriveFormulaBarText, insertReferenceAtCursor, type FormulaReference } from '@alaarab/ogrid-core/formula';

export interface UseFormulaBarParams {
  /** Active cell column index (0-based). */
  activeCol: number | null;
  /** Active cell row index (0-based). */
  activeRow: number | null;
  /** Active cell reference string (e.g. "A1"). */
  activeCellRef: string | null;
  /** Get formula string for a cell. */
  getFormula?: (col: number, row: number) => string | undefined;
  /** Get raw display value for a cell. */
  getRawValue?: (col: number, row: number) => unknown;
  /** Set formula for a cell. */
  setFormula?: (col: number, row: number, formula: string | null) => void;
  /** The name of the sheet, for its own references to be shown with it. */
  sheet?: string;
  /** Commit a non-formula value change. */
  onCellValueChanged?: (col: number, row: number, value: unknown) => void;
  /**
   * Called as editing starts. Gives back a function that says where that cell
   * is now, or null when it is gone, so what is typed stays with its record
   * when rows move. Without it the cell stays at its coordinates.
   */
  trackCell?: (col: number, row: number) => () => { col: number; row: number } | null;
  /** The sheet on screen: another one ends editing. */
  activeSheet?: string;
}

export interface UseFormulaBarResult {
  /** Cell reference string (e.g. "A1"). */
  cellRef: string | null;
  /** Text shown in the formula bar input. */
  formulaText: string;
  /** Whether the formula bar input is being edited. */
  isEditing: boolean;
  /** Update the formula bar input text. */
  onInputChange: (text: string) => void;
  /** Commit the current edit. */
  onCommit: () => void;
  /** Cancel the current edit. */
  onCancel: () => void;
  /** Start editing the formula bar. */
  startEditing: () => void;
  /** References extracted from the current formula text (for highlighting). */
  referencedCells: FormulaReference[];
  /** Whether the formula bar is actively being edited (for click-to-insert-ref guards). */
  isFormulaBarEditing: React.MutableRefObject<boolean>;
  /**
   * Insert a cell reference into the formula text at the current cursor position.
   * Called by cell click handlers when the formula bar is in formula-edit mode.
   * Returns true if the reference was inserted. Returns false if not in formula-edit
   * mode, or if the formula is finished: it is entered then.
   */
  insertReference: (reference: string) => boolean;
  /** Ref to the formula bar input element  -  set by the FormulaBar component for cursor tracking. */
  inputRef: React.RefObject<HTMLInputElement | null>;
}

export function useFormulaBar(params: UseFormulaBarParams): UseFormulaBarResult {
  const { activeCol, activeRow, activeCellRef, getFormula, getRawValue, setFormula, onCellValueChanged, sheet, trackCell, activeSheet } = params;

  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState('');
  const isFormulaBarEditing = useRef(false);
  const openedText = useRef('');
  const findEditedCell = useRef<(() => { col: number; row: number } | null) | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Derive display text from active cell
  const displayText = useMemo(
    () => deriveFormulaBarText(activeCol, activeRow, getFormula, getRawValue),
    [activeCol, activeRow, getFormula, getRawValue],
  );

  // Going to another cell enters what was typed for the last one: this still is its `onCommit`.
  const commitRef = useRef<() => void>(() => {});
  // biome-ignore lint/correctness/useExhaustiveDependencies: activeSheet is a deliberate trigger — the same coordinates on another sheet are another cell
  useEffect(() => {
    // The rows moved and the active cell went along: typing goes on.
    const cell = isFormulaBarEditing.current ? findEditedCell.current?.() : null;
    if (cell && cell.col === activeCol && cell.row === activeRow) return;
    commitRef.current();
    setIsEditing(false);
    isFormulaBarEditing.current = false;
  }, [activeCol, activeRow, activeSheet]);

  const startEditing = useCallback(() => {
    setEditText(displayText);
    openedText.current = displayText;
    findEditedCell.current = activeCol == null || activeRow == null ? null
      : trackCell?.(activeCol, activeRow) ?? (() => ({ col: activeCol, row: activeRow }));
    setIsEditing(true);
    isFormulaBarEditing.current = true;
  }, [displayText, activeCol, activeRow, trackCell]);

  const onInputChange = useCallback((text: string) => {
    setEditText(text);
  }, []);

  const onCommit = useCallback(() => {
    // Enter in the read-only bar (focused but not editing) must not commit:
    // `editText` is stale or empty there, and committing it would erase the cell.
    // Neither must the blur that follows Enter or Escape.
    if (!isEditing || !isFormulaBarEditing.current || !findEditedCell.current || !setFormula) return;
    const cell = findEditedCell.current();
    // Clicking in the bar and leaving it again changes nothing.
    if (cell && editText !== openedText.current) processFormulaBarCommit(editText, cell.col, cell.row, setFormula, onCellValueChanged);
    setIsEditing(false);
    isFormulaBarEditing.current = false;
  }, [isEditing, editText, setFormula, onCellValueChanged]);

  useEffect(() => { commitRef.current = onCommit; }, [onCommit]);

  const onCancel = useCallback(() => {
    setIsEditing(false);
    isFormulaBarEditing.current = false;
    setEditText('');
  }, []);

  // Insert a cell reference at the cursor position
  const insertReference = useCallback((reference: string): boolean => {
    if (!isFormulaBarEditing.current || !editText.startsWith('=')) return false;
    const cursorPos = inputRef.current?.selectionStart ?? editText.length;
    const result = insertReferenceAtCursor(editText, cursorPos, reference);
    if (!result) {
      onCommit();
      return false;
    }
    setEditText(result.text);
    // Restore cursor position after React re-render
    setTimeout(() => {
      if (inputRef.current) {
        inputRef.current.selectionStart = result.cursorPos;
        inputRef.current.selectionEnd = result.cursorPos;
        inputRef.current.focus();
      }
    }, 0);
    return true;
  }, [editText, onCommit]);

  // Extract references from current text (for highlighting)
  const currentText = isEditing ? editText : displayText;
  const referencedCells = useMemo(
    () => extractFormulaReferences(currentText, sheet),
    [currentText, sheet]
  );

  return {
    cellRef: activeCellRef,
    formulaText: isEditing ? editText : displayText,
    isEditing,
    onInputChange,
    onCommit,
    onCancel,
    startEditing,
    referencedCells,
    isFormulaBarEditing,
    insertReference,
    inputRef,
  };
}
