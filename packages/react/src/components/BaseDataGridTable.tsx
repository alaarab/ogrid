import * as React from 'react';
import { createPortal } from 'react-dom';
import { isColumnEditable, replaceDataValidationRange, ROW_NUMBER_COLUMN_ID, ROW_NUMBER_COLUMN_WIDTH } from '@alaarab/ogrid-core';
import { useDataGridTableOrchestration } from '../hooks/useDataGridTableOrchestration';
import { useColumnMeta } from '../hooks/useColumnMeta';
import { useRenderCellContent } from '../hooks/useRenderCellContent';
import { usePortalTheme } from '../hooks/usePortalTheme';
import { useGridCellFocus } from '../hooks/useGridCellFocus';
import { useGridView } from '../hooks/useGridView';
import { useFrozenRowOffsets } from '../hooks/useFrozenRowOffsets';
import { useGridAnnouncer, useGridStateAnnouncements } from '../hooks/useGridAnnouncements';
import { useStructureContextMenu } from '../hooks/useStructureContextMenu';
import { useHidingContextMenu } from '../hooks/useHidingContextMenu';
import { useFreezeContextMenu } from '../hooks/useFreezeContextMenu';
import { useCellNotes } from '../hooks/useCellNotes';
import { useInstanceId } from '../hooks/useInstanceId';
import { useLatestRef } from '../hooks/useLatestRef';
import type { useGridDragDrop, UseGridDragDropParams, UseGridDragDropResult } from '../hooks/useGridDragDrop';
import { CellErrorBoundary } from './CellErrorBoundary';
import { ValidationDialogBoundary } from './ValidationDialogBoundary';
import { CellNotePopover } from './CellNotePopover';
import { getColumnHeaderMenuProps } from '../hooks/useColumnHeaderMenuState';
import {
  GRID_ROOT_STYLE,
  GRID_ROOT_VIRTUAL_SCROLL_STYLE,
  NOOP,
} from '../constants/domHelpers';
import { MarchingAntsOverlay } from './MarchingAntsOverlay';
import { FormulaRefOverlay } from './FormulaRefOverlay';
import { BaseTableHeader } from './BaseTableHeader';
import { BaseTableBody } from './BaseTableBody';
import { HeaderCornerMenu, buildColumnsMenuItem, buildFullScreenMenuItem } from './HeaderCornerMenu';
import { resolveGridMenuItems } from '../types/gridMenuTypes';
import type { IGridMenuItem } from '../types/gridMenuTypes';
import { isPlainShortcut, matchesShortcut } from '../utils/keyboardShortcut';
import { getOverlayContainer } from '../utils/overlayContainer';
import type { IColumnDef, IOGridDataGridProps } from '../types';
import type { DataGridStyles, DataGridPrimitives } from './BaseDataGridTable.types';

// Public prop/contract types live in BaseDataGridTable.types.ts; re-exported
// here so existing imports keep working.
export type {
  DataGridStyles,
  DataGridPrimitives,
  RowCheckboxRenderProps,
  HeaderSelectAllRenderProps,
  BooleanCellRenderProps,
  PopoverEditorRenderProps,
  FindReplacePanelProps,
} from './BaseDataGridTable.types';

const VISUALLY_HIDDEN_STYLE: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
};

/** Floats the Find & Replace panel over the grid's top-right corner. */
const FIND_PANEL_HOST_STYLE: React.CSSProperties = {
  position: 'absolute',
  top: 4,
  right: 4,
  zIndex: 'var(--ogrid-z-find, 30)' as unknown as number,
  maxWidth: 'calc(100% - 8px)',
};

/**
 * Shared DataGridTable body. Adapters (`react-radix`, `react-fluent`) bind their
 * own UI primitives + scoped CSS module and re-export the memoized result.
 *
 * Both built-in kits set `primitives.useDelegatedCellHandlers`, so cells share
 * one set of stable interaction handlers instead of per-cell closures.
 */
export type BaseDataGridTableProps<T> = IOGridDataGridProps<T> & {
  styles: DataGridStyles;
  primitives: DataGridPrimitives;
};

const LazyDragDataGridTable = /* @__PURE__ */ React.lazy(() => import('./DragDataGridTable.js'));

function makeDragFallbackInert(element: HTMLDivElement | null): void {
  // Set the DOM attribute directly: React 17/18 do not support the inert prop.
  element?.setAttribute('inert', '');
}

/** Keep SSR rows visible, but accept input only after the drag-enabled table mounts. */
function DragTableFallback<T>(props: BaseDataGridTableProps<T>): React.ReactElement {
  return (
    <div ref={makeDragFallbackInert} aria-busy="true" style={{ display: 'contents' }}>
      <BaseDataGridTableContent {...props} isLoading />
    </div>
  );
}

/** Mount the optional drag hooks only for opted-in grids. */
export function BaseDataGridTableInner<T>(props: BaseDataGridTableProps<T>): React.ReactElement {
  const [mounted, setMounted] = React.useState(false);
  const enabled = !!(props.rowDragging || props.rangeMove || props.cellDrop || props.onCellDrop);
  React.useEffect(() => { if (enabled) setMounted(true); }, [enabled]);
  if (mounted && enabled) {
    const DragTable = LazyDragDataGridTable as React.ComponentType<BaseDataGridTableProps<T> & { renderTable: typeof BaseDataGridTableContent<T> }>;
    return (
      <CellErrorBoundary resetKeys={[]} fallback={<BaseDataGridTableContent {...props} />}>
        <React.Suspense fallback={<DragTableFallback {...props} />}><DragTable {...props} renderTable={BaseDataGridTableContent} /></React.Suspense>
      </CellErrorBoundary>
    );
  }
  return enabled ? <DragTableFallback {...props} /> : <BaseDataGridTableContent {...props} />;
}

const IGNORE_DRAG = () => {};
const IGNORE_DRAG_KEY = () => false;
function useDisabledDragDrop<T>(params: UseGridDragDropParams<T>): UseGridDragDropResult<T> {
  return {
    orderedItems: params.items, isDraggingRow: false, isExternalDragOver: false,
    dropLine: null, rangeMoveHandle: null,
    handleRowDragStart: IGNORE_DRAG, handleRangeMoveDragStart: IGNORE_DRAG,
    handleKeyDown: IGNORE_DRAG_KEY,
    wrapperHandlers: { onDragOver: IGNORE_DRAG, onDragLeave: IGNORE_DRAG, onDrop: IGNORE_DRAG, onDragEnd: IGNORE_DRAG },
  };
}

/** Shared rendering; the optional feature component supplies its hook. */
export function BaseDataGridTableContent<T>(
  props: BaseDataGridTableProps<T> & { useDragDrop?: typeof useGridDragDrop }
): React.ReactElement {
  const { styles, primitives, useDragDrop = useDisabledDragDrop, ...gridProps } = props;
  const dragKeyDownRef = React.useRef<(e: React.KeyboardEvent) => boolean>(IGNORE_DRAG_KEY);
  const onRowReorderKeyDown = React.useCallback((e: React.KeyboardEvent) => dragKeyDownRef.current(e), []);
  const announcer = useGridAnnouncer<T>(gridProps as IOGridDataGridProps<T>);
  const o = useDataGridTableOrchestration({ props: { ...(gridProps as IOGridDataGridProps<T>), onCellValueChanged: announcer.onCellValueChanged }, onRowReorderKeyDown });

  const {
    wrapperRef, tableContainerRef, lastMouseShiftRef,
    interaction, pinning,
    getColumnWidth, isReorderDragging, dropIndicatorX,
    virtualScrollEnabled, virtualRowHeight, visibleRange, columnRange, onHorizontalScroll,
    items, windowed, getRowId, emptyState, rowSelection,
    isLoading, loadingMessage,
    ariaLabel, ariaLabelledBy, visibleColumns, columnOrder, density, rowHeight,
    rowNumberOffset, allowOverflowX, fitToContent,
    handleSingleRowClick, handlePasteVoid,
    visibleCols, totalColCount, hasCheckboxCol, hasRowNumbersCol, colOffset,
    containerWidth, minTableWidth, columnSizingOverrides, measuredColumnWidths,
    selectedRowIds, handleRowCheckboxChange,
    editingCell,
    selectionRange, hasCellSelection, handleGridKeyDown,
    handleCopy, handleCut, cutRange, copyRange, canUndo, canRedo, onUndo, onRedo, isDragging,
    menuPosition, closeContextMenu,
    statusBarConfig, showEmptyInGrid,
    headerMenu,
  } = o;

  const {
    TableEl,
    ColumnHeaderMenu, GridContextMenu, EmptyState, LoadingOverlay, DropIndicator, StatusBar,
    getContextMenuPortalTarget, FindReplacePanel,
  } = primitives;

  // Ctrl+F / Ctrl+H open Find & Replace; everything else goes to keyboard navigation.
  const { findReplace } = o;
  const findKeyDown = findReplace.handleKeyDown;

  // Pre-compute column styles and classNames via shared hook (avoids per-cell object creation)
  const columnMeta = useColumnMeta({
    visibleCols,
    getColumnWidth,
    columnSizingOverrides,
    measuredColumnWidths,
    pinnedColumns: pinning.pinnedColumns,
    leftOffsets: pinning.leftOffsets,
    rightOffsets: pinning.rightOffsets,
    pinnedColLeftClass: styles.pinnedColLeft ?? '',
    pinnedColRightClass: styles.pinnedColRight ?? '',
    addStickyPosition: primitives.addStickyPosition,
  });

  const context = o.validation.editKey;
  const [validationEditor, setValidationEditor] = React.useState<{ context?: string; columnIds: string[]; rows: number[]; formulaOffset?: { col: number; row: number }; rule?: import('@alaarab/ogrid-core').IDataValidationRule } | null>(null);
  if (validationEditor && validationEditor.context !== context) setValidationEditor(null);
  const currentEditor = useLatestRef(validationEditor);
  const openValidationEditor = () => {
    const active = o.interaction.activeCell;
    const range = o.interaction.selectionRange ?? (active ? { startRow: active.rowIndex, endRow: active.rowIndex, startCol: active.columnIndex - colOffset, endCol: active.columnIndex - colOffset } : null);
    if (!range) return;
    const columnIds = visibleCols.slice(Math.min(range.startCol, range.endCol), Math.max(range.startCol, range.endCol) + 1).map((c) => c.columnId);
    const rows: number[] = [];
    for (let r = Math.min(range.startRow, range.endRow); r <= Math.max(range.startRow, range.endRow); r++) {
      const item = o.items[r];
      if (item !== undefined) rows.push(o.validation.sheetRow(item, r));
    }
    if (!columnIds.length || !rows.length) return;
    const item = o.items[Math.min(range.startRow, range.endRow)];
    const rule = item !== undefined ? o.validation.validator.ruleFor(item, columnIds[0] ?? '', rows[0] ?? 0) : undefined;
    const originCol = rule?.anchor?.columnId ?? rule?.columnIds[0];
    const formulaOffset = { col: o.layout.flatColumns.findIndex((c) => c.columnId === columnIds[0]) - Math.max(0, o.layout.flatColumns.findIndex((c) => c.columnId === originCol)), row: rows.reduce((min, row) => Math.min(min, row), Infinity) - (rule?.anchor?.row ?? rule?.rows?.start ?? 0) };
    setValidationEditor({ context, columnIds, rows, formulaOffset, rule: rule as import('@alaarab/ogrid-core').IDataValidationRule | undefined });
  };
  const closeValidation = () => validationEditor ? setValidationEditor(null) : o.validation.respond(false);
  const applyValidation = (rule: import('@alaarab/ogrid-core').IDataValidationRule | undefined) => {
    if (!validationEditor || validationEditor !== currentEditor.current) return;
    let rules = o.validation.rules;
    const rows = [...validationEditor.rows].sort((a, b) => a - b);
    const anchor = { columnId: validationEditor.columnIds[0] ?? '', row: rows[0] ?? 0 };
    for (let i = 0; i < rows.length; i++) {
      const start = rows[i] ?? 0;
      let end = start;
      while (rows[i + 1] === end + 1) { i++; end++; }
      rules = replaceDataValidationRange(rules, validationEditor.columnIds, { start, end }, rule ? { ...rule, anchor } as import('@alaarab/ogrid-core').IDataValidationRule<T> : undefined);
    }
    o.validation.change(rules);
    setValidationEditor(null);
  };
  const ValidationDialog = primitives.ValidationDialog;
  const dialogShown = !!validationEditor || !!o.validation.alert;
  const wasDialogShown = React.useRef(false);
  React.useEffect(() => {
    const restore = wasDialogShown.current && !dialogShown;
    wasDialogShown.current = dialogShown;
    if (!restore) return;
    const frame = requestAnimationFrame(() => {
      // A rapid next edit or alert owns focus already; restoration must not blur it.
      if (wasDialogShown.current || wrapperRef.current?.querySelector('[data-ogrid-cell-editor]')) return;
      const target = wrapperRef.current?.querySelector<HTMLElement>('tbody td[tabindex="0"]') ?? wrapperRef.current;
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [dialogShown, wrapperRef]);

  const renderCellContent = useRenderCellContent(o, styles, primitives, gridProps.circleInvalidData);

  // Drag-and-drop: row reorder, range move and external cell drops.
  const sorted = (gridProps.sortModel?.length ?? 0) > 0 || (gridProps.sortBy ?? '') !== '';
  const dragDrop = useDragDrop<T>({
    items: windowed?.loadedRows ?? items,
    sheetKey: gridProps.sheetKey,
    getRowId,
    visibleCols,
    colOffset,
    wrapperRef,
    containerRef: tableContainerRef,
    rowDragging: gridProps.rowDragging && !windowed && !gridProps.staleServerRows,
    onRowOrderChange: gridProps.onRowOrderChange,
    sorted,
    rangeMove: !gridProps.staleServerRows && gridProps.rangeMove,
    selectionRange,
    selectedRowIds,
    activeCell: interaction.activeCell,
    setActiveCell: interaction.setActiveCell,
    setSelectionRange: interaction.setSelectionRange,
    moveRangeTo: interaction.moveRangeTo,
    cellDrop: !gridProps.staleServerRows && gridProps.cellDrop,
    onCellDrop: gridProps.staleServerRows ? undefined : gridProps.onCellDrop,
    dropTextAt: interaction.dropTextAt,
    recordAction: o.recordAction,
  });
  dragKeyDownRef.current = dragDrop.handleKeyDown;

  // Ctrl+F / Ctrl+H open Find & Replace; Ctrl/Cmd+Shift+Up/Down reorders rows.
  const handleWrapperKeyDown = React.useCallback((e: React.KeyboardEvent) => {
    if (findKeyDown(e)) return;
    // Escape in a cell closes the panel. Every other key is for the grid, or for an open cell editor.
    if (e.key === 'Escape' && findReplace.find.isOpen && !editingCell && (e.target as Element).closest('tbody, [role="region"]') && !(e.target as Element).closest('[role="search"]')) {
      e.preventDefault();
      e.stopPropagation();
      findReplace.close();
      return;
    }
    handleGridKeyDown(e);
  }, [findKeyDown, handleGridKeyDown, findReplace, editingCell]);

  // Fullscreen shortcut: only while focus is on the grid itself (not a text
  // field, menu or editor). A plain key gives way on an editable cell, where
  // typing starts an edit.
  const gridMenus = gridProps.gridMenus;
  const gridKeyDown = findReplace.enabled ? handleWrapperKeyDown : handleGridKeyDown;
  const handleRootKeyDown = React.useCallback((e: React.KeyboardEvent) => {
    const shortcut = gridMenus?.fullScreenShortcut;
    const fullScreen = gridMenus?.fullScreen;
    if (shortcut && fullScreen && !e.defaultPrevented && !editingCell && matchesShortcut(e, shortcut)) {
      const target = e.target as Element;
      const inField = target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="menu"], [role="dialog"]');
      let blockedByEdit = false;
      if (!inField && isPlainShortcut(shortcut)) {
        const active = o.interaction.activeCell;
        const col = active ? visibleCols[active.columnIndex - colOffset] : undefined;
        // Same rows the editing path reads: a windowed grid edits its loaded rows.
        const row = active ? (windowed ? windowed.loadedRows?.[active.rowIndex] : items[active.rowIndex]) : undefined;
        blockedByEdit = !!col && row !== undefined && gridProps.editable !== false && !!gridProps.onCellValueChanged && isColumnEditable<T>(col, row as T);
      }
      if (!inField && !blockedByEdit) {
        e.preventDefault();
        fullScreen.setFullScreen(!fullScreen.isFullScreen);
        return;
      }
    }
    gridKeyDown(e);
  }, [gridMenus, editingCell, o.interaction.activeCell, visibleCols, colOffset, windowed, items, gridProps.editable, gridProps.onCellValueChanged, gridKeyDown]);

  // The Menu key sends its event to the focused <td>, whose content has the handler.
  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const content = (e.target as Element).querySelector(':scope > [data-row-index][data-col-index]');
    if (content) o.interactionHandlers.handleCellContextMenu({ clientX: e.clientX, clientY: e.clientY, currentTarget: content });
  };

  // Column menu extras: Choose columns and Full screen beside the autosize items, then the app's items.
  const openColumnId = headerMenu.openForColumn;
  const columnMenuExtras = React.useMemo(() => {
    const extras: IGridMenuItem[] = [];
    if (gridMenus?.columnChooser) extras.push(buildColumnsMenuItem(gridMenus.columnChooser, 'chooseColumns', 'Choose columns'));
    if (gridMenus?.fullScreen) extras.push(buildFullScreenMenuItem(gridMenus.fullScreen));
    return extras;
  }, [gridMenus?.columnChooser, gridMenus?.fullScreen]);
  const columnItems = gridMenus?.columnItems;
  const customizeColumnMenu = React.useMemo(
    () => (columnItems && openColumnId
      ? (builtIns: IGridMenuItem[]) => resolveGridMenuItems(builtIns, columnItems, { columnId: openColumnId })
      : undefined),
    [columnItems, openColumnId],
  );
  const { setColumnSizingOverrides: setTableColumnSizing } = o.layout;
  const resetColumnWidths = React.useCallback(() => setTableColumnSizing({}), [setTableColumnSizing]);
  const cornerPortalTarget = React.useMemo(
    () => (getContextMenuPortalTarget ? (anchor: HTMLElement) => getContextMenuPortalTarget(anchor) : undefined),
    [getContextMenuPortalTarget],
  );

  // ARIA grid geometry. aria-rowindex counts header rows and earlier pages;
  // aria-rowcount is -1 ("unknown") when the grid can't see the full total.
  const headerRowCount = o.headerRows.length + (o.showColumnLetters ? 1 : 0);
  const pageOffset = windowed || o.propPageSize === 'all' || o.propPageSize == null ? 0 : (o.currentPage - 1) * o.propPageSize;
  const ariaRowIndexBase = headerRowCount + pageOffset;
  const knownTotalRows = windowed
    ? windowed.rowCount
    : gridProps.totalCount != null
      ? gridProps.totalCount
    : o.statusBarConfig
      ? o.statusBarConfig.totalCount
      : pageOffset === 0 && (o.propPageSize === 'all' || o.propPageSize == null || items.length < o.propPageSize)
        ? items.length
        : -1;
  const ariaRowCount = knownTotalRows >= 0 ? headerRowCount + knownTotalRows : -1;

  useGridStateAnnouncements(announcer, gridProps as IOGridDataGridProps<T>, {
    selectedRowIds,
    editingCell,
    rowNumberOf: (rowId) => {
      if (!windowed) {
        const index = items.findIndex((item) => getRowId(item) === rowId);
        return index < 0 ? undefined : pageOffset + index + 1;
      }
      for (let i = visibleRange.startIndex; i <= visibleRange.endIndex && i < windowed.rowCount; i++) {
        const row = windowed.getRow(i);
        if (row.status === 'loaded' && getRowId(row.row) === rowId) return i + 1;
      }
      return undefined;
    },
  });

  // Insert/delete rows and columns (allowStructureEdits), acting on the selected cells.
  const structureMenu = useStructureContextMenu({
    actions: gridProps.structureActions,
    open: menuPosition != null,
    items,
    visibleCols,
    selectionRange,
    activeCell: interaction.activeCell,
    colOffset,
    getRowId,
    clearSelection: () => {
      interaction.setSelectionRange(null);
      interaction.setActiveCell(null);
    },
  });
  // Hide/unhide rows and columns (allowHiding), acting on the selected cells.
  const hidingMenu = useHidingContextMenu({
    actions: gridProps.hidingActions,
    open: menuPosition != null,
    items,
    visibleCols,
    columnGaps: o.layout.hiddenColumnGaps,
    selectionRange,
    activeCell: interaction.activeCell,
    colOffset,
    getRowId,
    clearSelection: () => {
      interaction.setSelectionRange(null);
      interaction.setActiveCell(null);
    },
  });
  // Freeze panes (allowFreeze), acting on the active cell or selection.
  const freezeMenu = useFreezeContextMenu({
    actions: gridProps.freezeActions,
    open: menuPosition != null,
    activeCell: interaction.activeCell,
    selectionRange,
    colOffset,
  });
  // Excel-style cell notes: corner marker, hover/focus popover, editor (context menu, Shift+F2).
  const noteIdPrefix = useInstanceId('ogrid-note');
  const cellNotes = useCellNotes<T>({
    notes: gridProps.cellNotes,
    onNotesChange: gridProps.onCellNotesChange,
    editable: !!gridProps.cellNotesEditable,
    author: gridProps.cellNoteAuthor,
    wrapperRef,
    getRowId,
    items: windowed?.loadedRows ?? items,
    visibleCols,
    colOffset,
    activeCell: interaction.activeCell,
    menuOpen: menuPosition != null,
    recordAction: o.recordAction,
  });
  // Theme tokens for the portaled context menu (it renders outside the grid).
  const contextMenuTheme = usePortalTheme(wrapperRef, menuPosition != null || validationEditor != null || o.validation.alert != null);
  // Roving tabindex: one body cell is the tab stop and holds DOM focus; the
  // wrapper is the fallback stop while that cell isn't rendered. Without cell
  // selection there is no cell navigation, so the wrapper stays the stop.
  const cellFocus = useGridCellFocus({
    wrapperRef,
    activeCell: interaction.activeCell,
    setActiveCell: interaction.setActiveCell,
    editingCell,
    colOffset,
    checkboxColumn: hasCheckboxCol,
    rowCount: windowed ? windowed.rowCount : items.length,
    colCount: gridProps.cellSelection === false ? 0 : visibleCols.length,
  });
  useGridView({
    viewSlot: gridProps.viewSlot, sheetKey: gridProps.sheetKey, getRowId, onCellSelectionChange: gridProps.onCellSelectionChange,
    wrapperRef, rows: windowed?.loadedRows ?? items, loadedRowIndexes: windowed?.loadedRowIndexes, visibleCols, colOffset,
    activeCell: interaction.activeCell, setActiveCell: interaction.setActiveCell,
    selectionRange, setSelectionRange: interaction.setSelectionRange, hasFocus: cellFocus.hasFocus,
  });
  const { mergeLayout, frozenRows } = o.viewModels;
  // Resized rows move the frozen rows below them, so their heights are part of the key.
  const frozenRowsKey = React.useMemo(() => ({ rows: windowed ?? items, heights: o.getRowHeight }), [windowed, items, o.getRowHeight]);
  useFrozenRowOffsets(tableContainerRef, frozenRows, o.stickyHeader, frozenRowsKey);
  // Windowed placeholders are aria-hidden; announce loading once for the grid instead.
  let windowedLoading = false;
  if (windowed) {
    for (let i = visibleRange.startIndex; i <= visibleRange.endIndex && i < windowed.rowCount; i++) {
      if (windowed.getRow(i).status === 'loading') {
        windowedLoading = true;
        break;
      }
    }
  }

  const wrapperEl = (
    <>
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: the grid wrapper hosts the centralized keyboard-navigation layer (useKeyboardNavigation); key and clipboard events from the focused cell bubble here */}
      {/* biome-ignore lint/a11y/useSemanticElements: the wrapper must stay a div scroll container; role="region" is the intended landmark semantics */}
      <div
        ref={wrapperRef}
        // Focusable for the fallback only; useGridCellFocus raises it to 0 while
        // no cell is the tab stop (rows virtualized away, or none at all).
        tabIndex={-1}
        onFocus={cellFocus.onFocus}
        onBlur={cellFocus.onBlur}
        onMouseDown={(e) => { lastMouseShiftRef.current = e.shiftKey; }}
        onPointerDownCapture={cellFocus.onPointerDownCapture}
        // A checkbox toggled from the keyboard (Space) reads Shift from its key press, not a stale mouse press.
        onKeyDownCapture={(e) => { lastMouseShiftRef.current = e.shiftKey; cellFocus.onKeyDownCapture(); }}
        onScroll={onHorizontalScroll ? (e) => onHorizontalScroll((e.target as HTMLElement).scrollLeft) : undefined}
        className={`${styles.tableWrapper} ${rowSelection !== 'none' ? styles.selectableGrid : ''} ${styles[`density-${density}`] || ''}`}
        role="region"
        aria-label={ariaLabel ?? (ariaLabelledBy ? undefined : 'Data grid')}
        aria-labelledby={ariaLabelledBy}
        data-ogrid-scroll-container=""
        data-virtual-scroll={virtualScrollEnabled ? '' : undefined}
        data-empty={showEmptyInGrid ? 'true' : undefined}
        data-loading={isLoading && items.length === 0 ? 'true' : undefined}
        data-column-count={totalColCount}
        data-overflow-x={allowOverflowX ? 'true' : 'false'}
        data-container-width={containerWidth}
        data-min-table-width={Math.round(minTableWidth)}
        data-has-selection={rowSelection !== 'none' ? 'true' : undefined}
        onContextMenu={handleContextMenu}
        onKeyDown={handleRootKeyDown}
        data-ogrid-find={findReplace.enabled ? findReplace.scopeId : undefined}
        onPaste={interaction.handleGridPaste}
        onCopy={interaction.handleGridCopy}
        onCut={interaction.handleGridCut}
        onDragOver={dragDrop.wrapperHandlers.onDragOver}
        onDrop={dragDrop.wrapperHandlers.onDrop}
        onDragLeave={dragDrop.wrapperHandlers.onDragLeave}
        onDragEnd={dragDrop.wrapperHandlers.onDragEnd}
        data-ogrid-dragging-row={dragDrop.isDraggingRow ? '' : undefined}
        data-ogrid-external-drag={dragDrop.isExternalDragOver ? '' : undefined}
        style={{
          ['--data-table-column-count' as string]: totalColCount,
          ['--data-table-width' as string]: showEmptyInGrid ? '100%' : allowOverflowX ? 'fit-content' : fitToContent ? 'fit-content' : '100%',
          ['--data-table-min-width' as string]: showEmptyInGrid ? '100%' : allowOverflowX ? 'max-content' : fitToContent ? 'max-content' : '100%',
          ['--data-table-total-min-width' as string]: `${minTableWidth}px`,
          // Virtual math assumes fixed rows, so virtual grids always pin the height it uses.
          ...((virtualScrollEnabled ? virtualRowHeight : rowHeight)
            ? { ['--ogrid-row-height' as string]: `${virtualScrollEnabled ? virtualRowHeight : rowHeight}px` } : {}),
          ...(o.fixedRowHeight ? { ['--ogrid-row-max-height' as string]: `${virtualRowHeight}px` } : {}),
        } as React.CSSProperties}
      >
        {announcer.enabled && <div ref={announcer.liveRegionRef} aria-live="polite" data-ogrid-announcer="" style={VISUALLY_HIDDEN_STYLE} />}
        {windowed && (
          <div role="status" aria-live="polite" style={VISUALLY_HIDDEN_STYLE}>
            {windowedLoading ? 'Loading rows\u2026' : ''}
          </div>
        )}
        <div className={styles.tableScrollContent}>
        <div className={isLoading && items.length > 0 ? styles.loadingDimmed : undefined}>
          <div className={styles.tableWidthAnchor} ref={tableContainerRef}>
              <TableEl
                className={styles.dataTable}
                role="grid"
                aria-label={ariaLabel}
                aria-labelledby={ariaLabelledBy}
                aria-describedby={gridProps['aria-describedby']}
                aria-rowcount={ariaRowCount}
                aria-colcount={totalColCount}
                aria-multiselectable={hasCellSelection || rowSelection === 'multiple' ? true : undefined}
                data-virtual-scroll={virtualScrollEnabled ? '' : undefined}
              >
                <BaseTableHeader
                  o={o}
                  columnMeta={columnMeta}
                  sortBy={gridProps.sortBy}
                  sortDirection={gridProps.sortDirection}
                  styles={styles}
                  primitives={primitives}
                  onUnhideColumns={gridProps.hidingActions?.unhideColumns}
                />
                {!showEmptyInGrid && (
                  <BaseTableBody
                    virtualScrollEnabled={virtualScrollEnabled}
                    visibleRange={visibleRange}
                    columnRange={columnRange}
                    items={items}
                    windowed={windowed}
                    rowHeight={virtualRowHeight}
                    getRowId={getRowId}
                    selectedRowIds={selectedRowIds}
                    visibleCols={visibleCols}
                    columnMeta={columnMeta}
                    renderCellContent={renderCellContent}
                    handleSingleRowClick={handleSingleRowClick}
                    handleRowCheckboxChange={handleRowCheckboxChange}
                    lastMouseShiftRef={lastMouseShiftRef}
                    hasCheckboxCol={hasCheckboxCol}
                    hasRowNumbersCol={hasRowNumbersCol}
                    rowNumberOffset={rowNumberOffset}
                    rowNumberOf={o.rowNumberOf}
                    ariaRowIndexBase={ariaRowIndexBase}
                    selectionRange={selectionRange}
                    activeCell={interaction.activeCell}
                    cutRange={cutRange}
                    copyRange={copyRange}
                    isDragging={isDragging}
                    editingCell={editingCell}
                    tabStopCell={cellFocus.tabStopCell}
                    registerTabStop={cellFocus.registerTabStop}
                    popoverAnchorEl={o.editing.popoverAnchorEl}
                    pendingEditorValue={o.editing.pendingEditorValue}
                    onRowHeaderPointerDown={o.handleRowHeaderPointerDown}
                    rowDragging={!!gridProps.rowDragging && useDragDrop !== useDisabledDragDrop && !sorted && !windowed && !gridProps.staleServerRows}
                    onRowDragStart={dragDrop.handleRowDragStart}
                    formulaVersion={gridProps.formulaVersion}
                    conditionalFormat={gridProps.conditionalFormat}
                    pinnedColumns={pinning.pinnedColumns}
                    rowNumWidth={hasRowNumbersCol ? (columnSizingOverrides?.[ROW_NUMBER_COLUMN_ID]?.widthPx ?? ROW_NUMBER_COLUMN_WIDTH) : undefined}
                    mergeLayout={mergeLayout}
                    frozenRows={frozenRows}
                    getRowHeight={o.getRowHeight}
                    getRowSize={o.getRowSize}
                    measureRowRef={o.measureRowRef}
                    onRowResizeStart={o.onRowResizeStart}
                    hiddenRowGaps={gridProps.hidingActions?.hiddenRowGaps}
                    onUnhideRows={gridProps.hidingActions?.unhideRows}
                    getCellNote={cellNotes.getCellNote}
                    noteIdPrefix={noteIdPrefix}
                    styles={styles}
                    primitives={primitives}
                  />
                )}
              </TableEl>
              {/* Offset from the width anchor, its containing block, which moves with horizontal scroll. */}
              {isReorderDragging && dropIndicatorX != null && (
                <DropIndicator dropIndicatorX={dropIndicatorX} wrapperLeft={tableContainerRef.current?.getBoundingClientRect().left ?? 0} />
              )}
              {dragDrop.dropLine && (
                <div
                  data-ogrid-row-drop-line=""
                  aria-hidden
                  style={{
                    position: 'absolute',
                    left: dragDrop.dropLine.left,
                    top: dragDrop.dropLine.top,
                    width: dragDrop.dropLine.width,
                    height: 2,
                    background: 'var(--ogrid-selection, var(--ogrid-selection-color, #217346))',
                    pointerEvents: 'none',
                    zIndex: 5,
                  }}
                />
              )}
              {gridProps.rangeMove && dragDrop.rangeMoveHandle && (
                <button
                  type="button"
                  data-ogrid-range-move-handle=""
                  draggable
                  aria-label="Drag to move the selection"
                  title="Drag to move the selection (Ctrl/Cmd to copy)"
                  onDragStart={dragDrop.handleRangeMoveDragStart}
                  onPointerDown={(e) => e.stopPropagation()}
                  style={{
                    position: 'absolute',
                    left: dragDrop.rangeMoveHandle.left,
                    top: dragDrop.rangeMoveHandle.top,
                    width: 11,
                    height: 11,
                    transform: 'translate(-50%, -50%)',
                    borderRadius: '50%',
                    border: '1px solid #fff',
                    padding: 0,
                    background: 'var(--ogrid-selection, var(--ogrid-selection-color, #217346))',
                    cursor: 'move',
                    zIndex: 6,
                  }}
                />
              )}
              <MarchingAntsOverlay
                containerRef={tableContainerRef}
                selectionRange={selectionRange}
                copyRange={copyRange}
                cutRange={cutRange}
                colOffset={colOffset}
                items={items}
                visibleColumns={visibleColumns}
                columnSizingOverrides={columnSizingOverrides}
                columnOrder={columnOrder}
                frozenRows={frozenRows}
                columns={visibleCols as IColumnDef[]}
                pinnedColumns={pinning.pinnedColumns}
                visibleRange={virtualScrollEnabled || windowed ? visibleRange : undefined}
                columnRange={columnRange}
                isDragging={isDragging}
              />
              {o.formulaReferences && o.formulaReferences.length > 0 && (
                <FormulaRefOverlay
                  containerRef={tableContainerRef}
                  references={o.formulaReferences}
                  colOffset={colOffset}
                  visibleRange={visibleRange}
                  columnRange={columnRange}
                />
              )}
            </div>
          </div>
          {/* Empty state lives directly under `.tableScrollContent` (a sibling
              of the max-content `.tableWidthAnchor`), so its box spans the
              scroll viewport width — never the wider-than-viewport grid
              content. This lets it stay centered when columns fit and fully
              visible (no off-screen-right push) when columns overflow. Shared
              body, so this applies to every adapter (radix, fluent). */}
          {showEmptyInGrid && emptyState && (
            <EmptyState emptyState={emptyState} />
          )}
      </div>

        {menuPosition &&
          createPortal(
            <div style={{ ...contextMenuTheme, display: 'contents' }}>
            <GridContextMenu
              x={menuPosition.x}
              y={menuPosition.y}
              hasSelection={hasCellSelection}
              canUndo={canUndo}
              canRedo={canRedo}
              onUndo={onUndo ?? NOOP}
              onRedo={onRedo ?? NOOP}
              onCopy={handleCopy}
              onCut={handleCut}
              onPaste={handlePasteVoid}
              onPasteValues={interaction.handlePasteValues}
              onSelectAll={o.interaction.handleSelectAllCells}
              onClose={closeContextMenu}
              structure={structureMenu}
              hiding={hidingMenu}
              freeze={freezeMenu}
              notes={cellNotes.menu}
              onDataValidation={gridProps.allowValidationEditing && !gridProps.staleServerRows ? openValidationEditor : undefined}
            />
            </div>,
            (getContextMenuPortalTarget ?? getOverlayContainer)(wrapperRef.current)
          )}

        <ColumnHeaderMenu
          {...getColumnHeaderMenuProps(headerMenu)}
          extraItems={columnMenuExtras}
          customizeItems={customizeColumnMenu}
        />
      </div>
    </>
  );

  return (
    <div style={virtualScrollEnabled ? GRID_ROOT_VIRTUAL_SCROLL_STYLE : GRID_ROOT_STYLE}>
      {gridMenus?.corner ? (
        // The corner menu gets its own gutter beside the scroll area, so no
        // header or cell ever renders under it.
        <div className={styles.headerCornerFrame} data-virtual-scroll={virtualScrollEnabled ? '' : undefined}>
          {wrapperEl}
          <HeaderCornerMenu
            gridMenus={gridMenus}
            onAutosizeAll={headerMenu.handleAutosizeAll}
            onResetWidths={resetColumnWidths}
            styles={styles}
            getPortalTarget={cornerPortalTarget}
          />
        </div>
      ) : wrapperEl}
      {findReplace.highlightCss && <style>{findReplace.highlightCss}</style>}
      {findReplace.enabled && findReplace.find.isOpen && FindReplacePanel && (
        <div style={FIND_PANEL_HOST_STYLE} data-ogrid-find-panel="">
          <FindReplacePanel find={findReplace.find} onClose={findReplace.close} focusRequest={findReplace.focusRequest} />
        </div>
      )}
      {ValidationDialog && (validationEditor || o.validation.alert) && (
        <ValidationDialogBoundary container={getOverlayContainer(wrapperRef.current)} styles={styles} theme={contextMenuTheme} onClose={closeValidation}>
          <ValidationDialog
            theme={contextMenuTheme}
            container={getOverlayContainer(wrapperRef.current)}
            rule={validationEditor?.rule}
            formulaOffset={validationEditor?.formulaOffset}
            alert={o.validation.alert as import('@alaarab/ogrid-core').IDataValidationFailure | null}
            onApply={applyValidation}
            onClose={closeValidation}
            onRespond={o.validation.respond}
            onCancelRemaining={o.validation.cancelRemaining}
          />
        </ValidationDialogBoundary>
      )}
      {/* Outside the wrapper so the editor's keys never reach the grid's key handling. */}
      <CellNotePopover
        notes={cellNotes as Parameters<typeof CellNotePopover>[0]['notes']}
        wrapperRef={wrapperRef}
        viewId={`${noteIdPrefix}-popover`}
        styles={styles}
        primitives={primitives}
      />
      {statusBarConfig && (
        <StatusBar
          totalCount={statusBarConfig.totalCount}
          filteredCount={statusBarConfig.filteredCount}
          selectedCount={statusBarConfig.selectedCount ?? selectedRowIds.size}
          selectedCellCount={selectionRange ? (Math.abs(selectionRange.endRow - selectionRange.startRow) + 1) * (Math.abs(selectionRange.endCol - selectionRange.startCol) + 1) : undefined}
          aggregation={statusBarConfig.aggregation}
          suppressRowCount={statusBarConfig.suppressRowCount}
          panels={statusBarConfig.panels}
        />
      )}
      {isLoading && (
        <LoadingOverlay message={loadingMessage} />
      )}
    </div>
  );
}

/**
 * Build a memoized adapter `DataGridTable` from injected primitives + styles.
 * Each adapter calls this once at module scope.
 */
export function createDataGridTable(styles: DataGridStyles, primitives: DataGridPrimitives) {
  function DataGridTableInner<T>(props: IOGridDataGridProps<T>): React.ReactElement {
    return <BaseDataGridTableInner<T> {...props} styles={styles} primitives={primitives} />;
  }
  return React.memo(DataGridTableInner) as typeof DataGridTableInner;
}
