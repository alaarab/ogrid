import { useState } from 'react';
import type { RowId } from '../types';

export interface EditingCell {
  rowId: RowId;
  columnId: string;
}

export interface UseCellEditingResult {
  editingCell: EditingCell | null;
  setEditingCell: (cell: EditingCell | null) => void;
  pendingEditorValue: unknown;
  setPendingEditorValue: (value: unknown) => void;
}

/**
 * Manages cell editing state: which cell is being edited and its pending value.
 * @param sheetKey The sheet on screen: with another one, the editor closes.
 * @returns Current editing cell, setter, pending editor value, and setter.
 */
export function useCellEditing(sheetKey?: string): UseCellEditingResult {
  const [editingCell, setEditingCell] = useState<EditingCell | null>(null);
  const [pendingEditorValue, setPendingEditorValue] = useState<unknown>(undefined);
  const [sheet, setSheet] = useState(sheetKey);
  // While rendering, so that no editor opens in the cell with the same ids on the other sheet.
  if (sheet !== sheetKey) {
    setSheet(sheetKey);
    setEditingCell(null);
    setPendingEditorValue(undefined);
  }

  return {
    editingCell,
    setEditingCell,
    pendingEditorValue,
    setPendingEditorValue,
  };
}

