/**
 * Pure cell-range move helpers ("drag the selection border to move", with
 * Ctrl to copy). A move writes like a paste, with each target column's
 * `valueParser` and formula-reference shifting, then clears the source cells
 * that were not overwritten. Values move as they are stored, not as they are
 * displayed, so rounding and currency formats don't change them.
 */
import type { IColumnDef, ICellValueChangedEvent } from '../types/columnTypes';
import type { ISelectionRange } from '../types/dataGridTypes';
import type { IReferenceOptions } from '../formula/referenceRewriter';
import { normalizeSelectionRange } from '../types';
import { applyCutClear, applyPastedValues, copyCells } from './clipboardHelpers';
import type { IPasteFormulaSource } from './clipboardHelpers';
import { getCellValue, isColumnEditable } from './cellValue';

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
  /** Defined names, in capitals (see `IReferenceOptions`). */
  names?: IReferenceOptions['names'];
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
  /** Where the block came from in sheet space, so that copied formulas shift by the offset. */
  formulaSource?: IPasteFormulaSource;
  /** Formula support; omit for a plain value grid. */
  formulaOptions?: RangeMoveFormulaOptions<T>;
  /** Cells covered by a merged cell are skipped (only the anchor takes a value). */
  isCoveredCell?: (row: number, col: number) => boolean;
}

/** What a cell shows, for a column that cannot hold its value. */
function shownText<T>(item: T, column: IColumnDef<T>): string {
  const raw = getCellValue(item, column);
  return raw == null ? '' : column.clipboardFormatter?.(raw, item) ?? column.valueFormatter?.(raw, item) ?? String(raw);
}

/**
 * The value events a range move/copy produces: paste events at the target,
 * plus clear events for source cells that were not overwritten (move only).
 * Returns an empty array when the range is empty, an unchanged move is a
 * no-op, or a destination write or required source clear is rejected.
 * Rejected moves leave source values and formulas intact.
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
      return formula ?? shownText(item, column);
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
      // Like a cut, a move leaves formulas as they are; a copy shifts them.
      source: copy ? formulaSource : undefined,
      formulaRow: formulaOptions.formulaRow,
      names: formulaOptions.names,
    },
    isCoveredCell,
    copyCells(items, visibleCols.map((column) => ({ ...column, clipboardFormatter: undefined })), norm, undefined, isCoveredCell),
  );

  const cellCount = parsed.reduce((count, row) => count + row.length, 0);
  if (pasteEvents.length + formulaWrites.length !== cellCount) return [];
  const clearEvents: ICellValueChangedEvent<T>[] = [];
  if (!copy) {
    const destEndRow = targetRow + norm.endRow - norm.startRow;
    const destEndCol = targetCol + norm.endCol - norm.startCol;
    for (let row = norm.startRow; row <= norm.endRow; row++) {
      for (let col = norm.startCol; col <= norm.endCol; col++) {
        if (row >= targetRow && row <= destEndRow && col >= targetCol && col <= destEndCol) continue;
        if (isCoveredCell?.(row, col)) continue;
        const [clear] = applyCutClear({ startRow: row, endRow: row, startCol: col, endCol: col }, items, visibleCols);
        if (!clear) return [];
        clearEvents.push(clear);
      }
    }
  }
  for (const write of formulaWrites) {
    formulaOptions?.setFormula?.(write.col, write.row, write.formula);
  }
  return copy ? pasteEvents : [...pasteEvents, ...clearEvents];
}
