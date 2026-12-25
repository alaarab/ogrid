/**
 * MarchingAntsOverlay  -  Renders range overlays on top of the grid:
 *
 * 1. **Selection range**: solid green border around the current selection
 * 2. **Copy/Cut range**: animated dashed border (marching ants) like Excel
 *
 * They go around the cells that scroll. Frozen rows and pinned columns cover
 * them, and have their part of the border in their cells (see BaseGridRow).
 */
import { useEffect, useRef, useState, useCallback } from 'react';
import * as React from 'react';
import type { IColumnDef, ISelectionRange } from '../types';
import { measureRange, normalizeSelectionRange, type RangeRect } from '@alaarab/ogrid-core';
import { MarchingAntsStyle, RangeBorder } from './RangeBorder';

export interface MarchingAntsOverlayProps {
  /** Ref to the positioned container that wraps the table (must have position: relative) */
  containerRef: React.RefObject<HTMLElement | null>;
  /** Current selection range  -  solid green border */
  selectionRange: ISelectionRange | null;
  /** Copy range  -  animated dashed border */
  copyRange: ISelectionRange | null;
  /** Cut range  -  animated dashed border */
  cutRange: ISelectionRange | null;
  /** Column offset  -  1 when checkbox column is present, else 0 */
  colOffset: number;
  /** Items array  -  triggers re-measurement when data changes (e.g., sorting) */
  items: readonly unknown[];
  /** Visible columns  -  triggers re-measurement when columns are hidden/shown */
  visibleColumns: Set<string> | undefined;
  /** Column sizing overrides  -  triggers re-measurement when columns are resized */
  columnSizingOverrides: Record<string, { widthPx: number }>;
  /** Column order  -  triggers re-measurement when columns are reordered */
  columnOrder: readonly string[] | undefined;
  /** Rows that stay below the header. */
  frozenRows?: number;
  /** The columns shown, and those of them that stay at a side. */
  columns?: readonly IColumnDef[];
  pinnedColumns?: Record<string, 'left' | 'right'>;
  /** The rows and columns that virtual scrolling renders  -  trigger re-measurement when they change */
  visibleRange?: unknown;
  columnRange?: unknown;
  /** True while the user is drag-selecting  -  hides the selection SVG (drag overlay handles it) */
  isDragging?: boolean;
}

const NO_COLUMNS: IColumnDef[] = [];

const isSameRange = (a: ISelectionRange | null, b: ISelectionRange | null): boolean =>
  a !== null && b !== null && a.startRow === b.startRow && a.startCol === b.startCol && a.endRow === b.endRow && a.endCol === b.endCol;

export function MarchingAntsOverlay({
  containerRef,
  selectionRange,
  copyRange,
  cutRange,
  colOffset,
  items,
  visibleColumns,
  columnSizingOverrides,
  columnOrder,
  frozenRows = 0,
  columns = NO_COLUMNS,
  pinnedColumns,
  visibleRange,
  columnRange,
  isDragging,
}: MarchingAntsOverlayProps): React.ReactElement | null {
  const [selRect, setSelRect] = useState<RangeRect | null>(null);
  const [clipRect, setClipRect] = useState<RangeRect | null>(null);
  const rafRef = useRef(0);

  const clipRange = copyRange ?? cutRange;

  /** Measure the cells of a range that scroll. */
  const measure = useCallback((container: HTMLElement, range: ISelectionRange | null): RangeRect | null => {
    if (!range) return null;
    let { startRow, startCol, endRow, endCol } = normalizeSelectionRange(range);
    const isPinned = (col: number) => pinnedColumns?.[columns[col]?.columnId ?? ''] !== undefined;
    startRow = Math.max(startRow, frozenRows);
    while (startCol <= endCol && isPinned(startCol)) startCol++;
    while (startCol <= endCol && isPinned(endCol)) endCol--;
    return startRow <= endRow && startCol <= endCol ? measureRange(container, { startRow, startCol, endRow, endCol }, colOffset) : null;
  }, [colOffset, columns, pinnedColumns, frozenRows]);

  const measureAll = useCallback(() => {
    const container = containerRef.current;
    setSelRect(container && measure(container, selectionRange));
    setClipRect(container && measure(container, clipRange));
  }, [selectionRange, clipRange, containerRef, measure]);

  // Measure when any range changes; re-measure on resize
  // biome-ignore lint/correctness/useExhaustiveDependencies: items/visibleColumns/columnSizingOverrides/columnOrder/visibleRange/columnRange are deliberate re-measure triggers — cell positions shift when data or column layout changes, and other cells are there when a virtual grid scrolls, which the ResizeObserver alone cannot detect
  useEffect(() => {
    if (!selectionRange && !clipRange) {
      setSelRect(null);
      setClipRect(null);
      return;
    }

    // Delay one frame so cells are rendered
    rafRef.current = requestAnimationFrame(measureAll);

    const container = containerRef.current;
    let ro: ResizeObserver | undefined;
    if (container) {
      ro = new ResizeObserver(measureAll);
      ro.observe(container);
    }

    return () => {
      cancelAnimationFrame(rafRef.current);
      ro?.disconnect();
    };
  }, [selectionRange, clipRange, measureAll, containerRef, items, visibleColumns, columnSizingOverrides, columnOrder, visibleRange, columnRange]);

  /** The border of `range` around the cells of it that were measured. The sides further on aren't rendered, or frozen. */
  const border = (rect: RangeRect, range: ISelectionRange, zIndex: number, moving = false) => {
    const { startRow, startCol, endRow, endCol } = normalizeSelectionRange(range);
    // Whole pixels, for the lines to be on the pixel grid and to meet in the corners.
    const box: React.CSSProperties = {
      position: 'absolute', pointerEvents: 'none', zIndex,
      top: Math.round(rect.top), left: Math.round(rect.left), width: Math.round(rect.width), height: Math.round(rect.height),
    };
    const sides = { top: rect.range.startRow <= startRow, start: rect.range.startCol <= startCol, bottom: rect.range.endRow >= endRow, end: rect.range.endCol >= endCol };
    return <div style={box}><RangeBorder sides={sides} moving={moving} zIndex={zIndex} /></div>;
  };

  return (
    <>
      {clipRange && <MarchingAntsStyle />}
      {/* Not during a drag, which has an overlay of its own, not under the moving dashes, and not
          for a single cell, which the CSS activeCellContent outline handles. */}
      {selRect && selectionRange && !isDragging && !isSameRange(selectionRange, clipRange) && !(
        selectionRange.startRow === selectionRange.endRow && selectionRange.startCol === selectionRange.endCol
      ) && border(selRect, selectionRange, 4)}
      {clipRect && clipRange && border(clipRect, clipRange, 4, true)}
    </>
  );
}
