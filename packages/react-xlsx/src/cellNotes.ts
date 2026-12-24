// Cell notes: read into the grid's ICellNote model and written back.
// Row ids are the grid's `__rowIdx`, column ids are column letters.

import { cellNoteKey, indexToColumnLetter, type ICellNote } from '@alaarab/ogrid-core';
import type { SheetGridData } from './sheetMapper';
import type { Cell, CellNote, Worksheet } from './workbook';

export const noteText = (note: CellNote | undefined): string => note?.texts.map((run) => run.text).join('') ?? '';

/**
 * Notes on the sheet's loaded data cells. Notes on the promoted header row or
 * outside the loaded area are left alone (they pass through export untouched).
 */
export function readSheetNotes(sheet: Worksheet, { rows, columns, formatting }: SheetGridData): ICellNote[] {
  const first = formatting.headerPromoted ? 2 : 1;
  return [...sheet.content.notes.cells]
    .map(([cell, note]) => ({ row: cell.row - first, col: cell.col - 1, text: noteText(note) }))
    .filter(({ row, col, text }) => text && row >= 0 && row < rows.length && col < columns.length)
    .sort((a, b) => a.row - b.row || a.col - b.col)
    .map(({ row, col, text }) => ({ rowId: row, columnId: indexToColumnLetter(col), text }));
}

/**
 * Write note edits: cells whose note was removed lose it, new or changed notes
 * are set. Unchanged notes keep their formatting. `cellOf` finds the
 * worksheet's cell for a grid cell (undefined when it no longer exists).
 */
export function writeSheetNotes(
  initial: readonly ICellNote[],
  current: readonly ICellNote[],
  cellOf: (rowId: ICellNote['rowId'], columnId: string) => Cell | undefined,
): void {
  const byCell = (notes: readonly ICellNote[]) => new Map(notes.map((note) => [cellNoteKey(note.rowId, note.columnId), note]));
  const [before, after] = [byCell(initial), byCell(current)];
  for (const [key, { rowId, columnId }] of before) {
    const cell = after.has(key) ? undefined : cellOf(rowId, columnId);
    if (cell) cell.note = undefined;
  }
  for (const [key, { rowId, columnId, text }] of after) {
    const cell = before.get(key)?.text === text ? undefined : cellOf(rowId, columnId);
    if (cell) cell.note = text;
  }
}
