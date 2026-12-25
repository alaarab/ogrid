import { useCallback, useMemo, useState } from 'react';
import { useLatestRef } from './useLatestRef';
import type { ICellNote, IOGridProps, IOGridDataGridProps } from '../types';

type CellNoteProps = Pick<IOGridDataGridProps<unknown>, 'cellNotes' | 'onCellNotesChange' | 'cellNotesEditable' | 'cellNoteAuthor'>;

/**
 * Cell notes for OGrid: controlled (`cellNotes`) or kept by the grid
 * (`defaultCellNotes`, or nothing) when editing is on. Returns the note props
 * DataGridTable receives.
 */
export function useOGridCellNotes<T>(
  props: Pick<IOGridProps<T>, 'activeSheet' | 'cellNotes' | 'defaultCellNotes' | 'onCellNotesChange' | 'cellNotesEditable' | 'cellNoteAuthor'>,
): CellNoteProps {
  const { cellNotes, defaultCellNotes, onCellNotesChange, cellNoteAuthor } = props;
  const editable = props.cellNotesEditable ?? onCellNotesChange != null;
  const controlled = cellNotes !== undefined;
  const sheet = props.activeSheet;
  const [notesBySheet, setNotesBySheet] = useState(() => new Map<string | undefined, ICellNote[] | undefined>([[sheet, defaultCellNotes]]));
  if (!controlled && !notesBySheet.has(sheet)) setNotesBySheet(new Map(notesBySheet).set(sheet, defaultCellNotes));
  const onChangeRef = useLatestRef(onCellNotesChange);
  const handleChange = useCallback(
    (next: ICellNote[]) => {
      if (!controlled) setNotesBySheet(previous => new Map(previous).set(sheet, next));
      onChangeRef.current?.(next);
    },
    [controlled, onChangeRef, sheet]
  );
  const notes = controlled ? cellNotes : notesBySheet.has(sheet) ? notesBySheet.get(sheet) : defaultCellNotes;
  return useMemo(() => ({
    cellNotes: notes,
    onCellNotesChange: editable ? handleChange : undefined,
    cellNotesEditable: editable,
    cellNoteAuthor,
  }), [notes, editable, handleChange, cellNoteAuthor]);
}
