import { useState, useCallback, useRef, useEffect } from 'react';
import type { RefObject } from 'react';
import type { IColumnDef } from '../types';
import {
  calculateDropTarget,
  reorderColumnArray,
  getPinStateForColumn,
} from '@alaarab/ogrid-core';
import type { ColumnPinState } from '@alaarab/ogrid-core';
import { isRightToLeft } from '../utils/columnSides';
import { isElement, isNode, viewOf } from '../utils/domScope';
import { cancelOnEscape } from '../utils/dragEscape';

export interface UseColumnReorderParams<T> {
  /** All leaf columns, including hidden ones, so a reorder keeps their place. */
  columns: IColumnDef<T>[];
  columnOrder?: string[];
  onColumnOrderChange?: (order: string[]) => void;
  enabled?: boolean;
  /** Pinned column configuration for zone constraints. */
  pinnedColumns?: Record<string, 'left' | 'right'>;
  wrapperRef: RefObject<HTMLElement | null>;
}

export interface UseColumnReorderResult {
  isDragging: boolean;
  dropIndicatorX: number | null;
  handleHeaderMouseDown: (columnId: string, event: React.MouseEvent) => void;
}

/** Width of the resize handle zone on the right edge of each header cell. */
const RESIZE_HANDLE_ZONE = 8;

/**
 * Convert Record<string, 'left' | 'right'> to the { left?, right? } shape core expects.
 */
function toPinnedColumnsShape(
  pinned?: Record<string, 'left' | 'right'>
): { left?: string[]; right?: string[] } | undefined {
  if (!pinned) return undefined;
  const left: string[] = [];
  const right: string[] = [];
  for (const [id, side] of Object.entries(pinned)) {
    if (side === 'left') left.push(id);
    else if (side === 'right') right.push(id);
  }
  if (left.length === 0 && right.length === 0) return undefined;
  return {
    ...(left.length > 0 ? { left } : {}),
    ...(right.length > 0 ? { right } : {}),
  };
}

/** Elements inside a header cell whose own pointer interactions must not start a drag. */
const INTERACTIVE_SELECTOR = 'button, input, select, textarea, a[href], [role="button"], [data-ogrid-filter-trigger]';

/**
 * Full display order: the explicit order, then any column it doesn't list in
 * definition order (the same rule the grid uses to sort what it renders).
 */
function resolveColumnOrder(columnOrder: string[] | undefined, columns: { columnId: string }[]): string[] {
  const ids = columns.map((c) => c.columnId);
  if (!columnOrder?.length) return ids;
  const listed = new Set(columnOrder);
  return [...columnOrder, ...ids.filter((id) => !listed.has(id))];
}

/**
 * Manages column reorder drag interactions with RAF-throttled updates.
 * @param params - Columns, order, change callback, enabled flag, and wrapper ref.
 * @returns Drag state and mousedown handler for header cells.
 */
export function useColumnReorder<T>(params: UseColumnReorderParams<T>): UseColumnReorderResult {
  const {
    columns,
    columnOrder,
    onColumnOrderChange,
    enabled = true,
    pinnedColumns,
    wrapperRef,
  } = params;

  const [isDragging, setIsDragging] = useState(false);
  const [dropIndicatorX, setDropIndicatorX] = useState<number | null>(null);
  const rafRef = useRef(0);

  // Refs for latest values so the window listeners capture current state
  const columnsRef = useRef(columns);
  columnsRef.current = columns;
  const columnOrderRef = useRef(columnOrder);
  columnOrderRef.current = columnOrder;
  const onColumnOrderChangeRef = useRef(onColumnOrderChange);
  onColumnOrderChangeRef.current = onColumnOrderChange;
  const pinnedColumnsRef = useRef(pinnedColumns);
  pinnedColumnsRef.current = pinnedColumns;

  // Track active drag state for cleanup on unmount
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      if (cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
      }
    };
  }, []);

  const handleHeaderMouseDown = useCallback(
    (columnId: string, event: React.MouseEvent) => {
      if (!enabled) return;
      if (!onColumnOrderChangeRef.current) return;

      // Gate on left-click only
      if (event.button !== 0) return;

      // Ignore presses on the header's own controls (filter, column menu) and on
      // portaled content (filter popover) whose events bubble through the th.
      const header = event.currentTarget as HTMLElement;
      const pressed = event.target;
      if (!isNode(pressed) || !header.contains(pressed)) return;
      const control = isElement(pressed) ? pressed.closest(INTERACTIVE_SELECTOR) : null;
      if (control && control !== header && header.contains(control)) return;

      // Skip if in resize handle zone (last 8px of the header cell)
      const target = event.currentTarget as HTMLElement;
      const rect = target.getBoundingClientRect();
      if ((isRightToLeft(target) ? event.clientX - rect.left : rect.right - event.clientX) < RESIZE_HANDLE_ZONE) return;

      // Skip column groups  -  only reorder leaf columns
      const cols = columnsRef.current;
      const colIndex = cols.findIndex((c) => c.columnId === columnId);
      if (colIndex === -1) return;

      event.preventDefault();

      const startX = event.clientX;
      let hasMoved = false;
      let latestDropTargetIndex: number | null = null;

      // Determine pin state of the dragged column
      const pinnedShape = toPinnedColumnsShape(pinnedColumnsRef.current);
      const draggedPinState: ColumnPinState = getPinStateForColumn(columnId, pinnedShape);

      // Lock text selection and set grabbing cursor during drag
      const view = viewOf(header);
      const { style } = header.ownerDocument.body;
      const { userSelect, cursor } = style;
      style.userSelect = 'none';
      style.cursor = 'grabbing';

      const onMove = (moveEvent: PointerEvent) => {
        // Require a small minimum drag distance before activating
        if (!hasMoved && Math.abs(moveEvent.clientX - startX) < 5) return;

        if (!hasMoved) {
          hasMoved = true;
          setIsDragging(true);
        }

        if (rafRef.current) cancelAnimationFrame(rafRef.current);

        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = 0;
          const wrapper = wrapperRef.current;
          if (!wrapper) return;

          const currentOrder = resolveColumnOrder(columnOrderRef.current, columnsRef.current);

          const result = calculateDropTarget({
            mouseX: moveEvent.clientX,
            columnOrder: currentOrder,
            draggedColumnId: columnId,
            draggedPinState,
            tableElement: wrapper,
            pinnedColumns: pinnedShape,
          });

          if (result) {
            latestDropTargetIndex = result.targetIndex;
            setDropIndicatorX(result.indicatorX);
          }
        });
      };

      const cleanup = () => {
        view.removeEventListener('pointermove', onMove, true);
        view.removeEventListener('pointerup', onUp, true);
        view.removeEventListener('pointercancel', onCancel, true);
        view.removeEventListener('blur', onCancel);
        stopEscape();
        cleanupRef.current = null;

        // Restore user-select and cursor
        style.userSelect = userSelect;
        style.cursor = cursor;

        // Cancel pending RAF
        if (rafRef.current) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = 0;
        }
      };

      const onUp = () => {
        cleanup();

        if (hasMoved && latestDropTargetIndex != null) {
          const currentOrder = resolveColumnOrder(columnOrderRef.current, columnsRef.current);
          const newOrder = reorderColumnArray(currentOrder, columnId, latestDropTargetIndex);
          if (newOrder.some((id, i) => id !== currentOrder[i])) {
            onColumnOrderChangeRef.current?.(newOrder);
          }
        }

        setIsDragging(false);
        setDropIndicatorX(null);
      };

      // Escape, pointer cancelled (touch pan takeover) or window lost: abort the
      // drag without reordering.
      const onCancel = () => {
        cleanup();
        setIsDragging(false);
        setDropIndicatorX(null);
      };

      view.addEventListener('pointermove', onMove, true);
      view.addEventListener('pointerup', onUp, true);
      view.addEventListener('pointercancel', onCancel, true);
      view.addEventListener('blur', onCancel);
      const stopEscape = cancelOnEscape(view, onCancel);
      cleanupRef.current = cleanup;
    },
    [enabled, wrapperRef]
  );

  return { isDragging, dropIndicatorX, handleHeaderMouseDown };
}
