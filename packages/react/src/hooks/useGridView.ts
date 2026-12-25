import { useEffect, useLayoutEffect, useMemo, useReducer, useRef } from 'react';
import type { ICellSelection, IGridView } from '@alaarab/ogrid-core';
import type { IActiveCell, IColumnDef, IGridViewHandle, IOGridDataGridProps, ISelectionRange, RowId } from '../types';
import { normalizeSelectionRange } from '../types';
import { activeElementOf, isFocusLost } from '../utils/domScope';
import { useLatestRef } from './useLatestRef';
import { useSheetScopedState } from './useSheetScopedState';

export interface UseGridViewParams<T> extends Pick<IOGridDataGridProps<T>, 'viewSlot' | 'sheetKey' | 'getRowId' | 'onCellSelectionChange'> {
  wrapperRef: React.RefObject<HTMLElement | null>;
  /** Displayed rows; sparse for a windowed source. */
  rows: readonly T[];
  loadedRowIndexes?: readonly number[];
  visibleCols: readonly IColumnDef<T>[];
  colOffset: number;
  activeCell: IActiveCell | null;
  setActiveCell: (cell: IActiveCell | null, options?: { scroll?: boolean }) => void;
  selectionRange: ISelectionRange | null;
  setSelectionRange: (range: ISelectionRange | null) => void;
  /** Whether focus is in the grid, a menu or an editor of it included. */
  hasFocus: () => boolean;
}

type ScrollPosition = Pick<IGridView, 'scrollTop' | 'scrollLeft'>;
interface SheetView extends ScrollPosition {
  activeCell: IActiveCell | null;
  range: ISelectionRange | null;
}
const FRESH_SHEET = (): SheetView => ({ activeCell: null, range: null, scrollTop: 0, scrollLeft: 0 });

function sameItems(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}
function sameSelection(a: ICellSelection | null, b: ICellSelection | null): boolean {
  if (!a || !b) return a === b;
  return a.activeCell?.rowId === b.activeCell?.rowId && a.activeCell?.columnId === b.activeCell?.columnId
    && sameItems(a.columnIds, b.columnIds) && sameItems(a.rowIds, b.rowIds);
}

/** First and last place where one of `ids` is. */
function span<I, ID>(items: readonly I[], ids: readonly ID[], idOf: (item: I) => ID): [number, number] | null {
  const wanted = new Set(ids);
  let [first, last] = [-1, -1];
  // Skips the holes of a windowed source.
  items.forEach((item, i) => {
    if (!wanted.has(idOf(item))) return;
    if (first < 0) first = i;
    last = i;
  });
  return first < 0 ? null : [first, last];
}

/**
 * The selected cells by row and column id, and the part of the rows that is in
 * view: for the grid's API, for `onCellSelectionChange`, and to give each sheet
 * back what it had when it was last open.
 */
export function useGridView<T>(params: UseGridViewParams<T>): void {
  const latest = useLatestRef(params);
  // A view waits until it is rendered, and there are rows to scroll to.
  const pendingRef = useRef<(ScrollPosition & { view?: IGridView }) | null>(null);
  // A table that waits for its drag code can't take focus; the next one does.
  const wantsFocusRef = useRef(false);
  const [, renderView] = useReducer((count: number) => count + 1, 0);

  const handle = useMemo<IGridViewHandle>(() => {
    const getCellSelection = (): ICellSelection | null => {
      const { activeCell, selectionRange, rows, visibleCols, colOffset, getRowId } = latest.current;
      const activeCol = activeCell ? activeCell.columnIndex - colOffset : -1;
      const range = selectionRange ? normalizeSelectionRange(selectionRange)
        : activeCell && activeCol >= 0 ? { startRow: activeCell.rowIndex, endRow: activeCell.rowIndex, startCol: activeCol, endCol: activeCol } : null;
      if (!range) return null;
      const rowIds: RowId[] = [];
      const take = (row: number) => {
        const item = rows[row];
        if (item !== undefined) rowIds.push(getRowId(item));
      };
      const indexes = latest.current.loadedRowIndexes;
      if (indexes) {
        for (const row of indexes) if (row >= range.startRow && row <= range.endRow) take(row);
      } else {
        for (let row = range.startRow; row <= range.endRow; row++) take(row);
      }
      const columnIds = visibleCols.slice(range.startCol, range.endCol + 1).map(({ columnId }) => columnId);
      if (!rowIds.length || !columnIds.length) return null;
      const activeRow = activeCell && rows[activeCell.rowIndex];
      const activeColumn = visibleCols[activeCol];
      return { rowIds, columnIds, ...(activeRow != null && activeColumn ? { activeCell: { rowId: getRowId(activeRow), columnId: activeColumn.columnId } } : {}) };
    };
    const setCellSelection: IGridViewHandle['setCellSelection'] = (selection, options) => {
      const { rows, visibleCols, colOffset, getRowId, setActiveCell, setSelectionRange, wrapperRef } = latest.current;
      if (options?.focus) wrapperRef.current?.focus({ preventScroll: true });
      if (!selection) {
        setSelectionRange(null);
        setActiveCell(null);
        return true;
      }
      const rowSpan = span(rows, selection.rowIds, getRowId);
      const colSpan = span(visibleCols, selection.columnIds, ({ columnId }) => columnId);
      if (!rowSpan || !colSpan) return false;
      const active = selection.activeCell;
      const activeRow = active && span(rows, [active.rowId], getRowId);
      const activeCol = active && span(visibleCols, [active.columnId], ({ columnId }) => columnId);
      setSelectionRange({ startRow: rowSpan[0], endRow: rowSpan[1], startCol: colSpan[0], endCol: colSpan[1] });
      const [rowIndex, col] = activeRow && activeCol ? [activeRow[0], activeCol[0]] : [rowSpan[0], colSpan[0]];
      setActiveCell({ rowIndex, columnIndex: col + colOffset }, { scroll: options?.scroll ?? true });
      return true;
    };
    return {
      getCellSelection,
      setCellSelection,
      getView: () => {
        const { wrapperRef, hasFocus } = latest.current;
        const { scrollTop = 0, scrollLeft = 0 } = wrapperRef.current ?? {};
        return pendingRef.current?.view ?? { selection: getCellSelection(), scrollTop, scrollLeft, hasFocus: hasFocus() || wantsFocusRef.current };
      },
      setView: (view) => {
        pendingRef.current = { scrollTop: view.scrollTop, scrollLeft: view.scrollLeft, view };
        const wrapper = latest.current.wrapperRef.current;
        const focused = activeElementOf(wrapper);
        const focus = view.hasFocus && (isFocusLost(focused) || !!wrapper?.contains(focused));
        if (!setCellSelection(view.selection, { scroll: false, focus })) setCellSelection(null);
        wantsFocusRef.current = focus && !latest.current.hasFocus();
        renderView();
      },
    };
  }, [latest]);

  const { viewSlot } = params;
  useLayoutEffect(() => {
    if (!viewSlot) return;
    viewSlot.handle = handle;
    if (viewSlot.view) handle.setView(viewSlot.view);
    viewSlot.view = null;
    return () => {
      viewSlot.view = handle.getView();
      viewSlot.handle = null;
    };
  }, [viewSlot, handle]);

  // Each sheet has its own selection and scroll position. Those of the sheet that
  // is left are read while its rows are still in the page.
  useSheetScopedState<SheetView>({
    activeSheet: params.sheetKey,
    current: () => {
      const { scrollTop = 0, scrollLeft = 0 } = pendingRef.current ?? params.wrapperRef.current ?? {};
      return { activeCell: params.activeCell, range: params.selectionRange, scrollTop, scrollLeft };
    },
    defaults: FRESH_SHEET,
    apply: ({ activeCell, range, scrollTop, scrollLeft }) => {
      params.setSelectionRange(range);
      params.setActiveCell(activeCell, { scroll: false });
      pendingRef.current = { scrollTop, scrollLeft };
    },
  });
  useLayoutEffect(() => applyScroll(params.wrapperRef.current, pendingRef));

  const { activeCell, selectionRange, rows, visibleCols } = params;
  const reportedRef = useRef<ICellSelection | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: these are what the selection is made of; the handle reads them
  useEffect(() => {
    const report = latest.current.onCellSelectionChange;
    if (!report) return;
    const selection = handle.getCellSelection();
    if (sameSelection(selection, reportedRef.current)) return;
    reportedRef.current = selection;
    report(selection);
  }, [activeCell, selectionRange, rows, visibleCols, handle, latest]);
}

function applyScroll(wrapper: HTMLElement | null, pendingRef: React.MutableRefObject<ScrollPosition | null>): void {
  const wanted = pendingRef.current;
  if (!wrapper || !wanted) return;
  if (wrapper.scrollTop !== wanted.scrollTop) wrapper.scrollTop = wanted.scrollTop;
  if (wrapper.scrollLeft !== wanted.scrollLeft) wrapper.scrollLeft = wanted.scrollLeft;
  // With rows in the page it is as far as it goes, even if there are fewer of them now.
  const { scrollTop, scrollLeft } = wrapper;
  if ((scrollTop === wanted.scrollTop && scrollLeft === wanted.scrollLeft) || wrapper.querySelector('tbody tr[data-row-id]')) pendingRef.current = null;
}
