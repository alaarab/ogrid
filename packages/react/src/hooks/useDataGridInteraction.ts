import { useMemo, useCallback, useEffect } from 'react';
import type { RefObject } from 'react';
import type { RowId, IColumnDef, ICellValueChangedEvent, IOGridDataGridProps } from '../types';
import type { IFillFormulaOptions } from '../utils';
import type { ScrollToRowIndex } from '../utils/scrollCellIntoView';
import { formatCellReference, getCellValue, expandRangeToMerges, isCoveredCell } from '../utils';
import type { IMergeLayout } from '../utils';
import type { ISelectionRange } from '../types';
import { applyPastedValues, areFillCompatible, captureCutSource, isColumnEditable, moveCellRange, normalizeSelectionRange, parseTsvClipboard, resolveCutMoves } from '@alaarab/ogrid-core';
import type { IMovedCell } from '@alaarab/ogrid-core';
import { moveFormulaReferences } from '@alaarab/ogrid-core/formula';
import { useCellSelection } from './useCellSelection';
import { useClipboard, type ICopiedPlace } from './useClipboard';
import { useKeyboardNavigation } from './useKeyboardNavigation';
import { useFillHandleInternal } from './useFillHandleInternal';
import { useUndoRedo } from './useUndoRedo';
import type { UseUndoRedoFormulaCells, UndoableAction } from './useUndoRedo';
import type { DataValidationState } from './useDataValidation';
import { useLatestRef } from './useLatestRef';
import { cellFocusOptions } from './useGridCellFocus';
import { resolveUndoAvailability, usesHostFormulaHistory } from './undoRouting';
import type { DataGridCellInteractionState } from './useDataGridState';
import { activeElementOf } from '../utils/domScope';

// Stable no-op handlers used when cellSelection is disabled (module-scope = no re-renders)
const NOOP = () => {};
const NOOP_ASYNC = async () => {};
const NOOP_MOUSE = (_e: React.MouseEvent, _r: number, _c: number) => false;
const NOOP_KEY = (_e: React.KeyboardEvent) => {};
const NOOP_MOVE_RANGE = (_row: number, _col: number, _copy: boolean) => {};

export interface UseDataGridInteractionParams<T> {
  loadedRowIndexes?: readonly number[];
  currentPage?: number;
  rowIndexByRowId?: ReadonlyMap<RowId, number>;
  items: T[];
  visibleCols: IColumnDef<T>[];
  colOffset: number;
  hasCheckboxCol: boolean;
  visibleColumnCount: number;
  getRowId: (item: T) => RowId;
  editable?: boolean;
  validationBatch?: Pick<DataValidationState<T>, 'beginBatch' | 'endBatch' | 'afterBatch' | 'previewClears' | 'stage'>;
  validationGuard?: (event: ICellValueChangedEvent<T>, apply: () => void, api?: boolean, sheetRow?: number) => boolean;
  onCellValueChangedProp?: (event: {
    item: T;
    columnId: string;
    oldValue: unknown;
    newValue: unknown;
    rowIndex: number;
  }) => void;
  /** Host-managed undo. When supplied, Ctrl+Z / the context menu call this instead of the internal stack. */
  onUndo?: () => void;
  /** Host-managed redo. When supplied, Ctrl+Y / the context menu call this instead of the internal stack. */
  onRedo?: () => void;
  /** Host-managed undo availability; defaults to true when `onUndo` is supplied, else the internal stack. */
  canUndo?: boolean;
  /** Host-managed redo availability; defaults to true when `onRedo` is supplied, else the internal stack. */
  canRedo?: boolean;
  cellSelection: boolean;
  rowSelection?: 'none' | 'single' | 'multiple';
  selectedRowIds: Set<RowId>;
  /** From useCellEditing (called at orchestrator level). */
  editingCell: { rowId: RowId; columnId: string } | null;
  /** From useCellEditing (called at orchestrator level). */
  setEditingCell: (cell: { rowId: RowId; columnId: string } | null) => void;
  /** From useCellEditing: seeds the editor a typed character opens (type-to-replace). */
  setPendingEditorValue?: (value: unknown) => void;
  /** From useActiveCell (called at orchestrator level). */
  activeCell: { rowIndex: number; columnIndex: number } | null;
  /** From useActiveCell (called at orchestrator level). */
  setActiveCell: (cell: { rowIndex: number; columnIndex: number } | null) => void;
  handleRowCheckboxChange: (
    rowId: RowId,
    checked: boolean,
    rowIndex: number,
    shiftKey: boolean
  ) => void;
  setContextMenuPosition: (pos: { x: number; y: number } | null) => void;
  wrapperRef: RefObject<HTMLDivElement | null>;
  /** Virtual grids: scrolls a row into view by index (used by keyboard Shift-extend). */
  scrollToIndexRef?: RefObject<ScrollToRowIndex | null>;
  /** Custom keydown handler  -  called before grid default. preventDefault() suppresses grid handling. */
  onKeyDown?: (event: React.KeyboardEvent) => void;
  /** Optional row reorder shortcut, routed through keyboard isolation/interception. */
  onRowReorderKeyDown?: (event: React.KeyboardEvent) => boolean;
  /** Called when reading the system clipboard fails on paste. */
  onClipboardError?: (error: unknown) => void;
  /** When true, enables formula-aware clipboard and fill handle. */
  formulas?: boolean;
  /** Flat column list for formula coordinate mapping. */
  flatColumns?: IColumnDef<T>[];
  /** Returns the formula string for a flat column + row. */
  getFormula?: (col: number, row: number) => string | undefined;
  /** Returns true if a flat column + row has a formula. */
  hasFormula?: (col: number, row: number) => boolean;
  /** Sets or clears a formula for a flat column + row. */
  setFormula?: (col: number, row: number, formula: string | null) => void;
  /** Computed value of a formula cell (flat column + sheet row), for "paste values only". */
  getFormulaValue?: (col: number, row: number) => unknown;
  sheetKey?: string;
  sourceGeneration?: number;
  sheetName?: string;
  getAllFormulas?: IOGridDataGridProps<T>['getAllFormulas'];
  getSheetItems?: IOGridDataGridProps<T>['getSheetItems'];
  getRowsBelow?: IOGridDataGridProps<T>['getRowsBelow'];
  isCoveredOffPage?: (item: T, col: number) => boolean;
  /** The sheet row of an item that isn't on screen, or -1. */
  rowInSheet?: (item: T) => number;
  formulaNames?: IOGridDataGridProps<T>['formulaNames'];
  onCellsMoved?: IOGridDataGridProps<T>['onCellsMoved'];
  onCellsCopied?: IOGridDataGridProps<T>['onCellsCopied'];
  copyOwner?: IOGridDataGridProps<T>['copyOwner'];
  isSpreadsheet?: boolean | undefined;
  onPasteOverflow?: IOGridDataGridProps<T>['onPasteOverflow'];
  /** Called when a cell is clicked during formula editing to insert a cell reference. */
  onFormulaInsertReference?: (reference: string) => boolean;
  /** Formula engine column of a column id (flat index), or -1. Defaults to the flat column lookup. */
  formulaCol?: (columnId: string) => number;
  /** Formula engine (sheet) row of a displayed row, or -1. Defaults to the display row. */
  formulaRow?: (rowIndex: number) => number;
  /** Formula hooks for the undo history (engine coordinates). */
  formulaCells?: UseUndoRedoFormulaCells<T>;
  /** Merged cells in the current view: selection grows to whole merges, copy/paste and keys treat each as one cell. */
  mergeLayout?: IMergeLayout | null;
}

export interface UseDataGridInteractionResult<T> {
  interaction: DataGridCellInteractionState;
  selectionRange: {
    startRow: number;
    startCol: number;
    endRow: number;
    endCol: number;
  } | null;
  setSelectionRange: (range: {
    startRow: number;
    startCol: number;
    endRow: number;
    endCol: number;
  } | null) => void;
  cutRange: {
    startRow: number;
    startCol: number;
    endRow: number;
    endCol: number;
  } | null;
  copyRange: {
    startRow: number;
    startCol: number;
    endRow: number;
    endCol: number;
  } | null;
  clearClipboardRanges: () => void;
  isDragging: boolean;
  /** The undo/redo wrapper around onCellValueChanged. Consumers need this for editing. */
  onCellValueChanged: ((event: {
    item: T;
    columnId: string;
    oldValue: unknown;
    newValue: unknown;
    rowIndex: number;
  // biome-ignore lint/suspicious/noConfusingVoidType: Existing void handlers remain compatible; false signals a rejected mutation.
  }) => boolean | void) | undefined;
  rawOnCellValueChanged?: (event: ICellValueChangedEvent<T>) => void;
  rawWriteSheetFormula?: (col: number, sheetRow: number, formula: string | null, displayRow: number) => void;
  canUndo: boolean;
  canRedo: boolean;
  /**
   * Set or clear a formula by (flat column, display row): mapped to the sheet
   * row and recorded for undo. Undefined when formulas are off.
   */
  // biome-ignore lint/suspicious/noConfusingVoidType: Existing void handlers remain compatible; false signals a rejected mutation.
  setFormula?: (col: number, row: number, formula: string | null, onAccepted?: () => void) => boolean | void;
  hasFormula?: (col: number, row: number) => boolean;
  /**
   * Set or clear a formula by (flat column, sheet row), recorded for undo like
   * an edit. `displayRow` is the displayed row (-1 when it is not displayed).
   */
  writeSheetFormula?: (col: number, sheetRow: number, formula: string | null, displayRow: number) => void;
  /** Group the following changes into one undo step until endBatch(). */
  beginBatch: () => void;
  endBatch: () => void;
  afterBatch: (action: () => void) => void;
  /**
   * Record an already-applied change (structure edit) in the grid's undo
   * history. No-op when the host owns undo (`onUndo`), whose history the grid can't write to.
   */
  recordAction: (action: UndoableAction) => void;
  /** Formula of a cell by (flat column, display row). Undefined when formulas are off. */
  getFormula?: (col: number, row: number) => string | undefined;
}

/**
 * Pointer down on a cell: bring focus into the grid before the active cell
 * changes. A cell that already holds focus keeps it, and the clicked cell takes
 * it when it is already the tab stop (no re-render follows to move it there);
 * otherwise the wrapper holds focus until useGridCellFocus moves it to the new
 * active cell after the render.
 */
function focusGridForPointer(wrapper: HTMLElement | null, e: React.MouseEvent): void {
  if (!wrapper) return;
  const focused = activeElementOf(wrapper);
  if (focused && focused.tagName === 'TD' && focused.hasAttribute('tabindex') && wrapper.contains(focused)) return;
  const cell = (e.currentTarget as Element | null)?.closest?.('td');
  if (!e.shiftKey && cell?.tabIndex === 0 && wrapper.contains(cell)) {
    cell.focus(cellFocusOptions(true));
    return;
  }
  wrapper.focus(cellFocusOptions(true));
}

/**
 * Manages cell selection, keyboard navigation, clipboard, fill handle, and undo/redo.
 * Extracted from useDataGridState for modularity.
 *
 * activeCell/setActiveCell and editingCell/setEditingCell are passed in from the
 * orchestrator level to avoid circular dependencies with useDataGridEditing.
 */
export function useDataGridInteraction<T>(
  params: UseDataGridInteractionParams<T>
): UseDataGridInteractionResult<T> {
  const {
    items,
    visibleCols,
    colOffset,
    hasCheckboxCol,
    visibleColumnCount,
    getRowId,
    editable,
    onCellValueChangedProp,
    onUndo: onUndoProp,
    onRedo: onRedoProp,
    canUndo: canUndoProp,
    canRedo: canRedoProp,
    cellSelection,
    rowSelection,
    selectedRowIds,
    editingCell,
    setEditingCell,
    activeCell,
    setActiveCell,
    handleRowCheckboxChange,
    setContextMenuPosition,
    wrapperRef,
    scrollToIndexRef,
    onKeyDown,
    onClipboardError,
    formulas,
    flatColumns,
    getFormula,
    hasFormula,
    setFormula,
    getFormulaValue,
    onFormulaInsertReference,
    formulaCells,
  } = params;

  const onFormulaInsertReferenceRef = useLatestRef(onFormulaInsertReference);
  const mergeLayout = params.mergeLayout ?? null;
  const mergeLayoutRef = useLatestRef(mergeLayout);
  const expandRange = useCallback(
    (range: ISelectionRange) => expandRangeToMerges(range, mergeLayoutRef.current),
    [mergeLayoutRef]
  );
  const isCoveredMergeCell = useCallback(
    (row: number, col: number) => isCoveredCell(mergeLayoutRef.current, row, col),
    [mergeLayoutRef]
  );
  const visibleColsRef = useLatestRef(visibleCols);
  const formulaColRef = useLatestRef(params.formulaCol);
  const formulaRowRef = useLatestRef(params.formulaRow);
  const { formulaNames } = params;
  const getSheetItemsRef = useLatestRef(params.getSheetItems);

  // Host-supplied undo/redo takes over from the internal stack.
  const onUndoPropRef = useLatestRef(onUndoProp);
  const onRedoPropRef = useLatestRef(onRedoProp);
  const hasHostUndo = onUndoProp != null;
  const hasHostRedo = onRedoProp != null;

  // With host-owned undo the host's history is the only one, so formula
  // changes must reach it too: every formula write is emitted as a value
  // change whose value is the formula text, and a value written over a formula
  // reports the formula as its old value. Undoing then writes the formula text
  // back into the host's data, and the engine (OGrid's formulasFromData)
  // follows the data. The internal stack records nothing in this mode.
  const hostFormulaHistory = usesHostFormulaHistory(hasHostUndo, formulaCells != null);

  // Wrap onCellValueChanged with undo/redo tracking
  const undoRedo = useUndoRedo<T>({
    onCellValueChanged: hostFormulaHistory ? undefined : onCellValueChangedProp,
    formulaCells: hostFormulaHistory ? undefined : formulaCells,
    historyKey: params.sheetKey, sourceGeneration: params.sourceGeneration,
  });
  const onCellValueChangedPropRef = useLatestRef(onCellValueChangedProp);
  const formulaCellsRef = useLatestRef(formulaCells);
  const hasCellValueChangedProp = onCellValueChangedProp != null;
  const hostValueChanged = useMemo(() => {
    if (!hostFormulaHistory || !hasCellValueChangedProp) return undefined;
    return (event: ICellValueChangedEvent<T>) => {
      const fc = formulaCellsRef.current;
      const cell = fc?.cellOf(event) ?? null;
      const oldFormula = cell ? fc?.getFormula(cell.col, cell.row) : undefined;
      if (cell && oldFormula !== undefined) fc?.setFormula(cell.col, cell.row, null);
      onCellValueChangedPropRef.current?.(oldFormula !== undefined ? { ...event, oldValue: oldFormula } : event);
      if (cell) fc?.onCellChanged?.(cell.col, cell.row);
    };
  }, [hostFormulaHistory, hasCellValueChangedProp, formulaCellsRef, onCellValueChangedPropRef]);
  const validationBatchRef = useLatestRef(params.validationBatch);
  const beginBatch = useCallback((atomic = false) => {
    const validation = validationBatchRef.current;
    if (validation) validation.beginBatch(undoRedo.beginBatch, undoRedo.endBatch, atomic);
    else undoRedo.beginBatch();
  }, [validationBatchRef, undoRedo.beginBatch, undoRedo.endBatch]);
  const endBatch = useCallback(() => {
    if (validationBatchRef.current) validationBatchRef.current.endBatch();
    else undoRedo.endBatch();
  }, [validationBatchRef, undoRedo.endBatch]);
  const afterBatch = useCallback((action: () => void) => {
    if (validationBatchRef.current) validationBatchRef.current.afterBatch(action);
    else action();
  }, [validationBatchRef]);
  const stage = useCallback((action: () => void, event?: ICellValueChangedEvent<T>) => {
    if (validationBatchRef.current) validationBatchRef.current.stage(action, event);
    else action();
  }, [validationBatchRef]);
  const rawOnCellValueChanged = hostValueChanged ?? undoRedo.onCellValueChanged;
  const validationGuardRef = useLatestRef(params.validationGuard);
  const rawValueRef = useLatestRef(rawOnCellValueChanged);
  const itemsRef = useLatestRef(items);
  const rowIndexRef = useLatestRef(params.rowIndexByRowId);
  const getRowIdRef = useLatestRef(params.getRowId);
  // A warning may outlive the display order in which the edit was proposed.
  // Rows of other pages, as Replace all edits them, have no place here to follow.
  const currentTarget = useCallback((id: RowId, item: T, displayRow: number) => {
    const fixed = displayRow < 0 || !rowIndexRef.current?.has(id);
    return () => {
      if (fixed) return { item, rowIndex: displayRow };
      const rowIndex = rowIndexRef.current?.get(id);
      const current = rowIndex === undefined ? undefined : itemsRef.current[rowIndex];
      return rowIndex === undefined || current === undefined ? null : { item: current, rowIndex };
    };
  }, [rowIndexRef, itemsRef]);
  const onCellValueChanged = useMemo(() => rawOnCellValueChanged ? (event: ICellValueChangedEvent<T>, onAccepted?: () => void) => {
    const id = getRowIdRef.current(event.item);
    const targetNow = currentTarget(id, event.item, event.rowIndex);
    const apply = () => {
      const target = targetNow();
      if (!target || !rawValueRef.current) return;
      rawValueRef.current(target.item === event.item && target.rowIndex === event.rowIndex ? event : { ...event, ...target });
      onAccepted?.();
    };
    if (validationGuardRef.current) return validationGuardRef.current(event, apply);
    apply(); return true;
  } : undefined, [rawOnCellValueChanged, rawValueRef, validationGuardRef, currentTarget, getRowIdRef]);
  const internalUndo = undoRedo.undo;
  const internalRedo = undoRedo.redo;
  const undo = useCallback(
    () => (onUndoPropRef.current ?? internalUndo)(),
    [onUndoPropRef, internalUndo]
  );
  const redo = useCallback(
    () => (onRedoPropRef.current ?? internalRedo)(),
    [onRedoPropRef, internalRedo]
  );
  const canUndo = resolveUndoAvailability(canUndoProp, hasHostUndo, undoRedo.canUndo);
  const canRedo = resolveUndoAvailability(canRedoProp, hasHostRedo, undoRedo.canRedo);

  // Formula access for the clipboard, fill handle and editor, which address
  // cells by (flat column, display row): the row is mapped to the sheet row,
  // and writes are recorded for undo.
  const hasFormulaCells = formulaCells != null;
  const undoSetFormula = undoRedo.setFormula;
  const flatColumnsRef = useLatestRef(flatColumns);
  // Host-owned history: write the formula and emit it as a value change (see above).
  const hostSetFormula = useCallback((col: number, row: number, formula: string | null, displayRow: number) => {
    const fc = formulaCellsRef.current;
    if (!fc) return;
    const oldFormula = fc.getFormula(col, row) || null;
    const newFormula = formula || null;
    if (oldFormula === newFormula) return;
    const item = displayRow < 0 ? getSheetItemsRef.current?.()[row] : itemsRef.current[displayRow];
    const colDef = flatColumnsRef.current?.[col];
    if (item === undefined || !colDef) return;
    const raw = getCellValue<T>(item, colDef);
    // Clearing a formula leaves the cell's plain value (never stale formula text).
    const plain = typeof raw === 'string' && raw.startsWith('=') ? '' : raw;
    onCellValueChangedPropRef.current?.({
      item,
      columnId: colDef.columnId,
      rowIndex: displayRow,
      oldValue: oldFormula ?? plain,
      newValue: newFormula ?? plain,
    });
    // Let the host invalidate its previous output before publishing the new
    // formula's result; document edits and their cache snapshots stay atomic.
    fc.setFormula(col, row, newFormula);
  }, [formulaCellsRef, itemsRef, flatColumnsRef, onCellValueChangedPropRef, getSheetItemsRef]);
  const rawWriteSheetFormula = useMemo(() => {
    if (!formulas) return undefined;
    return hostFormulaHistory
      ? hostSetFormula
      : hasFormulaCells ? (col: number, r: number, formula: string | null) => undoSetFormula(col, r, formula)
      : setFormula ? (col: number, r: number, formula: string | null) => setFormula(col, r, formula)
      : undefined;
  }, [formulas, hostFormulaHistory, hostSetFormula, hasFormulaCells, undoSetFormula, setFormula]);
  const rawFormulaRef = useLatestRef(rawWriteSheetFormula);
  const writeSheetFormula = useMemo(() => rawWriteSheetFormula ? (col: number, row: number, formula: string | null, displayRow: number, onAccepted?: () => void) => {
    const item = displayRow < 0 ? getSheetItemsRef.current?.()[row] : itemsRef.current[displayRow];
    const column = flatColumnsRef.current?.[col];
    if (item === undefined || !column) return false;
    const id = getRowIdRef.current(item);
    const targetNow = currentTarget(id, item, displayRow);
    const apply = () => {
      const target = targetNow();
      if (!target || !rawFormulaRef.current) return;
      const sheetRow = target.rowIndex < 0 ? row : formulaRowRef.current?.(target.rowIndex) ?? target.rowIndex;
      if (sheetRow < 0) return;
      rawFormulaRef.current(col, sheetRow, formula, target.rowIndex);
      onAccepted?.();
    };
    if (formula !== null && validationGuardRef.current) {
      return validationGuardRef.current({ item, columnId: column.columnId, rowIndex: displayRow, oldValue: getCellValue<T>(item, column), newValue: formula }, apply, false, row);
    }
    stage(apply, { item, columnId: column.columnId, rowIndex: displayRow, oldValue: getCellValue<T>(item, column), newValue: formula });
    return true;
  } : undefined, [rawWriteSheetFormula, rawFormulaRef, itemsRef, getSheetItemsRef, flatColumnsRef, validationGuardRef, stage, currentTarget, formulaRowRef, getRowIdRef]);
  const internalRecordAction = undoRedo.recordAction;
  const recordAction = useCallback(
    (action: UndoableAction) => {
      if (!hasHostUndo) internalRecordAction(action);
    },
    [hasHostUndo, internalRecordAction]
  );
  const viewFormulas = useMemo(() => {
    if (!formulas) return undefined;
    const toRow = (row: number) => formulaRowRef.current?.(row) ?? row;
    const write = writeSheetFormula;
    return {
      getFormula: getFormula && ((col: number, row: number) => {
        const r = toRow(row);
        return r >= 0 ? getFormula(col, r) : undefined;
      }),
      hasFormula: hasFormula && ((col: number, row: number) => {
        const r = toRow(row);
        return r >= 0 && hasFormula(col, r);
      }),
      getFormulaValue: getFormulaValue && ((col: number, row: number) => {
        const r = toRow(row);
        return r >= 0 ? getFormulaValue(col, r) : undefined;
      }),
      setFormula: write && ((col: number, row: number, formula: string | null, onAccepted?: () => void) => {
        const r = toRow(row);
        return r >= 0 ? write(col, r, formula, row, onAccepted) : false;
      }),
    };
  }, [formulas, getFormula, hasFormula, getFormulaValue, formulaRowRef, writeSheetFormula]);

  const {
    selectionRange,
    setSelectionRange,
    handleCellMouseDown: handleCellMouseDownBase,
    handleSelectAllCells,
    isDragging,
  } = useCellSelection({
    colOffset,
    rowCount: items.length,
    visibleColCount: visibleCols.length,
    setActiveCell,
    wrapperRef,
    activeCell,
    expandRange,
  });

  // References in formulas follow the cells they name when those move.
  const moveStateRef = useLatestRef({ onCellsMoved: params.onCellsMoved, getAllFormulas: params.getAllFormulas, formulaNames, sheetName: params.sheetName });
  /** A cell on screen by its place in the sheet. Numbers past the end count on into all rows and columns of the sheet. */
  const placeInSheet = useCallback((row: number, column: number) => {
    const visible = visibleColsRef.current;
    const id = (visible[column] ?? flatColumnsRef.current?.[column - visible.length])?.columnId;
    const hiddenRow = row - itemsRef.current.length;
    return { col: id === undefined ? -1 : formulaColRef.current?.(id) ?? column, row: hiddenRow >= 0 ? hiddenRow : formulaRowRef.current?.(row) ?? row };
  }, [visibleColsRef, flatColumnsRef, itemsRef, formulaColRef, formulaRowRef]);
  const onCellsMoved = useCallback((moved: IMovedCell[]) => {
    const { onCellsMoved: report, getAllFormulas, formulaNames: names, sheetName } = moveStateRef.current;
    const cells = moved
      .map(({ fromRow, fromCol, toRow, toCol }) => ({ from: placeInSheet(fromRow, fromCol), to: placeInSheet(toRow, toCol) }))
      .filter(({ from, to }) => Math.min(from.col, from.row, to.col, to.row) >= 0 && (from.col !== to.col || from.row !== to.row));
    if (cells.length === 0) return;
    if (report) { report({ cells }); return; }
    const formulas = getAllFormulas?.();
    if (!formulas?.length) return;
    const newPlaces = new Map(cells.map(({ from, to }) => [`${from.col},${from.row}`, to]));
    const displayRows = new Map<number, number>();
    itemsRef.current.forEach((_, row) => { displayRows.set(formulaRowRef.current?.(row) ?? row, row); });
    const isThisSheet = (sheet: string | undefined) => sheet === undefined || sheet.toUpperCase() === sheetName?.toUpperCase();
    for (const { col, row, formula } of formulas) {
      const next = moveFormulaReferences(formula, (cell, sheet) => isThisSheet(sheet) ? newPlaces.get(`${cell.col},${cell.row}`) : undefined, { names });
      if (next !== formula) rawFormulaRef.current?.(col, row, next, displayRows.get(row) ?? -1);
    }
  }, [moveStateRef, placeInSheet, formulaRowRef, itemsRef, rawFormulaRef]);

  const onCellsCopiedRef = useLatestRef(params.onCellsCopied);
  const onCellsCopied = useCallback((copied: ICopiedPlace[], sheet?: string) => {
    const cells = copied.map(({ from, toRow, toCol }) => ({ from, to: placeInSheet(toRow, toCol) })).filter(({ from, to }) => Math.min(from.col, from.row, to.col, to.row) >= 0);
    if (cells.length) onCellsCopiedRef.current?.({ cells, ...(sheet === undefined ? {} : { sheet }) });
  }, [onCellsCopiedRef, placeInSheet]);
  const onFilled = useCallback((range: ISelectionRange, source: ISelectionRange) => {
    if (!onCellsCopiedRef.current) return;
    const copied: ICopiedPlace[] = [];
    const [height, width] = [source.endRow - source.startRow + 1, source.endCol - source.startCol + 1];
    const tiled = (index: number, start: number, size: number) => start + ((index - start) % size + size) % size;
    for (let toRow = range.startRow; toRow <= range.endRow; toRow++) {
      const item = itemsRef.current[toRow];
      for (let toCol = range.startCol; toCol <= range.endCol; toCol++) {
        const [row, col] = [tiled(toRow, source.startRow, height), tiled(toCol, source.startCol, width)];
        const [from, to] = [visibleColsRef.current[col], visibleColsRef.current[toCol]];
        if ((row === toRow && col === toCol) || item === undefined || !from || !to || isCoveredMergeCell?.(toRow, toCol) || !areFillCompatible(from, to) || !isColumnEditable<T>(to, item)) continue;
        copied.push({ from: placeInSheet(row, col), toRow, toCol });
      }
    }
    afterBatch(() => onCellsCopied(copied));
  }, [onCellsCopiedRef, itemsRef, visibleColsRef, isCoveredMergeCell, placeInSheet, afterBatch, onCellsCopied]);

  const formulaRowForClipboard = useCallback((row: number) => formulaRowRef.current?.(row) ?? row, [formulaRowRef]);
  const {
    handleCopy, handleCut, handleCopyEvent, handleCutEvent, handlePaste, handlePasteEvent,
    handlePasteValues: handlePasteValuesAsync, armPasteValues, cutRange, copyRange, clearClipboardRanges,
  } = useClipboard({
    items, loadedRowIndexes: params.loadedRowIndexes, currentPage: params.currentPage,
    getRowId,
    onClipboardError,
    afterBatch,
    onCutClear: (event, sheetRow) => {
      const col = sheetRow === undefined ? -1 : formulaColRef.current?.(event.columnId) ?? -1;
      if (sheetRow !== undefined && col >= 0 && hasFormula?.(col, sheetRow)) rawFormulaRef.current?.(col, sheetRow, null, -1);
      rawValueRef.current?.(event);
    },
    getSheetItems: params.getSheetItems,
    getRowsBelow: params.getRowsBelow,
    isCoveredOffPage: params.isCoveredOffPage,
    rowInSheet: params.rowInSheet,
    getSheetFormula: getFormula,
    setSheetFormula: writeSheetFormula,
    onCellsMoved,
    onCellsCopied: params.onCellsCopied && onCellsCopied,
    copyOwner: params.copyOwner,
    onPasteOverflow: params.onPasteOverflow,
    sheetName: params.sheetName,
    previewCutClears: read => validationBatchRef.current?.previewClears(read),
    visibleCols,
    colOffset,
    selectionRange,
    activeCell,
    editable,
    onCellValueChanged,
    beginBatch,
    endBatch,
    formulas,
    flatColumns,
    getFormula: viewFormulas?.getFormula,
    hasFormula: viewFormulas?.hasFormula,
    setFormula: viewFormulas?.setFormula,
    getFormulaValue: viewFormulas?.getFormulaValue,
    formulaRow: formulaRowForClipboard,
    sheetKey: params.sheetKey,
    formulaNames,
    isCoveredCell: isCoveredMergeCell,
  });
  const handlePasteValues = useCallback(() => { void handlePasteValuesAsync(); }, [handlePasteValuesAsync]);

  // ── Drag-and-drop edit routing ──────────────────────────────────────────
  // Range move and default cell drop produce the same `ICellValueChangedEvent`s
  // as cut/paste, so they reuse valueParser, formula shifting and undo here.
  const flatColIndexById = useMemo(
    () => (flatColumns ? new Map(flatColumns.map((c, i) => [c.columnId, i] as const)) : null),
    [flatColumns],
  );
  const moveFormulaOptions = useMemo(() => {
    if (!viewFormulas || !flatColumns) return undefined;
    return {
      colOffset,
      flatColumns,
      getFormula: viewFormulas.getFormula,
      hasFormula: viewFormulas.hasFormula,
      setFormula: viewFormulas.setFormula,
      formulaRow: (row: number) => formulaRowRef.current?.(row) ?? row,
      names: formulaNames,
    };
  }, [viewFormulas, flatColumns, colOffset, formulaRowRef, formulaNames]);
  const moveFormulaSource = useMemo(() => {
    if (!moveFormulaOptions || !selectionRange || !flatColIndexById) return undefined;
    const norm = normalizeSelectionRange(selectionRange);
    const sheetRows: number[] = [];
    const flatCols: number[] = [];
    for (let r = norm.startRow; r <= norm.endRow; r++) sheetRows.push(moveFormulaOptions.formulaRow(r));
    for (let c = norm.startCol; c <= norm.endCol; c++) {
      const col = visibleCols[c];
      flatCols.push(col ? (flatColIndexById.get(col.columnId) ?? -1) : -1);
    }
    return { sheetRows, flatCols };
  }, [moveFormulaOptions, selectionRange, visibleCols, flatColIndexById]);

  const applyDragEdits = useCallback(
    (generate: () => ICellValueChangedEvent<T>[], atomic = false, isClear?: (event: ICellValueChangedEvent<T>) => boolean) => {
      if (!editable) return;
      beginBatch(atomic);
      try {
        // Generation may write formulas; those and all value changes share
        // one history entry even if a parser or consumer callback throws.
        for (const event of generate()) {
          if (isClear?.(event)) stage(() => rawValueRef.current?.(event), event);
          else onCellValueChanged?.(event);
        }
      } finally {
        endBatch();
      }
    },
    [editable, onCellValueChanged, beginBatch, endBatch, stage, rawValueRef],
  );

  const moveRangeTo = useCallback(
    (targetRow: number, targetCol: number, copy: boolean) => {
      if (!selectionRange) return;
      const source = normalizeSelectionRange(selectionRange);
      const destination = { startRow: targetRow, endRow: targetRow + source.endRow - source.startRow, startCol: targetCol, endCol: targetCol + source.endCol - source.startCol };
      const isClear = (event: ICellValueChangedEvent<T>) => {
        const col = visibleCols.findIndex(c => c.columnId === event.columnId);
        return !copy && event.rowIndex >= source.startRow && event.rowIndex <= source.endRow && col >= source.startCol && col <= source.endCol
          && !(event.rowIndex >= destination.startRow && event.rowIndex <= destination.endRow && col >= destination.startCol && col <= destination.endCol);
      };
      applyDragEdits(() => {
        const movedFormulas: string[] = [];
        const events = moveCellRange({
          items, visibleCols, source: selectionRange, targetRow, targetCol, copy,
          formulaOptions: moveFormulaOptions && {
            ...moveFormulaOptions,
            setFormula: (col, row, formula) => {
              if (formula !== null) movedFormulas.push(`${row}|${moveFormulaOptions.flatColumns[col]?.columnId}`);
              return moveFormulaOptions.setFormula?.(col, row, formula);
            },
          },
          formulaSource: moveFormulaSource,
          isCoveredCell: isCoveredMergeCell,
        });
        afterBatch(() => {
          const cells = resolveCutMoves({
            cut: captureCutSource(source, items, visibleCols, getRowId, ''), text: '',
            pasteEvents: events.filter((event) => !isClear(event)), pastedFormulaCells: movedFormulas,
            anchorRow: targetRow, anchorCol: targetCol, items, visibleCols, rowKeyOf: getRowId, copy,
          });
          if (copy) onCellsCopied(cells.map(({ fromRow, fromCol, toRow, toCol }) => ({ from: placeInSheet(fromRow, fromCol), toRow, toCol })));
          else onCellsMoved(cells);
        });
        return events;
      }, true, isClear);
    },
    [selectionRange, items, visibleCols, moveFormulaOptions, moveFormulaSource, isCoveredMergeCell, applyDragEdits, afterBatch, onCellsMoved, onCellsCopied, placeInSheet, getRowId],
  );

  const dropTextAt = useCallback(
    (rowIndex: number, colIndex: number, text: string) => {
      applyDragEdits(() => applyPastedValues(
        parseTsvClipboard(text), rowIndex, colIndex, items, visibleCols,
        moveFormulaOptions && {
          colOffset: moveFormulaOptions.colOffset,
          flatColumns: moveFormulaOptions.flatColumns,
          setFormula: moveFormulaOptions.setFormula,
          formulaRow: moveFormulaOptions.formulaRow,
          names: moveFormulaOptions.names,
        },
        isCoveredMergeCell,
      ));
    },
    [items, visibleCols, moveFormulaOptions, isCoveredMergeCell, applyDragEdits],
  );

  const handleCellMouseDown = useCallback(
    (e: React.MouseEvent, rowIndex: number, globalColIndex: number): boolean => {
      if (e.button !== 0) return false;

      // When a formula is being edited in the formula bar, clicking a cell inserts
      // its reference (e.g. "A1") into the formula instead of navigating.
      const insertRef = onFormulaInsertReferenceRef.current;
      if (insertRef) {
        const dataColIndex = globalColIndex - colOffset;
        const col = visibleColsRef.current[dataColIndex];
        // The reference names the cell's sheet coordinates, not its place on screen.
        const sheetCol = col ? (formulaColRef.current?.(col.columnId) ?? dataColIndex) : -1;
        const sheetRow = formulaRowRef.current?.(rowIndex) ?? rowIndex;
        if (sheetCol >= 0 && sheetRow >= 0) {
          const ref = formatCellReference(sheetCol, sheetRow + 1);
          if (insertRef(ref)) {
            e.preventDefault();
            return true; // Reference inserted  -  skip normal cell selection
          }
        }
      }

      focusGridForPointer(wrapperRef.current, e);
      // Clicking another cell keeps a pending cut/copy (Excel behavior), so
      // "cut, click the destination, paste" moves the cells. Escape clears it.
      handleCellMouseDownBase(e, rowIndex, globalColIndex);
      return false;
    },
    [handleCellMouseDownBase, wrapperRef, onFormulaInsertReferenceRef, colOffset, visibleColsRef, formulaColRef, formulaRowRef]
  );

  // Right-clicking a cell outside the selection selects it: the menu is about the cell that was clicked.
  const selectionRangeRef = useLatestRef(selectionRange);
  const selectForMenu = useCallback((rowIndex: number, globalColIndex: number) => {
    const col = globalColIndex - colOffset;
    if (col < 0) return;
    const selected = selectionRangeRef.current && normalizeSelectionRange(selectionRangeRef.current);
    if (selected && rowIndex >= selected.startRow && rowIndex <= selected.endRow && col >= selected.startCol && col <= selected.endCol) return;
    setSelectionRange({ startRow: rowIndex, startCol: col, endRow: rowIndex, endCol: col });
    setActiveCell({ rowIndex, columnIndex: globalColIndex });
  }, [colOffset, selectionRangeRef, setSelectionRange, setActiveCell]);

  const fillFormulaOptions = useMemo<IFillFormulaOptions<T> | undefined>(() => {
    if (!viewFormulas || !flatColumns) return undefined;
    const formulaRow = (row: number) => formulaRowRef.current?.(row) ?? row;
    return { flatColumns, ...viewFormulas, formulaRow, names: formulaNames };
  }, [viewFormulas, flatColumns, formulaRowRef, formulaNames]);

  const { handleFillHandleMouseDown, handleFillHandleDoubleClick, fillDown, fillRight } = useFillHandleInternal({
    items,
    visibleCols,
    editable,
    onCellValueChanged,
    selectionRange,
    setSelectionRange,
    setActiveCell,
    colOffset,
    wrapperRef,
    beginBatch,
    endBatch,
    formulaOptions: fillFormulaOptions,
    onFilled,
    isCoveredCell: isCoveredMergeCell,
  });

  const { handleGridKeyDown, handleGridPaste, handleGridCopy, handleGridCut } = useKeyboardNavigation({
    data: { items, visibleCols, colOffset, hasCheckboxCol, visibleColumnCount, getRowId, mergeLayout, loadedRowIndexes: params.loadedRowIndexes, isSpreadsheet: params.isSpreadsheet },
    state: { activeCell, selectionRange, editingCell, selectedRowIds },
    handlers: { setActiveCell, setSelectionRange, setEditingCell, handleRowCheckboxChange, handleCopyEvent, handleCutEvent, handlePasteEvent, armPasteValues, setContextMenu: setContextMenuPosition, onUndo: undo, onRedo: redo, clearClipboardRanges, beginBatch, endBatch, setPendingEditorValue: params.setPendingEditorValue },
    features: { editable, onCellValueChanged, rowSelection: rowSelection ?? 'none', wrapperRef, scrollToIndexRef, onKeyDown, onRowReorderKeyDown: params.onRowReorderKeyDown, fillDown, fillRight },
  });

  const editingCellRef = useLatestRef(editingCell);
  useEffect(() => {
    if (!cellSelection) return;
    const doc = wrapperRef.current?.ownerDocument;
    if (!doc) return;

    // Firefox targets the body for native clipboard events when a focused
    // grid cell has no text caret. Those events cannot bubble to the grid.
    const onClipboard = (event: ClipboardEvent) => {
      if (event.defaultPrevented || event.target !== doc.body || editingCellRef.current != null) return;
      const wrapper = wrapperRef.current;
      const focused = doc.activeElement;
      if (!wrapper || !focused) return;
      if (focused !== wrapper && (!focused.matches('tbody td[tabindex]') || focused.closest('[data-ogrid-scroll-container]') !== wrapper)) return;

      if (event.type === 'copy') handleCopyEvent(event);
      else if (event.type === 'cut') handleCutEvent(event);
      else handlePasteEvent(event);
    };

    doc.addEventListener('copy', onClipboard);
    doc.addEventListener('cut', onClipboard);
    doc.addEventListener('paste', onClipboard);
    return () => {
      doc.removeEventListener('copy', onClipboard);
      doc.removeEventListener('cut', onClipboard);
      doc.removeEventListener('paste', onClipboard);
    };
  }, [cellSelection, editingCellRef, handleCopyEvent, handleCutEvent, handlePasteEvent, wrapperRef]);

  const hasCellSelection = selectionRange != null || activeCell != null;

  const interactionState = useMemo<DataGridCellInteractionState>(() => ({
    activeCell: cellSelection ? activeCell : null,
    setActiveCell: cellSelection ? setActiveCell : (NOOP as typeof setActiveCell),
    selectionRange: cellSelection ? selectionRange : null,
    setSelectionRange: cellSelection ? setSelectionRange : (NOOP as typeof setSelectionRange),
    handleCellMouseDown: cellSelection ? handleCellMouseDown : NOOP_MOUSE,
    handleSelectAllCells: cellSelection ? handleSelectAllCells : NOOP,
    selectForMenu: cellSelection ? selectForMenu : NOOP,
    hasCellSelection: cellSelection ? hasCellSelection : false,
    handleGridKeyDown: cellSelection ? handleGridKeyDown : (NOOP_KEY as typeof handleGridKeyDown),
    handleGridPaste: cellSelection ? handleGridPaste : (NOOP as typeof handleGridPaste),
    handleGridCopy: cellSelection ? handleGridCopy : (NOOP as typeof handleGridCopy),
    handleGridCut: cellSelection ? handleGridCut : (NOOP as typeof handleGridCut),
    handleFillHandleMouseDown: cellSelection ? handleFillHandleMouseDown : (NOOP as typeof handleFillHandleMouseDown),
    handleFillHandleDoubleClick: cellSelection ? handleFillHandleDoubleClick : (NOOP as typeof handleFillHandleDoubleClick),
    handlePasteValues: cellSelection ? handlePasteValues : NOOP,
    handleCopy: cellSelection ? handleCopy : NOOP,
    handleCut: cellSelection ? handleCut : NOOP,
    handlePaste: cellSelection ? handlePaste : (NOOP_ASYNC as typeof handlePaste),
    cutRange: cellSelection ? cutRange : null,
    copyRange: cellSelection ? copyRange : null,
    clearClipboardRanges: cellSelection ? clearClipboardRanges : NOOP,
    moveRangeTo: cellSelection ? moveRangeTo : (NOOP_MOVE_RANGE as typeof moveRangeTo),
    dropTextAt,
    canUndo,
    canRedo,
    onUndo: undo,
    onRedo: redo,
    isDragging: cellSelection ? isDragging : false,
  }), [
    cellSelection, activeCell, setActiveCell, selectionRange, setSelectionRange,
    handleCellMouseDown, handleSelectAllCells, selectForMenu, hasCellSelection, handleGridKeyDown, handleGridPaste, handleGridCopy, handleGridCut,
    handleFillHandleMouseDown, handleFillHandleDoubleClick, handlePasteValues, handleCopy, handleCut, handlePaste, cutRange, copyRange,
    clearClipboardRanges, moveRangeTo, dropTextAt, canUndo, canRedo, undo, redo,
    isDragging,
  ]);

  return {
    interaction: interactionState,
    selectionRange,
    setSelectionRange,
    cutRange,
    copyRange,
    clearClipboardRanges,
    isDragging,
    onCellValueChanged,
    canUndo,
    canRedo,
    setFormula: viewFormulas?.setFormula,
    hasFormula: viewFormulas?.hasFormula,
    writeSheetFormula,
    rawWriteSheetFormula, rawOnCellValueChanged,
    beginBatch,
    endBatch,
    afterBatch,
    recordAction,
    getFormula: viewFormulas?.getFormula,
  };
}
