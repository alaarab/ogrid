import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type * as React from 'react';
import {
  applyRowOrder,
  computeRowOrderChange,
  normalizeSelectionRange,
} from '@alaarab/ogrid-core';
import type { IRowOrderChange } from '@alaarab/ogrid-core';
import type { ICellDropEvent, IColumnDef, ISelectionRange, RowId } from '../types';
import { useLatestRef } from './useLatestRef';
import { buildSheetRowIndex } from './ogridDerivations';
import { idOfId, useRowIds, type RowIdList } from './useRowIds';
import { elementAt, viewOf } from '../utils/domScope';

/** Payload the grid puts on the DataTransfer for an internal row drag. */
export const OGRID_ROW_DRAG_MIME = 'application/x-ogrid-row';

export interface UseGridDragDropParams<T> {
  /** Displayed rows, in order. Those of a windowed source are sparse. */
  items: T[];
  /** Which sheet the rows are of; each has its own dropped order. */
  sheetKey?: string;
  getRowId: (item: T) => RowId;
  /** Visible columns the drop target indexes into. */
  visibleCols: IColumnDef<T>[];
  /** Leading (checkbox / row-number) columns before the data columns. */
  colOffset: number;
  wrapperRef: React.RefObject<HTMLElement | null>;
  /** Positioned ancestor the overlays are measured against (`.tableWidthAnchor`). */
  containerRef: React.RefObject<HTMLElement | null>;
  /** Opt-in: drag the row handle (or selected rows) to reorder. */
  rowDragging?: boolean;
  /** Called with the new order. Omit to let the grid keep the order itself (uncontrolled). */
  onRowOrderChange?: (event: IRowOrderChange<T>) => void;
  /** Row dragging is disabled while a sort is active (like AG Grid's managed dragging). */
  sorted?: boolean;
  /** Opt-in: drag the selection border to move/copy the range. */
  rangeMove?: boolean;
  /** Current cell selection, for the range-move handle. */
  selectionRange: ISelectionRange | null;
  selectedRowIds: Set<RowId>;
  /** Active cell row, the fallback target for the keyboard reorder when no rows are selected. */
  activeCell?: { rowIndex: number; columnIndex: number } | null;
  /** Moves the active cell with its row when the keyboard reorders it. */
  setActiveCell?: (cell: { rowIndex: number; columnIndex: number } | null) => void;
  setSelectionRange?: (range: ISelectionRange | null) => void;
  /** Apply a range move through the grid's edit path. */
  moveRangeTo?: (targetRow: number, targetCol: number, copy: boolean) => void;
  /** Opt-in: accept external drops on cells. */
  cellDrop?: boolean;
  /** External drop handler. When set, the grid never writes the value itself. */
  onCellDrop?: (event: ICellDropEvent<T>) => void;
  /** Apply dropped text through the grid's edit path (default `cellDrop` behavior). */
  dropTextAt?: (rowIndex: number, colIndex: number, text: string) => void;
  /** Record a row reorder as one undo step. */
  recordAction?: (action: { undo: () => void; redo: () => void }) => void;
}

export interface RowDropLine {
  top: number;
  left: number;
  width: number;
}

export interface UseGridDragDropResult<T> {
  /** `items` in the current order (reflects an uncontrolled reorder). */
  orderedItems: T[];
  isDraggingRow: boolean;
  isExternalDragOver: boolean;
  /** Where to draw the row drop indicator, relative to the positioned container. */
  dropLine: RowDropLine | null;
  /** Top-left corner of the range-move handle, relative to the positioned container. */
  rangeMoveHandle: { top: number; left: number } | null;
  /** Start a row drag from the handle in row `rowIndex`. */
  handleRowDragStart: (e: React.DragEvent, rowIndex: number) => void;
  /** Start a range move from the selection handle. */
  handleRangeMoveDragStart: (e: React.DragEvent) => void;
  /** True for the keyboard reorder (Ctrl/Cmd+Shift+Up/Down); preventDefault already called. */
  handleKeyDown: (e: React.KeyboardEvent) => boolean;
  wrapperHandlers: {
    onDragOver: (e: React.DragEvent) => void;
    onDragLeave: (e: React.DragEvent) => void;
    onDrop: (e: React.DragEvent) => void;
    onDragEnd: () => void;
  };
}

/** Only the selected display indices, in their current order. */
function blockIndices<T>(items: T[], rowIds: Set<RowId>, getRowId: (item: T) => RowId): number[] {
  const out: number[] = [];
  items.forEach((item, i) => { if (rowIds.has(getRowId(item))) out.push(i); });
  return out;
}

/** The body cell (data row + data column) under a viewport point, or null. */
function dataCellAt(
  wrapper: HTMLElement | null,
  x: number,
  y: number,
  colOffset: number,
): { row: number; col: number; el: HTMLElement } | null {
  const el = elementAt(wrapper, x, y)?.closest<HTMLElement>('[data-row-index][data-col-index]');
  if (!el || (wrapper && !wrapper.contains(el))) return null;
  return coordsOf(el, colOffset);
}

/** Reads `data-row-index`/`data-col-index` off a content div. */
function coordsOf(el: HTMLElement, colOffset: number): { row: number; col: number; el: HTMLElement } | null {
  const row = Number.parseInt(el.getAttribute('data-row-index') ?? '', 10);
  const globalCol = Number.parseInt(el.getAttribute('data-col-index') ?? '', 10);
  if (Number.isNaN(row) || Number.isNaN(globalCol) || globalCol < colOffset) return null;
  return { row, col: globalCol - colOffset, el };
}

/** Resolve the drop cell from the event target first (the cell the event hit), then the point. */
function cellFromEvent(
  e: React.DragEvent,
  wrapper: HTMLElement | null,
  colOffset: number,
): { row: number; col: number; el: HTMLElement } | null {
  const el = (e.target as Element | null)?.closest?.('[data-row-index][data-col-index]') as HTMLElement | null;
  if (el && (!wrapper || wrapper.contains(el))) {
    const coords = coordsOf(el, colOffset);
    if (coords) return coords;
  }
  return dataCellAt(wrapper, e.clientX, e.clientY, colOffset);
}

/**
 * Reads whether the host itself moved rows since the last read: rows present
 * before and after are now in another order. Edits, inserts and removals don't
 * count. A dropped order is kept until then, so it works both for hosts that
 * apply `onRowOrderChange` and for hosts that only record it. The rows of
 * another sheet are not in another order: they are others.
 */
export function useHostReordered<T>(rows: readonly T[], getRowId: (item: T) => RowId, enabled = true, sheetKey?: string): () => boolean {
  const previousRef = useRef<{ sheetKey?: string; ids: RowIdList; places: Map<RowId, number> } | null>(null);
  const ids = useRowIds(rows, getRowId);
  return useCallback(() => {
    if (!enabled) return false;
    const before = previousRef.current?.sheetKey === sheetKey ? previousRef.current : null;
    if (before?.ids === ids) return false;
    const previous = before?.places;
    const next = buildSheetRowIndex(ids, idOfId);
    previousRef.current = { sheetKey, ids, places: next };
    if (!previous) return false;
    let last = -1;
    for (const id of next.keys()) {
      const position = previous.get(id);
      if (position === undefined) continue;
      if (position < last) return true;
      last = position;
    }
    return false;
  }, [ids, enabled, sheetKey]);
}

/** The order that rows were dropped in, of each sheet. */
export function useDroppedOrder(sheetKey = ''): [RowId[] | null, (next: RowId[] | null | ((previous: RowId[] | null) => RowId[] | null)) => void] {
  const [orders, setOrders] = useState<ReadonlyMap<string, RowId[] | null>>(new Map());
  const setOrder = useCallback((next: RowId[] | null | ((previous: RowId[] | null) => RowId[] | null)) => {
    setOrders((all) => {
      const previous = all.get(sheetKey) ?? null;
      const order = typeof next === 'function' ? next(previous) : next;
      return order === previous ? all : new Map(all).set(sheetKey, order);
    });
  }, [sheetKey]);
  return [orders.get(sheetKey) ?? null, setOrder];
}

const DROP_TARGET_ATTR = 'data-ogrid-drop-target';

/**
 * Shared drag-and-drop behavior for the mounted grid: row reordering (handle +
 * keyboard), range move via a selection handle, and external cell drops.
 * Pure display/positioning work is done on the DOM during the drag; React state
 * changes only when the drop line, handle or drag flags actually move.
 */
export function useGridDragDrop<T>(params: UseGridDragDropParams<T>): UseGridDragDropResult<T> {
  const {
    items, getRowId, visibleCols, colOffset, wrapperRef, containerRef,
    rowDragging, onRowOrderChange, sorted,
    rangeMove, selectionRange, selectedRowIds, activeCell, setActiveCell, setSelectionRange, moveRangeTo,
    cellDrop, onCellDrop, dropTextAt, recordAction, sheetKey,
  } = params;

  const getRowIdRef = useLatestRef(getRowId);
  const visibleColsRef = useLatestRef(visibleCols);
  const colOffsetRef = useLatestRef(colOffset);

  // ── Uncontrolled order override ─────────────────────────────────────────
  const [orderOverride, setOrderOverride] = useDroppedOrder(sheetKey);
  const orderedItems = useMemo(
    () => (orderOverride ? applyRowOrder(items, orderOverride, getRowId) : items),
    [items, orderOverride, getRowId],
  );
  const orderedItemsRef = useLatestRef(orderedItems);
  const itemsRef = useLatestRef(items);
  const onRowOrderChangeRef = useLatestRef(onRowOrderChange);
  const hostReordered = useHostReordered(items, getRowId, !!rowDragging, sheetKey);
  useEffect(() => {
    if (!rowDragging) return;
    const dropOrder = hostReordered();
    setOrderOverride((previous) => {
      if (!previous || dropOrder) return null;
      const ids = applyRowOrder(items, previous, getRowId).map(getRowId);
      return ids.length === previous.length && ids.every((id, i) => id === previous[i]) ? previous : ids;
    });
  }, [items, getRowId, hostReordered, rowDragging, setOrderOverride]);

  // ── Drag state ──────────────────────────────────────────────────────────
  const [isDraggingRow, setIsDraggingRow] = useState(false);
  const [isExternalDragOver, setIsExternalDragOver] = useState(false);
  const [dropLine, setDropLine] = useState<RowDropLine | null>(null);
  const [rangeMoveHandle, setRangeMoveHandle] = useState<{ top: number; left: number } | null>(null);

  const dragKindRef = useRef<'row' | 'range' | 'external' | null>(null);
  const draggedRowsRef = useRef<RowId[]>([]);
  const dropGapRef = useRef<number | null>(null);
  const hoverCellRef = useRef<HTMLElement | null>(null);

  const clearDragState = useCallback(() => {
    dragKindRef.current = null;
    draggedRowsRef.current = [];
    dropGapRef.current = null;
    if (hoverCellRef.current) {
      hoverCellRef.current.removeAttribute(DROP_TARGET_ATTR);
      hoverCellRef.current = null;
    }
    setIsDraggingRow(false);
    setIsExternalDragOver(false);
    setDropLine(null);
  }, []);

  // Safety net: a drag that ends outside the grid (no dragend on the wrapper).
  useEffect(() => {
    const onEnd = () => clearDragState();
    const view = viewOf(wrapperRef.current);
    view.addEventListener('dragend', onEnd);
    return () => view.removeEventListener('dragend', onEnd);
  }, [clearDragState, wrapperRef]);

  const applyRowOrderChange = useCallback(
    (event: IRowOrderChange<T>) => {
      const beforeIds = orderedItemsRef.current.map(getRowIdRef.current);
      const afterIds = [...event.rowIds];
      const { fromIndex, toIndex } = event;
      const emit = (ids: RowId[], fromIndex: number, toIndex: number) => {
        setOrderOverride(ids);
        onRowOrderChangeRef.current?.({
          rowIds: ids, fromIndex, toIndex,
          data: applyRowOrder(itemsRef.current, ids, getRowIdRef.current),
        });
      };
      emit(afterIds, fromIndex, toIndex);
      recordAction?.({
        undo: () => emit(beforeIds, toIndex, fromIndex),
        redo: () => emit(afterIds, fromIndex, toIndex),
      });
    },
    [recordAction, getRowIdRef, orderedItemsRef, itemsRef, onRowOrderChangeRef, setOrderOverride],
  );

  const handleRowDragStart = useCallback(
    (e: React.DragEvent, rowIndex: number) => {
      if (!rowDragging || sorted) {
        e.preventDefault();
        return;
      }
      const rows = orderedItemsRef.current;
      const row = rows[rowIndex];
      const block =
        row !== undefined && selectedRowIds.has(getRowIdRef.current(row))
          ? blockIndices(rows, selectedRowIds, getRowIdRef.current)
          : [rowIndex];
      // By id: rows can be added above them during the drag.
      draggedRowsRef.current = block.flatMap((index) => rows[index] === undefined ? [] : [getRowIdRef.current(rows[index] as T)]);
      dragKindRef.current = 'row';
      setIsDraggingRow(true);
      const dt = e.dataTransfer;
      if (dt) {
        dt.effectAllowed = 'move';
        try {
          dt.setData(OGRID_ROW_DRAG_MIME, JSON.stringify({ rowIndex }));
          dt.setData('text/plain', '');
        } catch {
          // ignore
        }
      }
    },
    [rowDragging, sorted, selectedRowIds, getRowIdRef, orderedItemsRef],
  );

  const handleRangeMoveDragStart = useCallback(
    (e: React.DragEvent) => {
      if (!rangeMove || !selectionRange) {
        e.preventDefault();
        return;
      }
      dragKindRef.current = 'range';
      const dt = e.dataTransfer;
      if (dt) {
        dt.effectAllowed = 'copyMove';
        try {
          dt.setData('application/x-ogrid-range', JSON.stringify(selectionRange));
          dt.setData('text/plain', '');
        } catch {
          // ignore
        }
      }
    },
    [rangeMove, selectionRange],
  );

  const onDragOver = useCallback(
    (e: React.DragEvent) => {
      if (dragKindRef.current === 'row') {
        const el = (e.target as Element | null)?.closest?.('[data-row-index], [data-row-header-index]') as HTMLElement | null;
        if (!el) return;
        const rowEl = (el.closest('tr') as HTMLElement | null) ?? el;
        const rect = rowEl.getBoundingClientRect();
        const row = Number.parseInt(el.getAttribute('data-row-index') ?? el.getAttribute('data-row-header-index') ?? '', 10);
        if (Number.isNaN(row) || !orderedItemsRef.current[row]) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        const before = e.clientY < rect.top + rect.height / 2;
        const gap = before ? row : row + 1;
        const container = containerRef.current;
        if (gap !== dropGapRef.current) {
          dropGapRef.current = gap;
          if (container) {
            const cRect = container.getBoundingClientRect();
            setDropLine({
              top: Math.round((before ? rect.top : rect.bottom) - cRect.top),
              left: Math.round(rect.left - cRect.left),
              width: Math.round(rect.width),
            });
          }
        }
        return;
      }

      if (dragKindRef.current === 'range') {
        const target = cellFromEvent(e, wrapperRef.current, colOffsetRef.current);
        if (!target || !orderedItemsRef.current[target.row] || !visibleColsRef.current[target.col]) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = e.ctrlKey || e.metaKey ? 'copy' : 'move';
        return;
      }

      // External drop: highlight the cell under the pointer.
      if (dragKindRef.current === null) {
        const target = cellFromEvent(e, wrapperRef.current, colOffsetRef.current);
        if (!target) {
          if (hoverCellRef.current) {
            hoverCellRef.current.removeAttribute(DROP_TARGET_ATTR);
            hoverCellRef.current = null;
            setIsExternalDragOver(false);
          }
          return;
        }
        if (!(onCellDrop || cellDrop)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        if (hoverCellRef.current !== target.el) {
          hoverCellRef.current?.removeAttribute(DROP_TARGET_ATTR);
          target.el.setAttribute(DROP_TARGET_ATTR, '');
          hoverCellRef.current = target.el;
        }
        setIsExternalDragOver(true);
      }
    },
    [wrapperRef, containerRef, colOffsetRef, onCellDrop, cellDrop, orderedItemsRef, visibleColsRef],
  );

  const onDragLeave = useCallback(
    (e: React.DragEvent) => {
      // Ignore moves between descendants of the wrapper.
      const related = e.relatedTarget as Node | null;
      if (related && wrapperRef.current?.contains(related)) return;
      if (hoverCellRef.current) {
        hoverCellRef.current.removeAttribute(DROP_TARGET_ATTR);
        hoverCellRef.current = null;
      }
      if (dragKindRef.current !== 'row') setIsExternalDragOver(false);
    },
    [wrapperRef],
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      const kind = dragKindRef.current;
      if (kind === 'row') {
        e.preventDefault();
        const gap = dropGapRef.current;
        const block = blockIndices(orderedItemsRef.current, new Set(draggedRowsRef.current), getRowIdRef.current);
        if (gap != null && block.length > 0) {
          const event = computeRowOrderChange(orderedItemsRef.current, block, gap, getRowIdRef.current);
          if (event) applyRowOrderChange(event);
        }
        clearDragState();
        return;
      }
      if (kind === 'range') {
        e.preventDefault();
        const target = cellFromEvent(e, wrapperRef.current, colOffsetRef.current);
        if (target) moveRangeTo?.(target.row, target.col, e.ctrlKey || e.metaKey);
        clearDragState();
        return;
      }
      // External drop.
      const target = cellFromEvent(e, wrapperRef.current, colOffsetRef.current);
      if (!target) {
        clearDragState();
        return;
      }
      const item = orderedItemsRef.current[target.row];
      const col = visibleColsRef.current[target.col];
      if (item === undefined || col === undefined) {
        clearDragState();
        return;
      }
      e.preventDefault();
      const dt = e.dataTransfer;
      const text = dt?.getData('text/plain') ?? '';
      const files = dt ? Array.from(dt.files ?? []) : [];
      if (onCellDrop) {
        onCellDrop({
          rowId: getRowIdRef.current(item),
          columnId: col.columnId,
          dataTransfer: dt,
          files,
          text,
          event: e.nativeEvent,
          item,
          rowIndex: target.row,
        });
      } else if (cellDrop && text.trim()) {
        dropTextAt?.(target.row, target.col, text);
      }
      clearDragState();
    },
    [applyRowOrderChange, clearDragState, moveRangeTo, onCellDrop, cellDrop, dropTextAt, wrapperRef, colOffsetRef, getRowIdRef, visibleColsRef, orderedItemsRef],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent): boolean => {
      if (!rowDragging || sorted) return false;
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey) return false;
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return false;
      const rows = orderedItemsRef.current;
      const selected = blockIndices(rows, selectedRowIds, getRowIdRef.current);
      const block = selected.length > 0
        ? selected
        : activeCell && activeCell.rowIndex < rows.length ? [activeCell.rowIndex] : [];
      if (block.length === 0) return false;
      const first = block[0] as number;
      const last = block[block.length - 1] as number;
      const gap = e.key === 'ArrowUp' ? Math.max(0, first - 1) : Math.min(rows.length, last + 2);
      const event = computeRowOrderChange(rows, block, gap, getRowIdRef.current);
      e.preventDefault();
      if (event) {
        applyRowOrderChange(event);
        // The active cell stays on its row, so pressing the keys again moves the same row on.
        const activeRow = activeCell ? rows[activeCell.rowIndex] : undefined;
        const rowIndex = activeRow === undefined ? -1 : event.rowIds.indexOf(getRowIdRef.current(activeRow));
        if (activeCell && rowIndex >= 0 && rowIndex !== activeCell.rowIndex) {
          setActiveCell?.({ ...activeCell, rowIndex });
          if (selectionRange) {
            const col = activeCell.columnIndex - colOffsetRef.current;
            setSelectionRange?.({ startRow: rowIndex, endRow: rowIndex, startCol: col, endCol: col });
          }
        }
      }
      return true;
    },
    [rowDragging, sorted, selectedRowIds, activeCell, setActiveCell, setSelectionRange, selectionRange, applyRowOrderChange, getRowIdRef, orderedItemsRef, colOffsetRef],
  );

  // ── Range-move handle position ──────────────────────────────────────────
  useLayoutEffect(() => {
    if (!rangeMove || !selectionRange) {
      setRangeMoveHandle(null);
      return;
    }
    const wrapper = wrapperRef.current;
    const container = containerRef.current;
    if (!wrapper || !container) {
      setRangeMoveHandle(null);
      return;
    }
    const update = () => {
      const norm = normalizeSelectionRange(selectionRange);
      const cell = wrapper.querySelector<HTMLElement>(
        `[data-row-index="${norm.startRow}"][data-col-index="${norm.startCol + colOffset}"]`,
      );
      const cRect = container.getBoundingClientRect();
      const r = cell?.getBoundingClientRect();
      const next = r ? { top: Math.round(r.top - cRect.top), left: Math.round(r.left - cRect.left) } : null;
      setRangeMoveHandle(previous => previous?.top === next?.top && previous?.left === next?.left ? previous : next);
    };
    update();
    wrapper.addEventListener('scroll', update, true);
    const view = viewOf(wrapper);
    view.addEventListener('resize', update);
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
    resize?.observe(wrapper);
    resize?.observe(container);
    const mutation = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(update);
    mutation?.observe(container, { childList: true, subtree: true });
    return () => {
      wrapper.removeEventListener('scroll', update, true);
      view.removeEventListener('resize', update);
      resize?.disconnect();
      mutation?.disconnect();
    };
  }, [rangeMove, selectionRange, colOffset, wrapperRef, containerRef]);

  const wrapperHandlers = useMemo(
    () => ({ onDragOver, onDragLeave, onDrop, onDragEnd: clearDragState }),
    [onDragOver, onDragLeave, onDrop, clearDragState],
  );

  return {
    orderedItems,
    isDraggingRow,
    isExternalDragOver,
    dropLine,
    rangeMoveHandle,
    handleRowDragStart,
    handleRangeMoveDragStart,
    handleKeyDown,
    wrapperHandlers,
  };
}
