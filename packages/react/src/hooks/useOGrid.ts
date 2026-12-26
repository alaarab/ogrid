import type * as React from 'react';
import { useMemo, useCallback, useLayoutEffect, useState, useRef } from 'react';

import { getCellValue, flattenColumns } from '../utils';
import { useOGridPagination } from './useOGridPagination';
import { useOGridSorting } from './useOGridSorting';
import { listFilterOptions, useOGridFilters } from './useOGridFilters';
import { useOGridDataFetching } from './useOGridDataFetching';
import { useOGridColumnVisibility } from './useOGridColumnVisibility';
import { useOGridColumnVisibilityModel } from './useOGridColumnVisibilityModel';
import { useOGridColumnLayout } from './useOGridColumnLayout';
import { useOGridRowSelection } from './useOGridRowSelection';
import { useOGridImperativeHandle } from './useOGridImperativeHandle';
import { useOGridCallbacks, useStableOptionalCallback } from './useOGridCallbacks';
import { useColumnValidation, useRowIdValidation } from './useOGridValidation';
import { useFilteredSheetRows } from './useFilteredSheetRows';
import { useOGridSheetState } from './useOGridSheetState';
import { useOGridPageClamp } from './useOGridPageClamp';
import { useOGridSideBar } from './useOGridSideBar';
import { useOGridSheetCoordinates } from './useOGridSheetCoordinates';
import { useOGridFormulas } from './useOGridFormulas';
import { useConditionalFormatting } from './useConditionalFormatting';
import { useOGridChrome } from './useOGridChrome';
import { useOGridQuickFilter } from './useOGridQuickFilter';
import type { InsertPlace } from './rowOrderSnapshot';
import { useOGridStructureEdits } from './useOGridStructureEdits';
import { useOGridCellApi } from './useOGridCellApi';
import { useOGridNameBox } from './useOGridNameBox';
import { useOGridHiddenRows } from './useOGridHiddenRows';
import { useOGridFreeze } from './useOGridFreeze';
import { useLatestRef } from './useLatestRef';
import { useValidationRules } from './useValidationRules';
import { useOGridCellNotes } from './useOGridCellNotes';
import { useOGridFullScreen } from './useOGridFullScreen';
import { useSortFilterColumns, QUICK_FILTER_FIELDS } from './useSortFilterColumns';
import {
  buildStatusBarConfig,
  isFullyVirtualized,
  resolveColumnChooserPlacement,
  resolveDefaultSortField,
  resolvePageClampTarget,
  resolveSelectionKnownItems,
  resolveSpreadsheetChrome,
} from './ogridDerivations';
import type { IColumnDef as ICoreColumnDef } from '@alaarab/ogrid-core';
import type { IOGridProps, IOGridDataGridProps, IGridViewSlot, IOGridApi, IGridEditBridge, IGridHidingActions, IGridMenusConfig } from '../types';
import type { UseOGridColumnChooser, UseOGridFilters, UseOGridPagination, UseOGridResult } from './useOGrid.types';

export type {
  ColumnChooserPlacement,
  UseOGridPagination,
  UseOGridColumnChooser,
  UseOGridLayout,
  UseOGridFilters,
  UseOGridResult,
} from './useOGrid.types';

const DEFAULT_PAGE_SIZE = 25;
const EMPTY_LOADING_OPTIONS: Record<string, boolean> = {};

/**
 * Top-level orchestration hook for OGrid: manages pagination, sorting, filtering, column visibility, and sidebar.
 * Delegates to focused sub-hooks for each concern.
 * @param props - All OGrid props (columns, data, callbacks, feature flags).
 * @param ref - Forwarded ref for imperative API (refresh, export, applyColumnState).
 * @returns Grouped props for DataGridTable, pagination controls, column chooser, layout, and filters.
 */
export function useOGrid<T>(
  props: IOGridProps<T>,
  ref: React.Ref<IOGridApi<T>>
): UseOGridResult<T> {
  const {
    columns: columnsProp, data, dataSource, dataSourceKey,
    page: controlledPage, pageSize: controlledPageSize, sort: controlledSort, sortModel: controlledSortModel,
    filters: controlledFilters,
    visibleColumns: controlledVisibleColumns, isLoading: controlledLoading, selectedRows, columnOrder,
    defaultPageSize = DEFAULT_PAGE_SIZE, defaultSortBy, defaultSortDirection = 'asc', defaultSortModel,
    emptyState, entityLabelPlural = 'items', layoutMode = 'fill', suppressHorizontalScroll,
    editable, cellSelection, onCellSelectionChange, canUndo, canRedo, rowSelection = 'none', statusBar, pageSizeOptions,
    stickyHeader, columnReorder, responsiveColumns, virtualScroll, rowHeight, density = 'normal',
    mergedCells, frozenRows, findReplace,
    defaultFrozenRows, onFrozenRowsChange, frozenColumns, defaultFrozenColumns, onFrozenColumnsChange, allowFreeze,
    rowDragging, rangeMove, cellDrop,
    'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy,
    rowResize, rowHeights,
  } = props;
  const onRowResized = useStableOptionalCallback(props.onRowResized);
  const onRowOrderChange = useStableOptionalCallback(props.onRowOrderChange);
  const onCellDrop = useStableOptionalCallback(props.onCellDrop);

  // Inline consumer callbacks are stabilized so they don't cause cascading re-renders.
  const { getRowId, editVersionRef, onColumnOrderChange, onCellValueChanged, onUndo, onRedo, onClipboardError } =
    useOGridCallbacks(props);

  // --- Derived column state ---
  const columnChooserPlacement = resolveColumnChooserPlacement(props.columnChooser);
  const columns = useMemo(() => flattenColumns(columnsProp), [columnsProp]);
  // Same rows-affecting fields as `columns`, but stable across inline `columns` props.
  const sortFilterColumns = useSortFilterColumns(columns);
  const isServerSide = dataSource != null;
  const fullyVirtualized = isFullyVirtualized(isServerSide, virtualScroll);
  useColumnValidation(columns);
  const defaultSortField = resolveDefaultSortField(defaultSortBy, columns);

  // --- Internal data state (for imperative setRowData/setLoading API) ---
  const [internalData, setInternalData] = useState<T[]>([]);
  const [internalLoading, setInternalLoading] = useState(false);
  const displayData = data ?? internalData;
  const displayLoading = controlledLoading ?? internalLoading;

  // Rows are sorted and filtered while rendering and formulas calculated after
  // it, so rows that a render sorted by old results are sorted once more.
  const formulaSort = useRef<((item: T, column: ICoreColumnDef<T>) => unknown) | null>(null);
  const sortedInRender = useRef<'no' | 'maybe' | 'yes'>('no');
  // Not again after 'yes': StrictMode renders twice, and sorts only the first time.
  if (sortedInRender.current === 'no') sortedInRender.current = 'maybe';
  const [formulaSortVersion, setFormulaSortVersion] = useState(0);
  const onSortedFormulaRecalc = useCallback((result: import('@alaarab/ogrid-core').IRecalcResult) => {
    if (sortedInRender.current === 'yes') setFormulaSortVersion((version) => version + 1);
    sortedInRender.current = 'no';
    props.onFormulaRecalc?.(result);
  }, [props.onFormulaRecalc]);

  // --- Sub-hooks ---
  const paginationState = useOGridPagination({
    controlledPage, controlledPageSize, defaultPageSize,
    onPageChange: props.onPageChange, onPageSizeChange: props.onPageSizeChange,
  });
  const { page, pageSize, setPage } = paginationState;
  const sortingState = useOGridSorting({
    controlledSort, controlledSortModel, defaultSortField, defaultSortDirection, defaultSortModel, columns,
    onSortChange: props.onSortChange, onSortModelChange: props.onSortModelChange, setPage,
  });
  const filtersState = useOGridFilters({
    controlledFilters, onFiltersChange: props.onFiltersChange, setPage,
    columns: sortFilterColumns, dataSource, dataSourceKey,
  });
  const hiddenRows = useOGridHiddenRows({
    controlledHiddenRowIds: props.hiddenRowIds,
    defaultHiddenRowIds: props.defaultHiddenRowIds,
    onHiddenRowIdsChange: props.onHiddenRowIdsChange,
  });
  const visibilityModel = useOGridColumnVisibilityModel({
    columns,
    columnVisibility: props.columnVisibility,
    defaultColumnVisibility: props.defaultColumnVisibility,
    onColumnVisibilityChange: props.onColumnVisibilityChange,
    onVisibleColumnsChange: props.onVisibleColumnsChange,
    hideToFit: !!responsiveColumns,
  });
  const visibility = useOGridColumnVisibility({
    columns,
    controlledVisibleColumns: visibilityModel ? visibilityModel.displayed : controlledVisibleColumns,
    onVisibleColumnsChange: visibilityModel ? visibilityModel.onDisplayedChange : props.onVisibleColumnsChange,
  });
  const { visibleColumns, setVisibleColumns, handleVisibilityChange } = visibility;
  // --- Quick filter (search box over the visible columns) ---
  const quickFilterState = useOGridQuickFilter({
    controlled: props.quickFilter, defaultValue: props.defaultQuickFilter,
    onChange: useStableOptionalCallback(props.onQuickFilterChange), setPage,
  });
  // A new function re-filters (like a useMemo dependency), so a changed getter
  // is never stale; memoize it to avoid re-filtering on every render.
  const quickFilterTextGetter = props.getQuickFilterText;
  // Both quick searches and column text filters also match the displayed text.
  const searchColumns = useSortFilterColumns(columns, QUICK_FILTER_FIELDS);
  const matchesText = Object.values(filtersState.stableFilters).some(filter => filter?.type === 'text' && filter.value.trim());
  const matchingColumns = matchesText ? searchColumns : sortFilterColumns;
  // biome-ignore lint/correctness/useExhaustiveDependencies: new columns are what makes the rows be sorted again
  const processingColumns = useMemo(() => !props.formulas ? matchingColumns : matchingColumns.map((column) => ({
    ...column,
    valueGetter: (item: T) => {
      if (sortedInRender.current === 'maybe') sortedInRender.current = 'yes';
      return formulaSort.current ? formulaSort.current(item, column) : getCellValue(item, column);
    },
  })), [matchingColumns, props.formulas, formulaSortVersion]);
  const quickFilterColumns = useMemo(() => {
    const processed = new Map(processingColumns.map((c) => [c.columnId, c]));
    return searchColumns
      .filter((c) => visibleColumns.has(c.columnId))
      .map((c) => {
        const p = processed.get(c.columnId);
        return p && p.valueGetter !== c.valueGetter ? { ...c, valueGetter: p.valueGetter } : c;
      });
  }, [searchColumns, processingColumns, visibleColumns]);
  const structureVersionRef = useRef(0);
  const insertPlaceRef = useRef<InsertPlace | 'resort' | null>(null);
  // Rows that came from outside, and not from an edit of rows in the grid.
  const rowsSeenRef = useRef({ data: displayData, structure: 0, sheet: props.activeSheet, version: 0 });
  if (rowsSeenRef.current.data !== displayData) {
    const { structure, sheet, version } = rowsSeenRef.current;
    const isOutside = structure === structureVersionRef.current && sheet === props.activeSheet;
    rowsSeenRef.current = { data: displayData, structure: structureVersionRef.current, sheet: props.activeSheet, version: isOutside ? version + 1 : version };
  }
  const rowsVersion = rowsSeenRef.current.version;
  const dataFetchingState = useOGridDataFetching({
    activeSheet: props.activeSheet,
    isServerSide, dataSource, dataSourceKey, displayData, getRowId, editVersionRef, structureVersionRef, insertPlaceRef, columns: processingColumns,
    stableFilters: filtersState.stableFilters, sort: sortingState.sort, sortModel: sortingState.sortModel,
    sortVersion: sortingState.sortVersion,
    page, pageSize, paginate: !fullyVirtualized,
    onError: props.onError, onFirstDataRendered: props.onFirstDataRendered, workerSort: props.workerSort,
    hiddenRowIds: hiddenRows.hiddenRowSet,
    quickFilter: quickFilterState.quickFilter, quickFilterColumns,
    getQuickFilterText: quickFilterTextGetter,
  });
  const { displayItems, windowed, displayTotalCount, sourceGeneration, requestKey, displayedPage, staleServerRows } = dataFetchingState;
  // A windowed (lazy) source virtual-scrolls all rows: no pages, no pager.
  const isWindowed = windowed != null;
  useRowIdValidation(displayItems, getRowId);

  const selection = useOGridRowSelection({
    sourceGeneration, activeSheet: props.activeSheet, controlledSelectedRows: selectedRows,
    onSelectionChange: props.onSelectionChange,
    getRowId,
    knownItems: resolveSelectionKnownItems(isServerSide, windowed?.loadedRows, displayItems, displayData),
    hasAllItems: !isServerSide,
  });
  const { effectiveSelectedRows, handleSelectionChange } = selection;
  const columnLayout = useOGridColumnLayout({
    columnsProp, controlledColumnOrder: columnOrder, onColumnOrderChange,
    onColumnResized: props.onColumnResized, onColumnPinned: props.onColumnPinned,
  });
  const {
    effectiveColumnOrder, columnWidthOverrides, pinnedOverrides,
    handleColumnOrderChange, handleColumnResized, handleColumnPinned,
  } = columnLayout;

  // --- Frozen panes (allowFreeze) ---
  // Counts are sheet-scoped here; the shared table layout resolves column pins.
  const freeze = useOGridFreeze({
    allowFreeze, frozenRows, defaultFrozenRows, onFrozenRowsChange,
    frozenColumns, defaultFrozenColumns, onFrozenColumnsChange,
  });

  // --- Per-sheet UI state (captured on leave, restored on return) ---
  useOGridSheetState(props, {
    visibleColumns, sort: sortingState.sort, sortModel: sortingState.sortModel, filters: filtersState.filters, page,
    sourceGeneration, selectedRows: selection.heldSelectedRows, columnOrder: effectiveColumnOrder,
    columnWidths: columnWidthOverrides, pinned: pinnedOverrides, hiddenRowIds: hiddenRows.hiddenRowIds,
    frozenRows: freeze.frozenRows, frozenColumns: freeze.frozenColumns, columnVisibility: visibilityModel?.state,
  }, defaultSortField, defaultSortDirection, {
    visibility, sorting: sortingState, filters: filtersState, pagination: paginationState, selection, columnLayout, hiddenRows, freeze, visibilityModel,
  });

  // --- Hide/unhide from the menus and gap markers (allowHiding) ---
  const { allowHiding } = props;
  const visibleColumnsRef = useLatestRef(visibleColumns);
  const { hideRows, unhideRows } = hiddenRows;
  const { hiddenRowGaps } = dataFetchingState;
  const hidingActions = useMemo<IGridHidingActions | undefined>(() => {
    if (!allowHiding) return undefined;
    return {
      hideColumns: (columnIds) => {
        const drop = new Set(columnIds);
        const next = new Set([...visibleColumnsRef.current].filter((id) => !drop.has(id)));
        // Like Excel, the last visible column can't be hidden.
        if (next.size > 0 && next.size !== visibleColumnsRef.current.size) setVisibleColumns(next);
      },
      unhideColumns: (columnIds) => {
        const next = new Set(visibleColumnsRef.current);
        for (const id of columnIds) next.add(id);
        if (next.size !== visibleColumnsRef.current.size) setVisibleColumns(next);
      },
      // A windowed source streams rows by index, so it can't leave rows out.
      ...(isWindowed ? {} : { hideRows, unhideRows, hiddenRowGaps: hiddenRowGaps ?? undefined }),
    };
  }, [allowHiding, visibleColumnsRef, setVisibleColumns, isWindowed, hideRows, unhideRows, hiddenRowGaps]);

  useOGridPageClamp(
    resolvePageClampTarget(page, pageSize, displayTotalCount, controlledPage !== undefined, fullyVirtualized || isWindowed),
    setPage,
  );

  // --- Status bar ---
  const selectedCount = effectiveSelectedRows.size;
  const statusBarConfig = useMemo(
    () => buildStatusBarConfig(statusBar, isServerSide, displayData.length, displayTotalCount, filtersState.hasActiveFilters, selectedCount),
    [statusBar, isServerSide, displayData.length, displayTotalCount, filtersState.hasActiveFilters, selectedCount]
  );

  // --- Sheet coordinates and formulas ---
  const chrome = resolveSpreadsheetChrome(props);
  const { showRowNumbers: showRowNumbersResolved, showColumnLetters: showColumnLettersResolved, showNameBox } = chrome;
  const showActiveCellChange = chrome.reportActiveCell;
  const rowsAbove = Math.max(0, Math.trunc(props.firstRowNumber ?? 1) - 1);
  const { sheetItems, sheetRowById, formulaRowMap, preservedRowOrder } = useOGridSheetCoordinates(
    chrome.spreadsheetMode || rowsAbove > 0, isServerSide, displayData, dataFetchingState, displayedPage ?? paginationState, getRowId, !!rowDragging, rowsAbove, props.activeSheet,
  );
  const { allFilteredItems } = dataFetchingState;
  const getRowsBelow = useMemo(() => isWindowed || fullyVirtualized || pageSize === 'all' ? undefined : (count: number) => {
    if (!isServerSide) {
      const last = displayItems[displayItems.length - 1];
      const next = last === undefined ? 0 : allFilteredItems.indexOf(last) + 1;
      return allFilteredItems.slice(next, next + count);
    }
    const left = displayTotalCount - (page - 1) * pageSize - displayItems.length;
    return Array.from<undefined>({ length: Math.max(0, Math.min(count, left)) });
  }, [isWindowed, fullyVirtualized, isServerSide, displayItems, allFilteredItems, displayTotalCount, page, pageSize]);
  const nameBox = useOGridNameBox(props.namedRanges);
  const { hiddenRowSet } = hiddenRows;
  const isSheetRowFiltered = useFilteredSheetRows({
    enabled: !!props.formulas && !isServerSide && (filtersState.hasActiveFilters || !!quickFilterState.quickFilter),
    filters: [filtersState.stableFilters, quickFilterState.quickFilter, props.activeSheet],
    sheetItems, shownRows: dataFetchingState.allFilteredItems, hiddenRowIds: hiddenRowSet, getRowId,
  });
  const isSheetRowHidden = useMemo(() => {
    if (!hiddenRowSet || !props.formulas) return isSheetRowFiltered;
    return (row: number) => {
      const item = sheetItems[row];
      return item !== undefined && (hiddenRowSet.has(getRowId(item)) || isSheetRowFiltered?.(row) === true);
    };
  }, [hiddenRowSet, props.formulas, sheetItems, getRowId, isSheetRowFiltered]);
  const { dgFormulaProps, formulaBarEl, activeCellRef, onActiveCellChange, formulaEngine, formulasFollowData } =
    useOGridFormulas({ ...props, sourceGeneration, requestKey, onFormulaRecalc: onSortedFormulaRecalc }, sheetItems, columns, formulaRowMap, nameBox, isSheetRowHidden, isSheetRowFiltered, rowsAbove);
  const formulaRowById = props.formulas ? sheetRowById : null;
  const formulaColById = useMemo(() => new Map(columns.map(({ columnId }, col) => [columnId, col])), [columns]);
  // By id: the next render sorts with it first, and can have other columns by then.
  const valueWithFormulas = useCallback((item: T, column: ICoreColumnDef<T>): unknown => {
    const value = formulaEngine.getFormulaValue(formulaColById.get(column.columnId) ?? -1, formulaRowById?.get(getRowId(item)) ?? -1);
    return value === undefined ? getCellValue(item, column) : value;
  }, [formulaEngine, formulaColById, formulaRowById, getRowId]);
  formulaSort.current = valueWithFormulas;
  // Rows were sorted by blanks as long as formulas had no results.
  const isLoadingFormulas = formulaEngine.isLoading === true;
  const wasLoadingFormulas = useRef(isLoadingFormulas);
  useLayoutEffect(() => {
    if (wasLoadingFormulas.current && !isLoadingFormulas) setFormulaSortVersion((version) => version + 1);
    wasLoadingFormulas.current = isLoadingFormulas;
  }, [isLoadingFormulas]);
  const isFirstCommit = useRef(true);
  useLayoutEffect(() => {
    // A host's engine has its results already, and the first render could not use them.
    if (isFirstCommit.current && props.formulaEngine && sortedInRender.current === 'yes') setFormulaSortVersion((version) => version + 1);
    isFirstCommit.current = false;
    sortedInRender.current = 'no';
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: formulaVersion changes when the results of formulas do
  const filterOptions = useMemo(() => listFilterOptions(
    formulaRowById ? sortFilterColumns.map((column) => ({ ...column, valueGetter: (item: T) => valueWithFormulas(item, column) })) : sortFilterColumns,
    displayData, filtersState.serverFilterOptions,
  ), [sortFilterColumns, displayData, filtersState.serverFilterOptions, formulaRowById, valueWithFormulas, dgFormulaProps.formulaVersion]);
  const { sideBarProps, columnChooserColumns } = useOGridSideBar(props.sideBar, columns, visibility, filtersState, filterOptions);
  // Stats cover hidden rows too (Excel semantics); hidden rows are simply not painted.
  const conditionalFormat = useConditionalFormatting({
    rules: props.conditionalFormats, items: sheetItems, columns, formulaEngine, formulaVersion: dgFormulaProps.formulaVersion,
  });

  const validationRules = useValidationRules(props.dataValidations, props.onDataValidationsChange, props.activeSheet);
  // Without rules nothing reads the context; leaving it undefined keeps the
  // validator (and so the cell renderer and every memoized row) stable across data edits.
  const validationOn = validationRules.rules.length > 0 || !!props.allowValidationEditing;
  // biome-ignore lint/correctness/useExhaustiveDependencies: recalculation changes the values used by validation and invalid-data circles
  const validationContext = useMemo(() => !validationOn ? undefined : ({
    items: sheetItems, columns, namedRanges: props.namedRanges,
    resolveSource: props.validationSourceResolver, isLoading: formulaEngine.isLoading,
    getValue: (col: number, row: number, sheet?: string): unknown => {
      if (sheet) return props.sheets?.[sheet]?.getCellValue(col, row);
      const item = sheetItems[row], column = columns[col];
      if (formulaEngine.enabled && (formulaEngine.hasFormula(col, row) || formulaEngine.getSpillRange(col, row))) return formulaEngine.getFormulaValue(col, row);
      return item !== undefined && column ? (column.valueGetter ? column.valueGetter(item) : (item as Record<string, unknown>)[column.columnId]) : undefined;
    },
    evaluateFormula: formulaEngine.enabled ? (formula: string, anchor: { col: number; row: number }, cell: { col: number; row: number }, proposed?: { value?: unknown; changes?: readonly { col: number; row: number; value: unknown }[] }) =>
      formulaEngine.createDetachedEvaluator({ preserveArrays: true, sheet: dgFormulaProps.sheetName, changes: proposed?.changes, proposed: proposed && 'value' in proposed ? { ...cell, value: proposed.value } : undefined })?.(formula, anchor, cell) : undefined,
  }), [validationOn, sheetItems, columns, props.namedRanges, props.sheets, props.validationSourceResolver, dgFormulaProps.sheetName, formulaEngine, dgFormulaProps.formulaVersion]);

  // --- Cell API and structure edits (through the table's edit path and undo history) ---
  const gridEditBridgeRef = useRef<IGridEditBridge<T> | null>(null);
  const cellApi = useOGridCellApi({ sheetItems, columns, getRowId, formulaEngine, bridgeRef: gridEditBridgeRef });
  const structure = useOGridStructureEdits({
    props, isServerSide, displayData, setInternalData, getRowId, editVersionRef, structureVersionRef, insertPlaceRef,
    selection: { selectedRows: effectiveSelectedRows, commit: selection.commitSelection },
    columnOrder, effectiveColumnOrder, setInternalColumnOrder: columnLayout.setInternalColumnOrder, onColumnOrderChange,
    formulaEngine, formulasFollowData, validationRules, bridgeRef: gridEditBridgeRef, rowsAbove, preservedRowOrder,
    sortModel: sortingState.sortModel,
  });
  const { structureActions } = structure;
  const dgNoteProps = useOGridCellNotes(props);

  // --- Imperative handle (stabilized via refs to avoid invalidation on every state change) ---
  const scrollToRowRef = useRef<IOGridApi<T>['scrollToRow'] | null>(null);
  const [viewSlot] = useState<IGridViewSlot>(() => ({ handle: null, view: null }));
  useOGridImperativeHandle({
    ref, isServerSide, columnOrder, onColumnOrderChange, commitSelection: selection.commitSelection,
    sortingState, filtersState, dataFetchingState, setVisibleColumns, visibilityModel,
    setInternalColumnOrder: columnLayout.setInternalColumnOrder,
    setColumnWidthOverrides: columnLayout.setColumnWidthOverrides,
    setPinnedOverrides: columnLayout.setPinnedOverrides,
    setInternalData, setInternalLoading, visibleColumns, effectiveColumnOrder, columnWidthOverrides,
    pinnedOverrides, effectiveSelectedRows, columns, getRowId, scrollToRowRef, viewSlot,
    editApi: {
      getCellValue: cellApi.getCellValue, setCellValue: cellApi.setCellValue,
      insertRows: structure.insertRows, deleteRows: structure.deleteRows,
      insertColumn: structure.insertColumn, deleteColumn: structure.deleteColumn,
    },
  });

  // --- Assembly ---
  // dataGridProps is split into focused sub-memos so that changes in one
  // concern (e.g. sorting) don't invalidate memos for unrelated concerns.
  const { setFilters } = filtersState;
  const clearAllFilters = useCallback(() => setFilters({}), [setFilters]);
  const isLoadingResolved = (isServerSide && dataFetchingState.serverLoading) || dataFetchingState.workerPending || displayLoading;

  const dgFilterProps = useMemo(() => ({
    filters: filtersState.filters,
    onFilterChange: filtersState.handleFilterChange,
    filterOptions,
    loadingFilterOptions: dataSource?.fetchFilterOptions ? filtersState.loadingFilterOptions : EMPTY_LOADING_OPTIONS,
    peopleSearch: dataSource?.searchPeople,
    getUserByEmail: dataSource?.getUserByEmail,
  }), [filtersState.filters, filtersState.handleFilterChange, filterOptions, dataSource, filtersState.loadingFilterOptions]);

  const dgEmptyState = useMemo(() => ({
    hasActiveFilters: filtersState.hasActiveFilters,
    onClearAll: clearAllFilters,
    message: emptyState?.message,
    render: emptyState?.render,
  }), [filtersState.hasActiveFilters, clearAllFilters, emptyState]);

  // Find & Replace searches every filtered row; a paginated client-side grid
  // only displays one page, so it gets the full list and a page setter. With
  // formulas the search stays on the displayed rows (formula cells are
  // addressed through the displayed-row map).
  const findRows = findReplace && !isServerSide && !isWindowed && !fullyVirtualized && pageSize !== 'all' && !props.formulas
    ? dataFetchingState.allFilteredItems
    : undefined;

  const fullScreenState = useOGridFullScreen(props.isFullScreen, props.onFullScreenChange);
  const { headerMenu, headerMenuItems, columnMenuItems, fullScreenShortcut } = props;
  const fullScreenReachable = !!props.fullScreen || !!headerMenu || props.isFullScreen !== undefined;
  const chooserEnabled = props.columnChooser !== false;
  const onColumnsResetRef = useLatestRef(props.onColumnsReset);
  const { setColumnWidthOverrides } = columnLayout;
  const resetColumns = useCallback(() => {
    if (visibilityModel) {
      visibilityModel.setState({ hidden: [], shown: [] });
    } else {
      const defaults = columns.filter((c) => c.defaultVisible !== false).map((c) => c.columnId);
      setVisibleColumns(new Set(defaults.length > 0 ? defaults : columns.map((c) => c.columnId)));
    }
    handleColumnOrderChange(columns.map((c) => c.columnId));
    setColumnWidthOverrides({});
    onColumnsResetRef.current?.();
  }, [visibilityModel, columns, setVisibleColumns, handleColumnOrderChange, setColumnWidthOverrides, onColumnsResetRef]);
  const gridMenus = useMemo<IGridMenusConfig>(() => ({
    corner: !!headerMenu,
    cornerItems: headerMenuItems,
    columnItems: columnMenuItems,
    columnChooser: chooserEnabled ? {
      columns: columnChooserColumns,
      visibleColumns,
      onVisibilityChange: handleVisibilityChange,
      onSetVisibleColumns: setVisibleColumns,
    } : null,
    fullScreen: fullScreenReachable
      ? { isFullScreen: fullScreenState.isFullScreen, setFullScreen: fullScreenState.setFullScreen }
      : null,
    fullScreenShortcut: fullScreenReachable && fullScreenShortcut !== false ? (fullScreenShortcut ?? 'f') : null,
    resetColumns,
  }), [
    resetColumns,
    headerMenu, headerMenuItems, columnMenuItems, chooserEnabled, columnChooserColumns, visibleColumns,
    handleVisibilityChange, setVisibleColumns, fullScreenReachable, fullScreenState.isFullScreen,
    fullScreenState.setFullScreen, fullScreenShortcut,
  ]);

  const dataGridProps = useMemo<IOGridDataGridProps<T>>(() => ({
    scrollToRowRef, viewSlot, items: displayItems, windowed, getRowsBelow, columns: columnsProp, getRowId,
    clipboardRows: mergedCells?.length && getRowsBelow && !isServerSide ? allFilteredItems : undefined,
    sortBy: sortingState.sort.field, sortDirection: sortingState.sort.direction, sortModel: sortingState.sortModel,
    onColumnSort: sortingState.handleSort,
    visibleColumns, columnOrder: effectiveColumnOrder, onColumnOrderChange: handleColumnOrderChange,
    onColumnResized: handleColumnResized, onColumnPinned: handleColumnPinned,
    pinnedColumns: pinnedOverrides, initialColumnWidths: columnWidthOverrides,
    editable, cellSelection, onCellSelectionChange, onCellValueChanged, onUndo, onRedo, canUndo, canRedo, onClipboardError,
    rowSelection, selectedRows: effectiveSelectedRows, onSelectionChange: handleSelectionChange,
    showRowNumbers: showRowNumbersResolved, showColumnLetters: showColumnLettersResolved, showNameBox,
    onActiveCellChange: showActiveCellChange ? onActiveCellChange : undefined,
    // A windowed source scrolls every row in one viewport: no page offset.
    currentPage: isWindowed ? 1 : page, pageSize, totalCount: displayTotalCount,
    statusBar: statusBarConfig, isLoading: isLoadingResolved,
    ...dgFilterProps, quickFilterText: quickFilterState.quickFilter,
    layoutMode, suppressHorizontalScroll, stickyHeader: stickyHeader ?? true, columnReorder, responsiveColumns,
    onFitHiddenColumnsChange: visibilityModel?.onFitHiddenColumnsChange,
    virtualScroll, rowHeight, density, 'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy, 'aria-describedby': props['aria-describedby'], announcements: props.announcements,
    mergedCells, frozenRows: freeze.frozenRows, frozenColumns: freeze.frozenColumns, conditionalFormat,
    dataValidations: validationRules.rules, onDataValidationsChange: validationRules.change,
    allowValidationEditing: props.allowValidationEditing, circleInvalidData: props.circleInvalidData,
    onValidationFail: props.onValidationFail, validationContext,
    rowResize, rowHeights, onRowResized, structureActions, gridEditBridgeRef, hidingActions,
    freezeActions: freeze.freezeActions, gridMenus,
    rowDragging, onRowOrderChange, rangeMove, cellDrop, onCellDrop,
    rowOrderRows: rowDragging && !isServerSide ? displayData : undefined, preservedRowOrder,
    findReplace, findRows, onFindPageChange: findRows ? setPage : undefined,
    cellNavigatorRef: nameBox.cellNavigatorRef, sheetKey: props.activeSheet, sourceGeneration, requestKey, rowsVersion,
    ...dgNoteProps,
    emptyState: dgEmptyState,
    ...dgFormulaProps,
    // Keep selection, navigation and copy available while the old page is shown.
    ...(staleServerRows && {
      staleServerRows, editable: false, onCellValueChanged: undefined, setFormula: undefined,
      gridEditBridgeRef: undefined, canUndo: false, canRedo: false, onUndo: () => {}, onRedo: () => {},
    }),
  }), [
    displayItems, windowed, getRowsBelow, allFilteredItems, columnsProp, getRowId, displayData, isServerSide, staleServerRows,
    sortingState.sort.field, sortingState.sort.direction, sortingState.sortModel, sortingState.handleSort,
    visibleColumns, effectiveColumnOrder, handleColumnOrderChange, handleColumnResized,
    handleColumnPinned, columnWidthOverrides,
    editable, cellSelection, onCellSelectionChange, onCellValueChanged, onUndo, onRedo, canUndo, canRedo, onClipboardError,
    rowSelection, effectiveSelectedRows, handleSelectionChange,
    showRowNumbersResolved, showColumnLettersResolved, showNameBox, showActiveCellChange, onActiveCellChange,
    isWindowed, page, pageSize, displayTotalCount, statusBarConfig,
    isLoadingResolved, dgFilterProps, quickFilterState.quickFilter,
    layoutMode, suppressHorizontalScroll, stickyHeader, columnReorder, responsiveColumns, visibilityModel?.onFitHiddenColumnsChange, virtualScroll,
    rowHeight, density, ariaLabel, ariaLabelledBy, props['aria-describedby'], props.announcements, mergedCells, conditionalFormat,
    rowResize, rowHeights, onRowResized, structureActions, hidingActions, dgNoteProps,
    freeze.frozenRows, freeze.frozenColumns, freeze.freezeActions, gridMenus, pinnedOverrides,
    rowDragging, onRowOrderChange, rangeMove, cellDrop, onCellDrop, preservedRowOrder,
    validationRules.rules, validationRules.change, props.allowValidationEditing, props.circleInvalidData, props.onValidationFail, validationContext,
    findReplace, findRows, setPage,
    nameBox.cellNavigatorRef, dgEmptyState, dgFormulaProps, props.activeSheet, sourceGeneration, requestKey, rowsVersion, viewSlot,
  ]);

  const pagination = useMemo<UseOGridPagination>(() => ({
    page, pageSize, displayTotalCount, setPage, setPageSize: paginationState.setPageSize,
    pageSizeOptions, entityLabelPlural, hidden: fullyVirtualized || isWindowed,
  }), [page, pageSize, displayTotalCount, setPage, paginationState.setPageSize, pageSizeOptions, entityLabelPlural, fullyVirtualized, isWindowed]);

  // The corner menu carries Columns, so it replaces the toolbar chooser unless the app asks for both.
  const toolbarChooserPlacement = props.headerMenu && props.columnChooser === undefined ? 'none' : columnChooserPlacement;
  const columnChooser = useMemo<UseOGridColumnChooser>(() => ({
    columns: columnChooserColumns,
    visibleColumns,
    onVisibilityChange: handleVisibilityChange,
    onSetVisibleColumns: setVisibleColumns,
    placement: toolbarChooserPlacement,
  }), [columnChooserColumns, visibleColumns, handleVisibilityChange, setVisibleColumns, toolbarChooserPlacement]);

  const { isFullScreen, setFullScreen } = fullScreenState;
  const layout = useOGridChrome(
    { ...props, isFullScreen, onFullScreenChange: setFullScreen },
    showNameBox, activeCellRef, sideBarProps, formulaBarEl, nameBox, quickFilterState,
  );

  const filtersResult = useMemo<UseOGridFilters>(() => ({
    hasActiveFilters: filtersState.hasActiveFilters,
    setFilters: filtersState.setFilters,
  }), [filtersState.hasActiveFilters, filtersState.setFilters]);

  return { dataGridProps, pagination, columnChooser, layout, filters: filtersResult };
}
