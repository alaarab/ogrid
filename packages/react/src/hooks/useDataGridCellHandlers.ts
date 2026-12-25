import { useCallback, useMemo, useRef } from 'react';
import { CellDescriptorCache } from '@alaarab/ogrid-core';
import { useLatestRef } from './useLatestRef';
import { parseCellCoords, toggleSingleRowSelection } from './dataGridDerivations';
import type { CellRenderDescriptorInput, DelegatedCellHandlers } from '../utils';
import type { IColumnDef, IOGridDataGridProps } from '../types';
import type {
  DataGridCellInteractionState,
  DataGridContextMenuState,
  DataGridEditingState,
  DataGridRowSelectionState,
} from './useDataGridState';

/**
 * The handlers GridRow and renderCellContent receive.
 *
 * Invalidation rules (GridRow's memo depends on them):
 * - `editCallbacks` / `interactionHandlers` change only when one of their
 *   member callbacks does.
 * - `delegatedCellHandlers` never changes: it reads rows, columns and handlers
 *   through refs at event time (zero per-cell closures).
 * - `handleSingleRowClick` changes only with `rowSelection` or `updateSelection`.
 */
export function useDataGridCellHandlers<T>(
  props: Pick<IOGridDataGridProps<T>, 'items' | 'windowed' | 'getRowId' | 'rowSelection'>,
  state: {
    editing: DataGridEditingState<T>;
    interaction: DataGridCellInteractionState;
    contextMenu: DataGridContextMenuState;
    rowSelection: Pick<DataGridRowSelectionState, 'updateSelection' | 'selectedRowIds'>;
  },
  visibleCols: IColumnDef<T>[],
  colOffset: number,
) {
  const { editing, interaction, contextMenu: ctxMenu } = state;
  const { getRowId, rowSelection } = props;
  const { updateSelection, selectedRowIds } = state.rowSelection;
  // Windowed sources read the loaded rows by absolute index (see useDataGridState).
  const rows = props.windowed?.loadedRows ?? props.items;
  const { commitCellEdit, setEditingCell, setPendingEditorValue, cancelPopoverEdit } = editing;
  const { handleCellMouseDown, setActiveCell, handlePaste, selectForMenu } = interaction;
  const { handleCellContextMenu: openContextMenu, handleLongPressStart, handleLongPressEnd } = ctxMenu;
  const handleCellContextMenu = useCallback((e: { clientX: number; clientY: number; preventDefault?: () => void; currentTarget?: EventTarget | null }) => {
    const cell = parseCellCoords((e.currentTarget ?? null) as HTMLElement | null);
    if (cell) selectForMenu(cell.row, cell.col);
    openContextMenu(e);
  }, [selectForMenu, openContextMenu]);

  const handlePasteVoid = useCallback(() => { void handlePaste(); }, [handlePaste]);

  const editCallbacks = useMemo(
    () => ({ commitCellEdit, setEditingCell, setPendingEditorValue, cancelPopoverEdit }),
    [commitCellEdit, setEditingCell, setPendingEditorValue, cancelPopoverEdit],
  );
  const interactionHandlers = useMemo(
    () => ({ handleCellMouseDown, setActiveCell, setEditingCell, handleCellContextMenu, handleLongPressStart, handleLongPressEnd }),
    [handleCellMouseDown, setActiveCell, setEditingCell, handleCellContextMenu, handleLongPressStart, handleLongPressEnd],
  );

  // Delegated cell handlers: read row/col from e.currentTarget data attributes at call time.
  const interactionHandlersRef = useLatestRef(interactionHandlers);
  const itemsRef = useLatestRef(rows);
  const getRowIdRef = useLatestRef(getRowId);
  const visibleColsRef = useLatestRef(visibleCols);
  const colOffsetRef = useLatestRef(colOffset);
  const popoverAnchorElRef = useLatestRef(editing.popoverAnchorEl);
  // The press put the cell in the formula being typed, so its click doesn't go there.
  const isPickedRef = useRef(false);
  // A finger is on a cell that it selects when it taps, but not when it scrolls the grid.
  const isTouchedRef = useRef(false);
  const selectForMenuRef = useLatestRef(selectForMenu);

  const delegatedCellHandlers = useMemo<DelegatedCellHandlers>(() => {
    const press = (e: React.MouseEvent, cell: { row: number; col: number }) => {
      const h = interactionHandlersRef.current;
      // A popover editor closes itself, and hands over what was picked.
      if (!popoverAnchorElRef.current) h.setEditingCell(null);
      isPickedRef.current = h.handleCellMouseDown(e, cell.row, cell.col);
    };
    return {
      onPointerDown: (e: React.PointerEvent) => {
        const cell = parseCellCoords(e.currentTarget as HTMLElement | null);
        if (!cell) return;
        const startLongPress = interactionHandlersRef.current.handleLongPressStart;
        isPickedRef.current = false;
        // The active cell doesn't scroll: a finger drags a range from it.
        isTouchedRef.current = e.pointerType === 'touch' && !e.currentTarget.hasAttribute('data-active-cell');
        if (isTouchedRef.current) {
          // The focus stays, too, or an editor would close. A widget that has the press may take it.
          if (!(e.target as Element).closest('[data-ogrid-allow-drag]')) e.preventDefault();
          startLongPress?.(e, () => {
            isTouchedRef.current = false;
            isPickedRef.current = true;
            selectForMenuRef.current(cell.row, cell.col);
          });
          return;
        }
        press(e, cell);
        if (!isPickedRef.current) startLongPress?.(e);
      },
      onClick: (e: React.MouseEvent) => {
        const cell = parseCellCoords(e.currentTarget as HTMLElement | null);
        if (!cell) return;
        if (isTouchedRef.current) {
          isTouchedRef.current = false;
          press(e, cell);
        }
        // Shift+click extended the range on pointerdown; the anchor stays active.
        if (e.shiftKey || isPickedRef.current) return;
        interactionHandlersRef.current.setActiveCell({ rowIndex: cell.row, columnIndex: cell.col });
      },
      onDoubleClick: (e: React.MouseEvent) => {
        const el = e.currentTarget as HTMLElement | null;
        if (!el?.hasAttribute('data-can-edit')) return;
        const cell = parseCellCoords(el);
        if (!cell) return;
        const dataCol = cell.col - colOffsetRef.current;
        const cols = visibleColsRef.current;
        if (dataCol < 0 || dataCol >= cols.length) return;
        const col = cols[dataCol];
        const item = itemsRef.current[cell.row];
        if (col === undefined || item === undefined) return;
        const rowId = getRowIdRef.current(item);
        interactionHandlersRef.current.setEditingCell({ rowId, columnId: col.columnId });
      },
    };
  }, [interactionHandlersRef, itemsRef, getRowIdRef, visibleColsRef, colOffsetRef, popoverAnchorElRef, selectForMenuRef]);

  // Stable refs for volatile state (read by renderCellContent and the row click).
  const pendingEditorValueRef = useLatestRef(editing.pendingEditorValue);
  const selectedRowIdsRef = useLatestRef(selectedRowIds);

  const handleSingleRowClick = useCallback((e: React.MouseEvent<HTMLTableRowElement>) => {
    if (rowSelection !== 'single') return;
    // dataset values are always strings; resolve the real RowId (may be a number) from the items.
    // A windowed source's loaded rows are sparse, and find visits the holes, so skip them.
    const rowIdStr = e.currentTarget.dataset.rowId;
    if (rowIdStr == null) return;
    const getId = getRowIdRef.current;
    const match = itemsRef.current.find((item) => item !== undefined && String(getId(item)) === rowIdStr);
    if (match === undefined) return;
    updateSelection(toggleSingleRowSelection(selectedRowIdsRef.current, getId(match)));
  }, [rowSelection, updateSelection, selectedRowIdsRef, itemsRef, getRowIdRef]);

  return {
    handlePasteVoid, editCallbacks, interactionHandlers, delegatedCellHandlers, handleSingleRowClick,
    pendingEditorValueRef, popoverAnchorElRef, selectedRowIdsRef,
  };
}

/**
 * One descriptor cache per grid lifetime, keyed by (rowIndex * stride + colIdx),
 * storing descriptor + volatile version string. It skips recomputation for
 * cells whose selection/editing state hasn't changed since the last render.
 *
 * Invalidation rules, applied synchronously during render so renderCellContent
 * (which reads the cache in the same render) sees them:
 * - the version is recomputed from the descriptor input's volatile fields
 *   every render;
 * - the cache is cleared when `items` or `visibleCols` change identity: new
 *   items may carry new data, and new visible columns shift column indices,
 *   so cached descriptors with a stale colIdx would be wrong.
 */
export function useCellDescriptorCache<T>(
  cellDescriptorInput: CellRenderDescriptorInput<T>,
  items: readonly T[],
  visibleCols: readonly unknown[],
) {
  const cellDescriptorInputRef = useLatestRef(cellDescriptorInput);
  const cellDescriptorCacheRef = useRef<CellDescriptorCache>(new CellDescriptorCache());
  cellDescriptorCacheRef.current.updateVersion(CellDescriptorCache.computeVersion(cellDescriptorInput));

  const prevItemsRef = useRef(items);
  const prevVisibleColsRef = useRef(visibleCols);
  if (prevItemsRef.current !== items || prevVisibleColsRef.current !== visibleCols) {
    prevItemsRef.current = items;
    prevVisibleColsRef.current = visibleCols;
    cellDescriptorCacheRef.current.clear();
  }
  return { cellDescriptorInputRef, cellDescriptorCacheRef };
}
