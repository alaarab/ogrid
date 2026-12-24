/**
 * Pure cell-range move helpers ("drag the selection border to move", with
 * Ctrl to copy). A move writes like a paste, with each target column's
 * `valueParser` and formula-reference shifting, then clears the source cells
 * that were not overwritten. Values move as they are stored, not as they are
 * displayed, so rounding and currency formats don't change them.
 */
import type { IColumnDef, ICellValueChangedEvent } from '../types/columnTypes';
import type { ISelectionRange } from '../types/dataGridTypes';
import { normalizeSelectionRange } from '../types';
import { applyCutClear, applyPastedValues } from './clipboardHelpers';
import type { IPasteFormulaSource } from './clipboardHelpers';
import { getCellValue, isColumnEditable } from './cellValue';
import { dateToEditText } from './dateFormatter';

/** Formula-aware options shared by the TSV read and the paste write. */
export interface RangeMoveFormulaOptions<T> {
  colOffset: number;
  flatColumns: IColumnDef<T>[];
  /** Formula text of a cell (flat column, display row). */
  getFormula?: (col: number, row: number) => string | undefined;
  /** Whether a cell holds a formula (flat column, display row). */
  hasFormula?: (col: number, row: number) => boolean;
  /** Write a formula (flat column, display row) through the grid's edit path. */
  setFormula?: (col: number, row: number, formula: string | null) => void;
  /** Sheet row of a display row, so pasted formulas shift in sheet space. */
  formulaRow?: (rowIndex: number) => number;
}

/** Parameters for {@link moveCellRange}. */
export interface MoveCellRangeParams<T> {
  /** Displayed rows the range indexes into. */
  items: T[];
  /** Visible columns the range indexes into. */
  visibleCols: IColumnDef<T>[];
  /** The range being moved (any corner order). */
  source: ISelectionRange;
  /** Display row of the drop target's top-left cell. */
  targetRow: number;
  /** Display column of the drop target's top-left cell. */
  targetCol: number;
  /** Ctrl-drag: copy instead of move; the source is left intact. */
  copy?: boolean;
  /** Where the block came from in sheet space, so formulas shift by the offset. */
  formulaSource?: IPasteFormulaSource;
  /** Formula support; omit for a plain value grid. */
  formulaOptions?: RangeMoveFormulaOptions<T>;
  /** Cells covered by a merged cell are skipped (only the anchor takes a value). */
  isCoveredCell?: (row: number, col: number) => boolean;
}

/** A cell's value for its new column: as stored, or as editable text when the column parses its input. */
function movedValue<T>(item: T, from: IColumnDef<T>, to: IColumnDef<T> | undefined): unknown {
  const raw = getCellValue(item, from);
  if (raw == null) return '';
  if (raw instanceof Date) return to?.valueParser ? dateToEditText(raw) : raw;
  if (typeof raw !== 'object') return to?.valueParser && typeof raw !== 'boolean' ? String(raw) : raw;
  if (from === to && !to.valueParser) return raw;
  // An object has no text of its own: use what the column shows or copies for it.
  return from.clipboardFormatter?.(raw, item) ?? from.valueFormatter?.(raw, item) ?? String(raw);
}

/**
 * The value events a range move/copy produces: paste events at the target,
 * plus clear events for source cells that were not overwritten (move only).
 * Returns an empty array when the range is empty, an unchanged move is a
 * no-op, or any destination cell rejects the write (bounds, editability,
 * merges or parsing). Rejected moves leave source values and formulas intact.
 */
export function moveCellRange<T>(params: MoveCellRangeParams<T>): ICellValueChangedEvent<T>[] {
  const {
    items, visibleCols, source, targetRow, targetCol, copy = false,
    formulaSource, formulaOptions, isCoveredCell,
  } = params;
  const norm = normalizeSelectionRange(source);
  if (norm.endRow < norm.startRow || norm.endCol < norm.startCol) return [];
  // A move onto its own origin changes nothing.
  if (!copy && targetRow === norm.startRow && targetCol === norm.startCol) return [];

  // Moving must clear every source cell. Reject protected sources before
  // planning any destination writes, including read-only spill children.
  if (!copy) {
    for (let row = norm.startRow; row <= norm.endRow; row++) {
      const item = items[row];
      if (item === undefined) return [];
      for (let col = norm.startCol; col <= norm.endCol; col++) {
        const column = visibleCols[col];
        if (!column || !isColumnEditable(column, item)) return [];
      }
    }
  }

  const flatColumns = formulaOptions?.flatColumns;
  const parsed: unknown[][] = [];
  for (let row = norm.startRow; row <= Math.min(norm.endRow, items.length - 1); row++) {
    const item = items[row];
    if (item === undefined) break;
    parsed.push(visibleCols.slice(norm.startCol, norm.endCol + 1).map((column, offset) => {
      if (isCoveredCell?.(row, norm.startCol + offset)) return '';
      const flatCol = flatColumns?.findIndex((col) => col.columnId === column.columnId) ?? -1;
      const formula = flatCol >= 0 && formulaOptions?.hasFormula?.(flatCol, row) ? formulaOptions.getFormula?.(flatCol, row) : undefined;
      return formula ?? movedValue(item, column, visibleCols[targetCol + offset]);
    }));
  }
  if (parsed.length === 0) return [];

  // Plan every destination write before touching formulas or source values.
  // Formula writes produce no value event, so collect them separately when
  // deciding whether the complete block fits and accepts its values.
  const formulaWrites: { col: number; row: number; formula: string | null }[] = [];
  const pasteEvents = applyPastedValues(
    parsed,
    targetRow,
    targetCol,
    items,
    visibleCols,
    formulaOptions && {
      colOffset: formulaOptions.colOffset,
      flatColumns: formulaOptions.flatColumns,
      setFormula: formulaOptions.setFormula && ((col, row, formula) => {
        if ((formulaOptions.formulaRow?.(row) ?? row) >= 0) {
          formulaWrites.push({ col, row, formula });
        }
      }),
      source: formulaSource,
      formulaRow: formulaOptions.formulaRow,
    },
    isCoveredCell,
  );

  const cellCount = parsed.reduce((count, row) => count + row.length, 0);
  if (pasteEvents.length + formulaWrites.length !== cellCount) return [];
  // The built-in date parser reads typed text, and would cut the time off a stored Date.
  for (const event of pasteEvents) {
    const offset = visibleCols.findIndex((col) => col.columnId === event.columnId) - targetCol;
    const from = visibleCols[norm.startCol + offset];
    const to = visibleCols[targetCol + offset];
    const item = items[norm.startRow + event.rowIndex - targetRow];
    if (!from || !to || item === undefined || to.valueParser || from.type !== to.type) continue;
    const raw = getCellValue(item, from);
    if (raw instanceof Date) event.newValue = raw;
  }
  for (const write of formulaWrites) {
    formulaOptions?.setFormula?.(write.col, write.row, write.formula);
  }
  if (copy) return pasteEvents;

  const width = parsed.reduce((w, row) => Math.max(w, row.length), 0);
  const destEndRow = targetRow + parsed.length - 1;
  const destEndCol = targetCol + width - 1;
  const clearEvents = applyCutClear(norm, items, visibleCols).filter(
    (e) =>
      !(e.rowIndex >= targetRow && e.rowIndex <= destEndRow && inRange(e.columnId)),
  );
  function inRange(columnId: string): boolean {
    const c = visibleCols.findIndex((col) => col.columnId === columnId);
    return c >= targetCol && c <= destEndCol;
  }
  return [...pasteEvents, ...clearEvents];
}
