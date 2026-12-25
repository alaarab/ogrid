/**
 * useGridFocus — headless arrow-key cell navigation for OGrid.
 *
 * Manages the active cell coordinate and translates Arrow / Tab / Enter /
 * Home / End / PageUp / PageDown into cell movement scoped to the
 * currently rendered rows × columns. Pairs with `useRangeSelection` so
 * Shift+Arrow / Shift+Home / Shift+End / Shift+PageUp / Shift+PageDown extend
 * the range around the active cell. Enter and Tab cycle inside a multi-cell
 * range. Otherwise, Tab at the first or last column can leave the grid.
 *
 * Arrow keys move through core's `computeArrowNavigation`, the same function
 * `<OGrid>` uses. Ctrl+Arrow (Cmd on macOS) jumps like Excel: pass
 * `isCellEmpty` and it moves to the edge of the current data region along
 * that axis; without it, to the grid edge.
 * Ctrl+Shift+Arrow extends the range to the same target.
 *
 * Consumer attaches `getKeyDownHandler()` to their grid container's
 * `onKeyDown` and renders the active cell highlight from `activeCell`. For
 * focus there are two options:
 *
 * - Container focus: make the container focusable (`tabIndex={0}`); the active
 *   cell is visual only.
 * - Roving tabindex (WAI-ARIA grid pattern, what `<OGrid>` does): spread
 *   `getCellProps(row, col)` on each cell. The active cell (or the first cell
 *   before any is active) gets `tabIndex` 0 and every other cell -1, focusing
 *   a cell makes it active, and DOM focus follows the active cell while a
 *   cell has focus. Key events from the focused cell bubble to the
 *   container's `onKeyDown`. Rows that are virtualized out of the DOM can't
 *   hold focus: keep the container focusable (`tabIndex={-1}`) and focus it
 *   when the active row unmounts, or don't unmount the active row.
 *
 * Example:
 *
 *   const focus = useGridFocus({
 *     rowCount: grid.rows.length,
 *     colCount: grid.columns.length,
 *     pageSize: 10,
 *     rangeSelection: range,  // optional — enables Shift+Arrow range extend
 *     isCellEmpty: (row, col) => grid.getCellValue(grid.rows[row], grid.columns[col].columnId) == null,
 *   });
 *
 *   <div tabIndex={0} onKeyDown={focus.getKeyDownHandler()}>
 *     <table>
 *       {grid.rows.map((row, rowIdx) =>
 *         grid.columns.map((col, colIdx) => (
 *           <td
 *             data-active={focus.activeCell?.row === rowIdx && focus.activeCell?.col === colIdx}
 *             onMouseDown={() => focus.setActiveCell({ row: rowIdx, col: colIdx })}
 *           />
 *         ))
 *       )}
 *     </table>
 *   </div>
 *
 * Roving tabindex instead (no tabIndex on the container):
 *
 *   <table role="grid" onKeyDown={focus.getKeyDownHandler()}>
 *     ...
 *       <td role="gridcell" {...focus.getCellProps(rowIdx, colIdx)} />
 *   </table>
 */

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type * as React from 'react';
import {
  computeArrowNavigation,
  computeRangeCycleStep,
  getOppositeCorner,
  isInSelectionRange,
  normalizeSelectionRange,
} from '@alaarab/ogrid-core';
import type { RangeCycleDirection } from '@alaarab/ogrid-core';
import { getKeyTargetKind } from './gridKeyTarget';
import type { CellCoord, UseRangeSelectionResult } from './useRangeSelection';
import { activeElementOf } from '../utils/domScope';

export interface UseGridFocusParams {
  /** Total visible row count (current page). */
  rowCount: number;
  /** Total visible column count. */
  colCount: number;
  /**
   * Number of rows that PageUp/PageDown should move. Defaults to 10.
   */
  pageSize?: number;
  /**
   * Optional range-selection hook. When provided, Shift+Arrow extends the
   * selection range; plain Arrow keys collapse the range to a single cell.
   */
  rangeSelection?: UseRangeSelectionResult;
  /** Suspend grid navigation while a cell editor is open. */
  isEditing?: boolean;
  /**
   * Commit and close the editor before Tab navigates. Applies while
   * `isEditing` is true to events from an element marked
   * `data-ogrid-cell-editor` or its descendants.
   */
  onEditorTab?: () => void;
  /**
   * Tells Ctrl+Arrow (Cmd+Arrow on macOS) which cells are empty so it can
   * jump by data region the way Excel and `<OGrid>` do: from a non-empty cell
   * with a non-empty neighbor, to the last non-empty cell before a gap or the
   * edge; otherwise past the empty cells to the next non-empty one, or the
   * edge. `<OGrid>` treats `null`, `undefined`, and `''` as empty. When
   * omitted, Ctrl+Arrow jumps straight to the grid edge.
   */
  isCellEmpty?: (row: number, col: number) => boolean;
}

/** Props `getCellProps` returns for one cell (roving tabindex). */
export interface GridFocusCellProps {
  /** 0 for the grid's one tab stop (the active cell, else the first cell), -1 otherwise. */
  tabIndex: 0 | -1;
  /** Set on the tab-stop cell only, so the hook can move focus to it. Stable identity. */
  ref: ((el: HTMLElement | null) => void) | undefined;
  /** Makes a cell active when it receives focus (Tab, click, assistive technology). */
  onFocus: (e: React.FocusEvent) => void;
  /** Tracks that focus left the cell. */
  onBlur: (e: React.FocusEvent) => void;
}

export interface UseGridFocusResult {
  /** Active cell coordinate, or null. */
  activeCell: CellCoord | null;
  /** Set the active cell directly. */
  setActiveCell: (cell: CellCoord | null) => void;
  /** Move active cell up by `n` rows (default 1). Clamps at edge. */
  moveUp: (n?: number) => void;
  /** Move active cell down by `n` rows (default 1). Clamps at edge. */
  moveDown: (n?: number) => void;
  /** Move active cell left by `n` cols (default 1). Clamps at edge. */
  moveLeft: (n?: number) => void;
  /** Move active cell right by `n` cols (default 1). Clamps at edge. */
  moveRight: (n?: number) => void;
  /** Move to first column of current row. */
  moveToRowStart: () => void;
  /** Move to last column of current row. */
  moveToRowEnd: () => void;
  /** Move to (0, 0). */
  moveToStart: () => void;
  /** Move to (lastRow, lastCol). */
  moveToEnd: () => void;
  /**
   * Optional roving tabindex. Spread on each cell element:
   * `<td {...getCellProps(row, col)} />`. Exactly one cell is a tab stop;
   * while a cell has focus, focus follows the active cell (keyboard moves,
   * `setActiveCell`, `moveTo*`). Additive: not calling it keeps the
   * container-focus model.
   */
  getCellProps: (row: number, col: number) => GridFocusCellProps;
  /** Returns the navigation keydown handler to attach to the grid container. */
  getKeyDownHandler: () => (e: GridFocusKeyEvent) => void;
}

interface GridFocusKeyEvent {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  target?: EventTarget | null;
  currentTarget?: EventTarget | null;
  defaultPrevented?: boolean;
  preventDefault?: () => void;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

type ArrowKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

const NEVER_EMPTY = (): boolean => false;

/**
 * Headless arrow-key cell navigation.
 *
 * State + a keydown handler factory. Touches the DOM only when a consumer
 * opts into roving tabindex through `getCellProps` (it then focuses the
 * tab-stop cell as the active cell moves).
 */
export function useGridFocus(params: UseGridFocusParams): UseGridFocusResult {
  const { rowCount, colCount, pageSize = 10, rangeSelection, isCellEmpty, isEditing, onEditorTab } = params;

  const [activeCell, setActiveCellState] = useState<CellCoord | null>(null);
  // Mirror of activeCell, updated synchronously, so movement can compute the
  // next cell and call rangeSelection outside a state updater (updaters must be
  // pure: React may run them twice, and calling another hook's setter from one
  // warns about updating during render).
  const activeCellRef = useRef<CellCoord | null>(null);

  const commit = useCallback((next: CellCoord | null) => {
    activeCellRef.current = next;
    setActiveCellState(next);
  }, []);

  const setActiveCell = useCallback((cell: CellCoord | null) => {
    commit(cell);
  }, [commit]);

  // Keep the normalized bounds current for consecutive moves before React
  // renders. Mouse selections and other external changes arrive via the hook.
  const rangeRef = useRef(rangeSelection?.range ?? null);
  useLayoutEffect(() => {
    rangeRef.current = rangeSelection?.range ?? null;
  }, [rangeSelection]);

  const moveTo = useCallback((next: CellCoord) => {
    commit(next);
    if (rangeSelection) {
      rangeRef.current = { startRow: next.row, startCol: next.col, endRow: next.row, endCol: next.col };
      rangeSelection.startRange(next.row, next.col);
    }
  }, [rangeSelection, commit]);

  const extendTo = useCallback((anchor: CellCoord, end: CellCoord) => {
    if (!rangeSelection) return;
    rangeRef.current = normalizeSelectionRange({
      startRow: anchor.row, startCol: anchor.col, endRow: end.row, endCol: end.col,
    });
    // The active cell can differ from the old anchor after a Tab or Enter
    // cycle. Start from the active cell, preserving the direction of extension.
    rangeSelection.startRange(anchor.row, anchor.col);
    rangeSelection.extendRange(end.row, end.col);
  }, [rangeSelection]);

  const moveBy = useCallback((drow: number, dcol: number, extendRange = false) => {
    if (rowCount <= 0 || colCount <= 0) return;
    const active = activeCellRef.current;
    if (!active) {
      moveTo({ row: 0, col: 0 });
      return;
    }
    const from = extendRange ? getOppositeCorner(rangeRef.current, active.row, active.col) : active;
    const next = {
      row: clamp(from.row + drow, 0, rowCount - 1),
      col: clamp(from.col + dcol, 0, colCount - 1),
    };
    if (extendRange) extendTo(active, next);
    else moveTo(next);
  }, [rowCount, colCount, moveTo, extendTo]);

  const arrow = useCallback(
    (direction: ArrowKey, jump: boolean, extendRange: boolean) => {
      if (rowCount <= 0 || colCount <= 0) return;
      const active = activeCellRef.current;
      if (!active) {
        moveTo({ row: 0, col: 0 });
        return;
      }
      const from = extendRange ? getOppositeCorner(rangeRef.current, active.row, active.col) : active;
      const maxRow = rowCount - 1;
      const maxCol = colCount - 1;
      // Clamp a stale coordinate before a jump so isCellEmpty only sees cells
      // within the grid. Plain steps are clamped after the move.
      const row = jump ? clamp(from.row, 0, maxRow) : from.row;
      const col = jump ? clamp(from.col, 0, maxCol) : from.col;
      const { newRowIndex, newDataColIndex } = computeArrowNavigation({
        direction,
        rowIndex: row,
        columnIndex: col,
        dataColIndex: col,
        colOffset: 0,
        maxRowIndex: maxRow,
        maxColIndex: maxCol,
        visibleColCount: colCount,
        isCtrl: jump,
        isShift: false,
        selectionRange: null,
        isEmptyAt: isCellEmpty ?? NEVER_EMPTY,
      });
      const next = { row: clamp(newRowIndex, 0, maxRow), col: clamp(newDataColIndex, 0, maxCol) };
      if (extendRange) extendTo(active, next);
      else moveTo(next);
    },
    [rowCount, colCount, isCellEmpty, moveTo, extendTo],
  );

  const moveUp = useCallback((n = 1) => moveBy(-n, 0), [moveBy]);
  const moveDown = useCallback((n = 1) => moveBy(n, 0), [moveBy]);
  const moveLeft = useCallback((n = 1) => moveBy(0, -n), [moveBy]);
  const moveRight = useCallback((n = 1) => moveBy(0, n), [moveBy]);

  const moveToRowStart = useCallback(() => {
    const prev = activeCellRef.current;
    if (prev) moveTo({ row: prev.row, col: 0 });
    else commit({ row: 0, col: 0 });
  }, [moveTo, commit]);

  const moveToRowEnd = useCallback(() => {
    const prev = activeCellRef.current;
    const col = Math.max(0, colCount - 1);
    if (prev) moveTo({ row: prev.row, col });
    else commit({ row: 0, col });
  }, [colCount, moveTo, commit]);

  const moveToStart = useCallback(() => moveTo({ row: 0, col: 0 }), [moveTo]);
  const moveToEnd = useCallback(() => {
    moveTo({ row: Math.max(0, rowCount - 1), col: Math.max(0, colCount - 1) });
  }, [rowCount, colCount, moveTo]);

  const focusAfterTab = useRef(false);
  const getKeyDownHandler = useCallback(() => {
    return (e: GridFocusKeyEvent) => {
      if (e.defaultPrevented) return;
      const targetKind = getKeyTargetKind(e);
      if (targetKind === 'outside' || (targetKind === 'control' && e.key === 'Enter')) return;

      const active = activeCellRef.current;
      const editorTab = targetKind === 'editor' && e.key === 'Tab' && isEditing && active && onEditorTab;
      if (!editorTab && (targetKind === 'editor' || isEditing)) return;

      const shift = e.shiftKey === true;
      const mod = e.ctrlKey === true || e.metaKey === true;
      const extendRange = shift && rangeSelection != null;

      switch (e.key) {
        case 'ArrowUp':
        case 'ArrowDown':
        case 'ArrowLeft':
        case 'ArrowRight':
          e.preventDefault?.();
          arrow(e.key, mod, extendRange);
          break;
        case 'Tab':
        case 'Enter': {
          const tab = e.key === 'Tab';
          const range = rangeSelection ? rangeRef.current : null;
          const cycle = active && range && (range.startRow !== range.endRow || range.startCol !== range.endCol) &&
            isInSelectionRange(range, active.row, active.col);
          const inside = active && (shift ? active.col > 0 : active.col < colCount - 1);
          if (editorTab) {
            if (cycle || inside) {
              e.preventDefault?.();
              focusAfterTab.current = true;
            }
            editorTab();
          }
          if (cycle) {
            // An editor commit can collapse the selection before we advance.
            if (editorTab) rangeSelection?.setRange(range);
            else e.preventDefault?.();
            const direction: RangeCycleDirection = tab ? (shift ? 'left' : 'right') : (shift ? 'up' : 'down');
            const next = computeRangeCycleStep(range, active.row, active.col, direction);
            commit({ row: next.rowIndex, col: next.dataColIndex });
          } else if (!tab || inside) {
            if (!editorTab) e.preventDefault?.();
            if (tab) moveBy(0, shift ? -1 : 1);
            else moveBy(shift ? -1 : 1, 0);
          }
          break;
        }
        case 'Home':
        case 'End': {
          e.preventDefault?.();
          const toEnd = e.key === 'End';
          if (extendRange) {
            if (rowCount <= 0 || colCount <= 0) break;
            if (!active) {
              moveTo({ row: 0, col: 0 });
              break;
            }
            const extent = getOppositeCorner(rangeRef.current, active.row, active.col);
            extendTo(active, {
              row: mod ? (toEnd ? rowCount - 1 : 0) : clamp(extent.row, 0, rowCount - 1),
              col: toEnd ? colCount - 1 : 0,
            });
          } else if (mod) {
            if (toEnd) moveToEnd();
            else moveToStart();
          } else if (toEnd) moveToRowEnd();
          else moveToRowStart();
          break;
        }
        case 'PageUp':
        case 'PageDown':
          e.preventDefault?.();
          moveBy(e.key === 'PageUp' ? -pageSize : pageSize, 0, extendRange);
          break;
        default:
          break;
      }
    };
  }, [isEditing, onEditorTab, rangeSelection, arrow, commit, moveBy, extendTo, moveTo, moveToRowStart, moveToRowEnd, moveToStart, moveToEnd, pageSize, rowCount, colCount]);

  // --- Roving tabindex (opt-in through getCellProps) ---
  const tabStopElRef = useRef<HTMLElement | null>(null);
  const cellHasFocusRef = useRef(false);
  const tabStopRef = useCallback((el: HTMLElement | null) => {
    tabStopElRef.current = el;
  }, []);
  const onCellBlur = useCallback(() => {
    cellHasFocusRef.current = false;
  }, []);

  // Focus follows the active cell, but only while a cell already has focus:
  // moving the active cell from outside the grid must not steal focus.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the active cell moves; the tab-stop element is read from a ref the ref callback set during that commit
  useLayoutEffect(() => {
    const el = tabStopElRef.current;
    // An editor took focus from the old cell before Tab committed it.
    const restore = focusAfterTab.current;
    focusAfterTab.current = false;
    if (!el || (!restore && !cellHasFocusRef.current) || !el.isConnected) return;
    if (activeElementOf(el) !== el) el.focus({ preventScroll: true });
  }, [activeCell]);

  const getCellProps = useCallback(
    (row: number, col: number): GridFocusCellProps => {
      // An active cell left outside the grid (it shrank) falls back to the first cell.
      const active = activeCell && activeCell.row < rowCount && activeCell.col < colCount ? activeCell : null;
      const isStop = active
        ? active.row === row && active.col === col
        : row === 0 && col === 0;
      return {
        tabIndex: isStop ? 0 : -1,
        ref: isStop ? tabStopRef : undefined,
        onFocus: (e: React.FocusEvent) => {
          // Only the cell itself, not a control inside it.
          if (e.target !== e.currentTarget) return;
          cellHasFocusRef.current = true;
          const prev = activeCellRef.current;
          if (!prev || prev.row !== row || prev.col !== col) commit({ row, col });
        },
        onBlur: onCellBlur,
      };
    },
    [activeCell, rowCount, colCount, tabStopRef, onCellBlur, commit],
  );

  return {
    activeCell,
    setActiveCell,
    moveUp,
    moveDown,
    moveLeft,
    moveRight,
    moveToRowStart,
    moveToRowEnd,
    moveToStart,
    moveToEnd,
    getCellProps,
    getKeyDownHandler,
  };
}
