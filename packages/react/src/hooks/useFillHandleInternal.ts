import { useState, useCallback, useRef, useEffect } from 'react';
import type { RefObject } from 'react';
import { normalizeSelectionRange } from '../types';
import type { ISelectionRange, IActiveCell } from '../types';
import type { IColumnDef, ICellValueChangedEvent } from '../types/columnTypes';
import { applyFillValues, computeFillRange } from '../utils';
import { createDragRangeMarker, dataCellAtPoint } from './dragRangeMarker';
import { computeAutoFillEndRow, computeFillDragEdits } from '@alaarab/ogrid-core';
import type { IFillFormulaOptions } from '../utils';
import { useLatestRef } from './useLatestRef';

export interface UseFillHandleInternalParams<T> {
  items: T[];
  visibleCols: IColumnDef<T>[];
  editable?: boolean;
  onCellValueChanged?: (event: ICellValueChangedEvent<T>) => void;
  selectionRange: ISelectionRange | null;
  setSelectionRange: (range: ISelectionRange | null) => void;
  setActiveCell: (cell: IActiveCell | null) => void;
  colOffset: number;
  wrapperRef: RefObject<HTMLDivElement | null>;
  beginBatch?: () => void;
  endBatch?: () => void;
  /** Optional formula-aware fill options. When provided, cells with formulas adjust references during fill. */
  formulaOptions?: IFillFormulaOptions<T>;
  /** Merge-covered cells count as empty when a double-click looks for the adjacent data's end. */
  isCoveredCell?: (row: number, col: number) => boolean;
}

export interface UseFillHandleInternalResult {
  /** Top-left of the source selection; `endRow`/`endCol` (bottom-right) are set when the source is a multi-cell range. */
  fillDrag: { startRow: number; startCol: number; endRow?: number; endCol?: number } | null;
  setFillDrag: (value: { startRow: number; startCol: number; endRow?: number; endCol?: number } | null) => void;
  handleFillHandleMouseDown: (e: React.MouseEvent) => void;
  /**
   * Double-click on the fill handle: fill the selection down to the end of
   * the contiguous data in the column to its left (else right), like Excel.
   */
  handleFillHandleDoubleClick: (e: React.MouseEvent) => void;
  /** Fill the current selection down from the top row (Ctrl+D). No-op if no selection or editable=false. */
  fillDown: () => void;
  /** Fill the current selection right from the left column (Ctrl+R). No-op if no selection or editable=false. */
  fillRight: () => void;
}

/**
 * Manages Excel-style fill handle drag-to-fill for cell ranges.
 *
 * While dragging, the fill range is the source selection extended along one
 * axis only, the one the pointer is farther outside the block on (rows vs
 * columns); a pointer inside the block fills nothing. See `computeFillRange`.
 * @param params - Items, columns, selection range, editability, and value change callback.
 * @returns Fill drag state, setter, and mousedown handler for the fill handle.
 */
export function useFillHandleInternal<T>(params: UseFillHandleInternalParams<T>): UseFillHandleInternalResult {
  const {
    items,
    visibleCols,
    editable,
    onCellValueChanged: onCellValueChangedProp,
    selectionRange,
    setSelectionRange,
    setActiveCell,
    colOffset,
    wrapperRef,
    beginBatch,
    endBatch,
    formulaOptions,
  } = params;
  const isCoveredCellRef = useLatestRef(params.isCoveredCell);

  const onCellValueChangedRef = useLatestRef(onCellValueChangedProp);
  const [fillDrag, setFillDrag] = useState<{ startRow: number; startCol: number; endRow?: number; endCol?: number } | null>(null);
  const fillDragEndRef = useRef<{ endRow: number; endCol: number }>({ endRow: 0, endCol: 0 });
  const rafRef = useRef(0);
  const liveFillRangeRef = useRef<ISelectionRange | null>(null);
  const colOffsetRef = useLatestRef(colOffset);
  const itemsRef = useLatestRef(items);
  const visibleColsRef = useLatestRef(visibleCols);
  const formulaOptionsRef = useLatestRef(formulaOptions);

  useEffect(() => {
    if (!fillDrag || editable === false || !onCellValueChangedRef.current || !wrapperRef.current) return;
    fillDragEndRef.current = { endRow: fillDrag.startRow, endCol: fillDrag.startCol };
    liveFillRangeRef.current = null;

    /** Drag-range cell marking (shared with drag-select). */
    const marker = createDragRangeMarker(() => wrapperRef.current, () => colOffsetRef.current);

    let lastFillMousePos: { cx: number; cy: number } | null = null;

    // The original selection is the source block; the fill extends it along
    // one axis only (Excel): see computeFillRange.
    const source: ISelectionRange = {
      startRow: fillDrag.startRow,
      startCol: fillDrag.startCol,
      endRow: fillDrag.endRow ?? fillDrag.startRow,
      endCol: fillDrag.endCol ?? fillDrag.startCol,
    };
    let moved = false;

    // Returns the normalized fill range plus the raw cell under the pointer:
    // the drag end must be the raw cell, or dragging up/left (where the
    // normalized end is the source itself) collapses the fill to nothing.
    const resolveRange = (cx: number, cy: number): { range: ISelectionRange; endRow: number; endCol: number } | null => {
      const cell = dataCellAtPoint(wrapperRef.current, cx, cy, colOffsetRef.current);
      if (!cell) return null;
      return { range: computeFillRange(source, cell.row, cell.col), endRow: cell.row, endCol: cell.col };
    };

    const onMove = (e: PointerEvent) => {
      lastFillMousePos = { cx: e.clientX, cy: e.clientY };
      if (rafRef.current) cancelAnimationFrame(rafRef.current);

      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        if (!lastFillMousePos) return;
        const resolved = resolveRange(lastFillMousePos.cx, lastFillMousePos.cy);
        if (!resolved) return;
        const newRange = resolved.range;

        // Skip if unchanged
        const prev = liveFillRangeRef.current;
        if (
          prev &&
          prev.startRow === newRange.startRow &&
          prev.startCol === newRange.startCol &&
          prev.endRow === newRange.endRow &&
          prev.endCol === newRange.endCol
        ) {
          return;
        }

        moved = true;
        liveFillRangeRef.current = newRange;
        fillDragEndRef.current = { endRow: resolved.endRow, endCol: resolved.endCol };
        marker.mark(newRange);
      });
    };

    const onUp = (e: PointerEvent) => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }

      // Flush: resolve final position if RAF hasn't executed yet
      if (lastFillMousePos) {
        const flushed = resolveRange(lastFillMousePos.cx, lastFillMousePos.cy);
        if (flushed) {
          moved = true;
          liveFillRangeRef.current = flushed.range;
          fillDragEndRef.current = { endRow: flushed.endRow, endCol: flushed.endCol };
        }
      }

      marker.clear();

      // A click without movement leaves the selection untouched (no collapse to the top-left cell).
      if (!moved) {
        setFillDrag(null);
        liveFillRangeRef.current = null;
        return;
      }

      const end = fillDragEndRef.current;

      // Commit range to React state
      setSelectionRange(computeFillRange(source, end.endRow, end.endCol));
      setActiveCell({ rowIndex: fillDrag.startRow, columnIndex: fillDrag.startCol + colOffsetRef.current });

      // Tile the original selection over the extension (the commit the headless
      // useFillHandle shares). Series continue (1, 2 -> 3, 4; Mon -> Tue);
      // Ctrl/Cmd held at release flips copy and series, as in Excel. The batch
      // also covers formulas the fill writes, so one undo reverts the whole fill.
      beginBatch?.();
      try {
        const { events } = computeFillDragEdits(source, end.endRow, end.endCol, itemsRef.current, visibleColsRef.current, formulaOptionsRef.current, { alternate: e.ctrlKey || e.metaKey });
        for (const evt of events) onCellValueChangedRef.current?.(evt);
      } finally {
        // Always close the batch, or a throwing handler leaves undo stuck.
        endBatch?.();
      }
      setFillDrag(null);
      liveFillRangeRef.current = null;
    };

    // Pointer cancelled (touch pan takeover) or window lost: abandon the fill
    // without writing anything.
    const onCancel = () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      marker.clear();
      setFillDrag(null);
      liveFillRangeRef.current = null;
    };

    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('blur', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('blur', onCancel);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [
    fillDrag,
    editable,
    itemsRef,
    visibleColsRef,
    setSelectionRange,
    setActiveCell,
    beginBatch,
    endBatch,
    colOffsetRef,
    wrapperRef,
    onCellValueChangedRef,
    formulaOptionsRef,
  ]);

  // Ref mirror  -  keeps handleFillHandleMouseDown stable across selection changes
  const selectionRangeRef = useRef(selectionRange);
  selectionRangeRef.current = selectionRange;

  const handleFillHandleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.button > 0) return; // only the primary button starts a fill
      const range = selectionRangeRef.current;
      if (!range) return;
      const norm = normalizeSelectionRange(range);
      const multi = norm.endRow !== norm.startRow || norm.endCol !== norm.startCol;
      setFillDrag(
        multi
          ? { startRow: norm.startRow, startCol: norm.startCol, endRow: norm.endRow, endCol: norm.endCol }
          : { startRow: norm.startRow, startCol: norm.startCol }
      );
    },
    []
  );

  const handleFillHandleDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const range = selectionRangeRef.current;
      if (!range || editable === false || !onCellValueChangedRef.current) return;
      const src = normalizeSelectionRange(range);
      const endRow = computeAutoFillEndRow(src, itemsRef.current, visibleColsRef.current, isCoveredCellRef.current);
      if (endRow <= src.endRow) return;
      // The same commit as a drag down to `endRow`, so series and formulas fill alike.
      let filled: ISelectionRange = src;
      beginBatch?.();
      try {
        const result = computeFillDragEdits(src, endRow, src.endCol, itemsRef.current, visibleColsRef.current, formulaOptionsRef.current, { alternate: e.ctrlKey || e.metaKey });
        filled = result.range;
        for (const evt of result.events) onCellValueChangedRef.current?.(evt);
      } finally {
        endBatch?.();
      }
      setSelectionRange(filled);
      setActiveCell({ rowIndex: src.startRow, columnIndex: src.startCol + colOffsetRef.current });
    },
    [editable, beginBatch, endBatch, onCellValueChangedRef, itemsRef, visibleColsRef, formulaOptionsRef, isCoveredCellRef, setSelectionRange, setActiveCell, colOffsetRef]
  );

  const fillDown = useCallback(() => {
    const range = selectionRangeRef.current;
    if (!range || editable === false || !onCellValueChangedRef.current) return;
    const norm = normalizeSelectionRange(range);
    // Ctrl+D copies each column's top cell down that column. The batch also
    // covers formulas the fill writes, so one undo reverts the whole fill.
    beginBatch?.();
    try {
      const fillEvents = applyFillValues(
        norm,
        norm.startRow,
        norm.startCol,
        itemsRef.current,
        visibleColsRef.current,
        formulaOptionsRef.current,
        { ...norm, endRow: norm.startRow },
        undefined,
        isCoveredCellRef.current,
      );
      for (const evt of fillEvents) onCellValueChangedRef.current(evt);
    } finally {
      endBatch?.();
    }
  }, [editable, beginBatch, endBatch, onCellValueChangedRef, itemsRef, visibleColsRef, formulaOptionsRef, isCoveredCellRef]);

  const fillRight = useCallback(() => {
    const range = selectionRangeRef.current;
    if (!range || editable === false || !onCellValueChangedRef.current) return;
    const norm = normalizeSelectionRange(range);
    // Ctrl+R copies each row's leftmost cell across that row (Ctrl+D turned sideways).
    beginBatch?.();
    try {
      const fillEvents = applyFillValues(
        norm,
        norm.startRow,
        norm.startCol,
        itemsRef.current,
        visibleColsRef.current,
        formulaOptionsRef.current,
        { ...norm, endCol: norm.startCol },
        undefined,
        isCoveredCellRef.current,
      );
      for (const evt of fillEvents) onCellValueChangedRef.current(evt);
    } finally {
      endBatch?.();
    }
  }, [editable, beginBatch, endBatch, onCellValueChangedRef, itemsRef, visibleColsRef, formulaOptionsRef, isCoveredCellRef]);

  return { fillDrag, setFillDrag, handleFillHandleMouseDown, handleFillHandleDoubleClick, fillDown, fillRight };
}
