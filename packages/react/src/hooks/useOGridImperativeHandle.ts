import { useImperativeHandle, type Ref, type Dispatch, type SetStateAction } from 'react';
import { useLatestRef } from './useLatestRef';
import type { RowId, IGridViewSlot, IOGridApi } from '../types';
import type { UseOGridSortingState } from './useOGridSorting';
import type { UseOGridFiltersState } from './useOGridFilters';
import type { UseOGridDataFetchingState } from './useOGridDataFetching';
import type { OGridColumnVisibilityModel } from './useOGridColumnVisibilityModel';
import { columnVisibilityFromVisibleColumns, resolveColumnVisibility } from '@alaarab/ogrid-core';
import type { IColumnMeta } from '@alaarab/ogrid-core';

export interface UseOGridImperativeHandleParams<T> {
  ref: Ref<IOGridApi<T>>;
  isServerSide: boolean;
  /** Controlled `columnOrder` prop referenced by the handle. */
  columnOrder: string[] | undefined;
  onColumnOrderChange?: (order: string[]) => void;
  /**
   * Sets the row selection the same way the grid does (uncontrolled state,
   * then onSelectionChange with selectedItems resolved for every id).
   */
  commitSelection: (rowIds: Iterable<RowId>, extraItems?: readonly T[]) => void;
  /** Sub-hook states whose methods the handle invokes. */
  sortingState: UseOGridSortingState;
  filtersState: UseOGridFiltersState;
  dataFetchingState: UseOGridDataFetchingState<T>;
  /** Writers owned by sibling hooks / useOGrid (stable useState setters or useCallbacks). */
  setVisibleColumns: (cols: Set<string>) => void;
  visibilityModel?: OGridColumnVisibilityModel;
  setInternalColumnOrder: Dispatch<SetStateAction<string[] | undefined>>;
  setColumnWidthOverrides: Dispatch<SetStateAction<Record<string, number>>>;
  setPinnedOverrides: Dispatch<SetStateAction<Record<string, 'left' | 'right'>>>;
  setInternalData: Dispatch<SetStateAction<T[]>>;
  setInternalLoading: Dispatch<SetStateAction<boolean>>;
  /** Current values snapshotted into refs so the handle reads them lazily. */
  visibleColumns: Set<string>;
  effectiveColumnOrder: string[] | undefined;
  columnWidthOverrides: Record<string, number>;
  pinnedOverrides: Record<string, 'left' | 'right'>;
  effectiveSelectedRows: Set<RowId>;
  columns: readonly IColumnMeta[];
  getRowId: (item: T) => RowId;
  scrollToRowRef: React.RefObject<IOGridApi<T>['scrollToRow'] | null>;
  viewSlot: IGridViewSlot;
  /** Cell and structure-edit methods (stable callbacks from useOGridCellApi / useOGridStructureEdits). */
  editApi: Pick<IOGridApi<T>, 'getCellValue' | 'setCellValue' | 'insertRows' | 'deleteRows' | 'insertColumn' | 'deleteColumn'>;
}

/**
 * Wires the imperative `IOGridApi` handle for useOGrid. Volatile state is read
 * through `useLatestRef` snapshots so the handle is recreated only when one of
 * its method sources changes identity — matching useOGrid's original behavior.
 */
export function useOGridImperativeHandle<T>(params: UseOGridImperativeHandleParams<T>): void {
  const {
    ref,
    isServerSide,
    columnOrder,
    onColumnOrderChange,
    commitSelection,
    sortingState,
    filtersState,
    dataFetchingState,
    setVisibleColumns,
    visibilityModel,
    setInternalColumnOrder,
    setColumnWidthOverrides,
    setPinnedOverrides,
    setInternalData,
    setInternalLoading,
    visibleColumns,
    effectiveColumnOrder,
    columnWidthOverrides,
    pinnedOverrides,
    effectiveSelectedRows,
    columns,
    getRowId,
    scrollToRowRef,
    viewSlot,
    editApi,
  } = params;
  const { getCellValue, setCellValue, insertRows, deleteRows, insertColumn, deleteColumn } = editApi;

  const visibleColumnsRef = useLatestRef(visibleColumns);
  const visibilityModelRef = useLatestRef(visibilityModel);
  const sortRef = useLatestRef(sortingState.sort);
  const sortModelRef = useLatestRef(sortingState.sortModel);
  const columnOrderRef = useLatestRef(effectiveColumnOrder);
  const columnWidthOverridesRef = useLatestRef(columnWidthOverrides);
  const pinnedOverridesRef = useLatestRef(pinnedOverrides);
  const filtersRef = useLatestRef(filtersState.filters);
  const effectiveSelectedRowsRef = useLatestRef(effectiveSelectedRows);
  // Sparse windowed rows use absolute indices; API row lists contain loaded records only.
  const loadedItems = dataFetchingState.windowed
    ? Object.values(dataFetchingState.windowed.loadedRows ?? dataFetchingState.displayItems)
    : dataFetchingState.displayItems;
  const displayItemsRef = useLatestRef(loadedItems);
  const allFilteredItemsRef = useLatestRef(dataFetchingState.allFilteredItems);
  const getRowIdRef = useLatestRef(getRowId);
  const columnsRef = useLatestRef(columns);
  // Depend on the member functions, not the state objects (new literals every render).
  const { setSort, setSortModel, resetSort } = sortingState;
  const { setFilters } = filtersState;
  const { refreshData } = dataFetchingState;

  useImperativeHandle(
    ref,
    () => ({
      setRowData: (d: T[]) => {
        if (!isServerSide) setInternalData(d);
      },
      setLoading: setInternalLoading,
      getColumnState: () => ({
        visibleColumns: Array.from(visibilityModelRef.current ? visibilityModelRef.current.getUserVisible() : visibleColumnsRef.current),
        columnVisibility: visibilityModelRef.current
          ? visibilityModelRef.current.getState()
          : columnVisibilityFromVisibleColumns(columnsRef.current, visibleColumnsRef.current),
        // `sort` alone describes a single level. An empty model says that nothing is sorted.
        ...(sortRef.current.field ? { sort: sortRef.current } : {}),
        ...(sortModelRef.current.length === 1 ? {} : { sortModel: sortModelRef.current }),
        // Empty parts are there too, so that applying the state clears what was set since.
        columnOrder: columnOrderRef.current ?? columnsRef.current.map((c) => c.columnId),
        columnWidths: columnWidthOverridesRef.current,
        filters: filtersRef.current,
        pinnedColumns: pinnedOverridesRef.current,
      }),
      applyColumnState: (state: Partial<import('../types').IGridColumnState>) => {
        const visibilityModel = visibilityModelRef.current;
        if (state.columnVisibility) {
          if (visibilityModel) visibilityModel.setState(state.columnVisibility);
          else setVisibleColumns(resolveColumnVisibility(columnsRef.current, state.columnVisibility));
        } else if (state.visibleColumns) {
          if (visibilityModel) visibilityModel.setState(columnVisibilityFromVisibleColumns(columnsRef.current, state.visibleColumns));
          else setVisibleColumns(new Set(state.visibleColumns));
        }
        if (state.sortModel) setSortModel(state.sortModel);
        else if (state.sort) setSort(state.sort);
        if (state.columnOrder) {
          if (columnOrder === undefined) setInternalColumnOrder(state.columnOrder);
          onColumnOrderChange?.(state.columnOrder);
        }
        if (state.columnWidths) setColumnWidthOverrides(state.columnWidths);
        if (state.filters) setFilters(state.filters);
        if (state.pinnedColumns) setPinnedOverrides(state.pinnedColumns);
      },
      setFilterModel: setFilters,
      getSelectedRows: () => Array.from(effectiveSelectedRowsRef.current),
      setSelectedRows: (rowIds: RowId[]) => commitSelection(rowIds),
      selectAll: () => {
        // Client-side: every filtered row across pages. Server-side only has the loaded page.
        const items = allFilteredItemsRef.current.length > 0 ? allFilteredItemsRef.current : displayItemsRef.current;
        commitSelection(items.map((item) => getRowIdRef.current(item)), items);
      },
      deselectAll: () => commitSelection([]),
      clearFilters: () => setFilters({}),
      clearSort: resetSort,
      resetGridState: (options?: { keepSelection?: boolean }) => {
        setFilters({});
        resetSort();
        if (!options?.keepSelection) commitSelection([]);
      },
      getDisplayedRows: () => displayItemsRef.current,
      refreshData: () => {
        if (isServerSide) refreshData();
      },
      getColumnOrder: () => columnOrderRef.current ?? columnsRef.current.map((c) => c.columnId),
      setColumnOrder: (order: string[]) => {
        if (columnOrder === undefined) setInternalColumnOrder(order);
        onColumnOrderChange?.(order);
      },
      scrollToRow: (index, options) => scrollToRowRef.current?.(index, options),
      getCellSelection: () => viewSlot.handle?.getCellSelection() ?? null,
      setCellSelection: (cells, options) => viewSlot.handle?.setCellSelection(cells, options) ?? false,
      getView: () => viewSlot.handle?.getView() ?? viewSlot.view ?? { selection: null, scrollTop: 0, scrollLeft: 0, hasFocus: false },
      setView: (view) => {
        if (viewSlot.handle) viewSlot.handle.setView(view);
        else viewSlot.view = view;
      },
      getCellValue,
      setCellValue,
      insertRows,
      deleteRows,
      insertColumn,
      deleteColumn,
    }),
    [
      isServerSide, setVisibleColumns, setSort, setSortModel, resetSort, setFilters,
      columnOrder, onColumnOrderChange, commitSelection, refreshData,
      columnOrderRef, columnWidthOverridesRef, columnsRef, displayItemsRef, allFilteredItemsRef,
      effectiveSelectedRowsRef, filtersRef, getRowIdRef, pinnedOverridesRef,
      sortRef, sortModelRef, visibleColumnsRef, visibilityModelRef,
      // Stable useState setters (passed as params, so listed explicitly to satisfy
      // exhaustive-deps); their identity never changes, so recreation frequency is
      // unchanged from the original inline handle.
      setInternalData, setInternalLoading, setInternalColumnOrder,
      setColumnWidthOverrides, setPinnedOverrides,
      scrollToRowRef, viewSlot,
      getCellValue, setCellValue, insertRows, deleteRows, insertColumn, deleteColumn,
    ]
  );
}
