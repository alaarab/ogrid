import { useCallback, useMemo, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import {
  createStructureColumn,
  flattenColumns,
  insertColumnAt,
  insertRowsAt,
  removeColumnById,
  restoreColumns,
  removeRowsById,
  restoreRemovedRows,
  type IDataValidationRule,
  type IRemovedRow,
  type IColumnDef as ICoreColumnDef,
} from '@alaarab/ogrid-core';
import { shiftFormulaCells, shiftFormulaReferences, adjustFormulaReferences, type StructureAxis } from '@alaarab/ogrid-core/formula';
import { useLatestRef } from './useLatestRef';
import type { InsertPlace } from './rowOrderSnapshot';
import type { SheetRowOrder } from '../types/dataGridTypes';
import type { UseFormulaEngineResult } from './useFormulaEngine';
import type {
  IColumnDef,
  IColumnGroupDef,
  IColumnsChangeEvent,
  IGridEditBridge,
  IGridStructureActions,
  IOGridProps,
  IRowsChangeEvent,
  RowId,
} from '../types';

type ColumnTree<T> = (IColumnDef<T> | IColumnGroupDef<T>)[];
type FormulaList = Array<{ col: number; row: number; formula: string }>;
/** Formula snapshots taken around a structure edit, restored on undo/redo. */
type EditSnapshot<T> = { formulas?: FormulaList; validations: IDataValidationRule<T>[]; rowOrder?: RowId[]; dropped?: RowId[] };
type MetadataShift<T> = { before: EditSnapshot<T>; after: EditSnapshot<T> };

export interface UseOGridStructureEditsParams<T> {
  props: Pick<IOGridProps<T>, 'data' | 'columns' | 'allowStructureEdits' | 'onRowsChange' | 'onColumnsChange' | 'createRow'>;
  isServerSide: boolean;
  /** The client-side rows (`data`, or rows set through `setRowData`). */
  displayData: T[];
  /** With row dragging, sheet positions can differ from positions in the data. */
  preservedRowOrder?: SheetRowOrder;
  /** Stable while the current sort is unchanged. */
  sortModel?: IOGridProps<T>['sortModel'];
  setInternalData: Dispatch<SetStateAction<T[]>>;
  getRowId: (item: T) => RowId;
  /** Bumped before rows change so the row-order snapshot treats the change as an edit, not a new dataset. */
  editVersionRef: { current: number };
  /** Bumped before rows are inserted or deleted, so the next data change re-sorts and new rows show in place. */
  structureVersionRef: { current: number };
  /** Set to the row that new rows go next to, or null when only their place in the data is known. */
  insertPlaceRef: { current: InsertPlace | 'resort' | null };
  /** Selected rows, which deleted ones leave. */
  selection: { selectedRows: ReadonlySet<RowId>; commit: (rowIds: Iterable<RowId>) => void };
  /** Controlled `columnOrder` prop, the effective order, and its writers. */
  columnOrder: string[] | undefined;
  effectiveColumnOrder: string[] | undefined;
  setInternalColumnOrder: Dispatch<SetStateAction<string[] | undefined>>;
  onColumnOrderChange?: (order: string[]) => void;
  formulaEngine: Pick<UseFormulaEngineResult, 'enabled' | 'getAllFormulas' | 'loadFormulas' | 'names'>;
  /** Engine follows formula text in the data (host-owned undo): leave its formulas alone. */
  formulasFollowData: boolean;
  validationRules: { rules: IDataValidationRule<T>[]; change: (rules: IDataValidationRule<T>[]) => void };
  /** Rows of the sheet above the data, which formulas count. */
  rowsAbove?: number;
  /** The grid's edit path and undo history (filled by the table). */
  bridgeRef: MutableRefObject<IGridEditBridge<T> | null>;
}

export interface UseOGridStructureEditsResult<T> {
  insertRows: (index: number, rows?: T[]) => void;
  deleteRows: (rowIds: RowId[]) => void;
  insertColumn: (index: number, column?: ICoreColumnDef<T>) => void;
  deleteColumn: (columnId: string) => void;
  /** Menu actions for the table; undefined unless `allowStructureEdits` is on. */
  structureActions: IGridStructureActions<T> | undefined;
}

function warn(message: string): void {
  console.warn(`[OGrid] ${message}`);
}

/**
 * Structure edits for OGrid: insert/delete rows and columns. OGrid's `data`
 * and `columns` are props, so changes are reported through `onRowsChange` /
 * `onColumnsChange` with the complete new array (rows set via `setRowData`
 * update in place). Each edit is one step in the grid's undo history and moves
 * formulas (cells and references) the way a spreadsheet does.
 */
export function useOGridStructureEdits<T>(params: UseOGridStructureEditsParams<T>): UseOGridStructureEditsResult<T> {
  const {
    props, isServerSide, displayData, setInternalData, getRowId, editVersionRef, structureVersionRef, insertPlaceRef, selection,
    columnOrder, effectiveColumnOrder, setInternalColumnOrder, onColumnOrderChange,
    formulaEngine, formulasFollowData, bridgeRef, validationRules, rowsAbove = 0, preservedRowOrder,
  } = params;
  const { allowStructureEdits, createRow } = props;
  const dataControlled = props.data !== undefined;
  const canEditRows = !isServerSide && (!dataControlled || props.onRowsChange != null);
  const canEditColumns = props.onColumnsChange != null;

  // Working copies: several edits in one tick (before the host re-renders with
  // the new arrays) build on each other. A new prop value resets them.
  const dataRef = useRef(displayData);
  const dataSeenRef = useRef(displayData);
  if (dataSeenRef.current !== displayData) {
    dataSeenRef.current = displayData;
    dataRef.current = displayData;
  }
  const columnsRef = useRef(props.columns as ColumnTree<T>);
  const columnsSeenRef = useRef(props.columns);
  if (columnsSeenRef.current !== props.columns) {
    columnsSeenRef.current = props.columns;
    columnsRef.current = props.columns as ColumnTree<T>;
  }
  const orderRef = useRef(effectiveColumnOrder);
  const orderSeenRef = useRef(effectiveColumnOrder);
  if (orderSeenRef.current !== effectiveColumnOrder) {
    orderSeenRef.current = effectiveColumnOrder;
    orderRef.current = effectiveColumnOrder;
  }

  const latest = useLatestRef({
    dataControlled, canEditRows, canEditColumns, createRow, getRowId,
    onRowsChange: props.onRowsChange, onColumnsChange: props.onColumnsChange,
    columnOrder, onColumnOrderChange, formulaEngine, formulasFollowData, sortModel: params.sortModel,
  });

  const selectionRef = useLatestRef(selection);
  const validationRef = useLatestRef(validationRules.rules);
  const validationChangeRef = useLatestRef(validationRules.change);
  // --- Formulas and validation ---
  const shiftMetadata = useCallback(
    (shifts: ReadonlyArray<{ axis: StructureAxis; at: number; count: number }>, rowOrder?: RowId[], dropped?: RowId[]): MetadataShift<T> => {
      const { formulaEngine: engine, formulasFollowData: followData } = latest.current;
      const before: EditSnapshot<T> = { formulas: engine.enabled && !followData ? engine.getAllFormulas() : undefined, validations: validationRef.current };
      if (preservedRowOrder && rowOrder) {
        before.rowOrder = preservedRowOrder.current;
        preservedRowOrder.current = rowOrder;
        before.dropped = preservedRowOrder.dropped ?? undefined;
        if (dropped) preservedRowOrder.setDropped?.(dropped);
      }
      let rules = before.validations, formulas = before.formulas;
      const columns = flattenColumns(columnsRef.current).map(c => c.columnId);
      for (const shift of shifts) {
        const at = shift.axis === 'row' ? shift.at + rowsAbove : shift.at;
        if (formulas) formulas = shiftFormulaCells(formulas, shift.axis, at, shift.count, { names: engine.names });
        // A host whose formulas follow data owns the workbook metadata and
        // structural undo too. It shifts validations in the same transaction.
        if (!followData) rules = shiftValidationRules(rules, columns, shift.axis, at, shift.count, engine.names);
        if (shift.axis === 'col') {
          if (shift.count < 0) columns.splice(shift.at, -shift.count);
          else columns.splice(shift.at, 0, ...Array.from({ length: shift.count }, (_, i) => `__inserted_${i}`));
        }
      }
      if (formulas) engine.loadFormulas(formulas);
      if (rules !== before.validations) { validationRef.current = rules; validationChangeRef.current(rules); }
      return { before, after: { formulas, validations: rules, rowOrder, dropped } };
    }, [latest, validationRef, validationChangeRef, rowsAbove, preservedRowOrder]
  );
  const restoreMetadata = useCallback((snapshot: EditSnapshot<T>) => {
    if (preservedRowOrder && snapshot.rowOrder) preservedRowOrder.current = snapshot.rowOrder;
    if (snapshot.dropped) preservedRowOrder?.setDropped?.(snapshot.dropped);
    if (snapshot.formulas) latest.current.formulaEngine.loadFormulas(snapshot.formulas);
    if (snapshot.validations !== validationRef.current) {
      validationRef.current = snapshot.validations;
      validationChangeRef.current(snapshot.validations);
    }
  }, [latest, validationRef, validationChangeRef, preservedRowOrder]);
  const record = useCallback((undo: () => void, redo: () => void) => {
    bridgeRef.current?.recordUndoable({ undo, redo });
  }, [bridgeRef]);

  // --- Rows (data only; formulas and undo are handled by the callers) ---
  const emitRows = useCallback((next: T[], event: IRowsChangeEvent<T>) => {
    editVersionRef.current++;
    structureVersionRef.current++;
    dataRef.current = next;
    if (!latest.current.dataControlled) setInternalData(next);
    latest.current.onRowsChange?.(event);
  }, [editVersionRef, structureVersionRef, latest, setInternalData]);

  const putRows = useCallback((at: number, rows: T[]) => {
    const next = insertRowsAt(dataRef.current, at, rows);
    emitRows(next, { type: 'insert', rows, indexes: rows.map((_, i) => at + i), data: next });
  }, [emitRows]);

  const restoreRows = useCallback((removed: IRemovedRow<T>[]) => {
    const next = restoreRemovedRows(dataRef.current, removed);
    emitRows(next, { type: 'insert', rows: removed.map((r) => r.row), indexes: removed.map((r) => r.index), data: next });
  }, [emitRows]);

  const takeRows = useCallback((rowIds: RowId[]): IRemovedRow<T>[] => {
    const { data: next, removed } = removeRowsById(dataRef.current, rowIds, latest.current.getRowId);
    if (removed.length > 0) {
      emitRows(next, { type: 'delete', rows: removed.map((r) => r.row), indexes: removed.map((r) => r.index), data: next });
    }
    return removed;
  }, [emitRows, latest]);

  const insertRowsInternal = useCallback((index: number, rows: T[], place: InsertPlace | null) => {
    const at = Math.max(0, Math.min(dataRef.current.length, Math.trunc(index) || 0));
    const ids = rows.map((r) => latest.current.getRowId(r));
    const order = preservedRowOrder?.current;
    // Anchor a menu insert on the chosen side of its row. The API inserts
    // before the row at the given data index, or at the end.
    const neighbor = dataRef.current[at];
    const anchor = place?.rowId ?? (order && neighbor !== undefined ? latest.current.getRowId(neighbor) : undefined);
    const position = (orderIds: RowId[]) => {
      const index = orderIds.findIndex(id => id === anchor);
      return index < 0 ? at : index + (place?.position === 'below' ? 1 : 0);
    };
    const sheetAt = order ? position(order) : at;
    const dropped = preservedRowOrder?.dropped;
    const formulas = shiftMetadata([{ axis: 'row', at: sheetAt, count: rows.length }],
      order && insertRowsAt(order, sheetAt, ids), dropped ? insertRowsAt(dropped, position(dropped), ids) : undefined);
    insertPlaceRef.current = place;
    putRows(at, rows);
    // Undo removes the rows as they are then (edits included), so redo restores those.
    let removed: IRemovedRow<T>[] = rows.map((row, i) => ({ index: at + i, row }));
    record(
      () => {
        removed = takeRows(ids);
        restoreMetadata(formulas.before);
      },
      () => {
        insertPlaceRef.current = place;
        restoreRows(removed);
        restoreMetadata(formulas.after);
      },
    );
  }, [latest, preservedRowOrder, shiftMetadata, insertPlaceRef, putRows, record, takeRows, restoreRows, restoreMetadata]);

  const insertRowsAtPlace = useCallback((index: number, rows: T[] | undefined, place: InsertPlace | null) => {
    const st = latest.current;
    if (!st.canEditRows) {
      warn(isServerSide ? 'insertRows needs client-side data.' : 'insertRows needs an onRowsChange handler when you pass data.');
      return;
    }
    let newRows = rows;
    if (!newRows) {
      if (!st.createRow) {
        warn('insertRows without rows needs a createRow prop.');
        return;
      }
      newRows = [st.createRow(Math.max(0, Math.min(dataRef.current.length, index)))];
    }
    if (newRows.length === 0) return;
    insertRowsInternal(index, newRows, place);
  }, [latest, isServerSide, insertRowsInternal]);
  const insertRows = useCallback((index: number, rows?: T[]) => insertRowsAtPlace(index, rows, null), [insertRowsAtPlace]);

  const deleteRows = useCallback((rowIds: RowId[]) => {
    if (!latest.current.canEditRows) {
      warn(isServerSide ? 'deleteRows needs client-side data.' : 'deleteRows needs an onRowsChange handler when you pass data.');
      return;
    }
    const ids = new Set(rowIds);
    const { getRowId: idOf, sortModel } = latest.current;
    const indexes: number[] = [];
    const order = preservedRowOrder?.current;
    if (order) order.forEach((id, i) => { if (ids.has(id)) indexes.push(i); });
    else dataRef.current.forEach((row, i) => { if (ids.has(idOf(row))) indexes.push(i); });
    if (indexes.length === 0) return;
    // Delete from the bottom up so each shift sees the rows above it unmoved.
    const formulas = shiftMetadata(indexes.slice().reverse().map((at) => ({ axis: 'row' as const, at, count: -1 })),
      order?.filter(id => !ids.has(id)));
    const selected = [...selectionRef.current.selectedRows].filter((id) => ids.has(id));
    const setSelected = (isSelected: boolean) => {
      if (selected.length === 0) return;
      const others = [...selectionRef.current.selectedRows].filter((id) => !ids.has(id));
      selectionRef.current.commit(isSelected ? [...others, ...selected] : others);
    };
    let removed = takeRows(rowIds);
    setSelected(false);
    record(
      () => {
        insertPlaceRef.current = sortModel === latest.current.sortModel ? null : 'resort';
        restoreRows(removed);
        restoreMetadata(formulas.before);
        setSelected(true);
      },
      () => {
        removed = takeRows(rowIds);
        restoreMetadata(formulas.after);
        setSelected(false);
      },
    );
  }, [latest, isServerSide, preservedRowOrder, shiftMetadata, takeRows, record, restoreRows, restoreMetadata, insertPlaceRef, selectionRef]);

  // --- Columns ---
  const setOrder = useCallback((next: string[]) => {
    orderRef.current = next;
    if (latest.current.columnOrder === undefined) setInternalColumnOrder(next);
    latest.current.onColumnOrderChange?.(next);
  }, [latest, setInternalColumnOrder]);

  const pendingColumnEvents = useRef<IColumnsChangeEvent<T>[]>([]);
  const batchColumns = useCallback((action: () => void) => {
    const events: IColumnsChangeEvent<T>[] = [];
    pendingColumnEvents.current = events;
    try { action(); } finally { pendingColumnEvents.current = []; }
    const first = events[0];
    if (first) latest.current.onColumnsChange?.({
      ...first, columns: columnsRef.current,
      ...(events.length > 1 ? { changes: events.map(({ column, index }) => ({ column, index })) } : {}),
    });
  }, [latest]);

  const putColumn = useCallback((at: number, column: IColumnDef<T>, wholeOrder?: string[]) => {
    const before = flattenColumns(columnsRef.current);
    const next = insertColumnAt(columnsRef.current, at, column as IColumnDef<T> | IColumnGroupDef<T>);
    columnsRef.current = next;
    const event: IColumnsChangeEvent<T> = { type: 'insert', column, index: at, columns: next };
    pendingColumnEvents.current.push(event);
    // A reordered grid shows columns by `columnOrder`: place the new one next to its neighbor there too.
    const order = orderRef.current;
    if (wholeOrder) {
      if (order !== wholeOrder) setOrder(wholeOrder);
    } else if (order) {
      const right = before[at]?.columnId;
      const left = before[at - 1]?.columnId;
      const nextOrder = order.slice();
      const rightPos = right !== undefined ? nextOrder.indexOf(right) : -1;
      const leftPos = left !== undefined ? nextOrder.indexOf(left) : -1;
      if (rightPos >= 0) nextOrder.splice(rightPos, 0, column.columnId);
      else if (leftPos >= 0) nextOrder.splice(leftPos + 1, 0, column.columnId);
      else nextOrder.push(column.columnId);
      setOrder(nextOrder);
    }
  }, [setOrder]);

  const takeColumn = useCallback((columnId: string): { column: IColumnDef<T>; index: number } | null => {
    const result = removeColumnById(columnsRef.current, columnId);
    if (!result) return null;
    columnsRef.current = result.columns;
    const column = result.column as IColumnDef<T>;
    pendingColumnEvents.current.push({ type: 'delete', column, index: result.index, columns: result.columns });
    const order = orderRef.current;
    if (order?.includes(columnId)) setOrder(order.filter((id) => id !== columnId));
    return { column, index: result.index };
  }, [setOrder]);

  const insertColumnsInternal = useCallback((index: number, columns: IColumnDef<T>[]) => {
    const total = flattenColumns(columnsRef.current).length;
    const at = Math.max(0, Math.min(total, Math.trunc(index) || 0));
    const formulas = shiftMetadata([{ axis: 'col', at, count: columns.length }]);
    batchColumns(() => columns.forEach((c, i) => { putColumn(at + i, c); }));
    let current = columns.map((column, i) => ({ column, index: at + i }));
    record(
      () => batchColumns(() => {
        // Right to left, so each recorded index is the column's index before the undo.
        current = columns
          .slice()
          .reverse()
          .map((c) => takeColumn(c.columnId))
          .filter((r): r is { column: IColumnDef<T>; index: number } => r !== null)
          .sort((a, b) => a.index - b.index);
        restoreMetadata(formulas.before);
      }),
      () => batchColumns(() => {
        for (const { column, index: i } of current) putColumn(i, column);
        restoreMetadata(formulas.after);
      }),
    );
  }, [shiftMetadata, putColumn, record, takeColumn, restoreMetadata, batchColumns]);

  const newColumns = useCallback((count: number): IColumnDef<T>[] => {
    const ids = flattenColumns(columnsRef.current).map((c) => c.columnId);
    const out: IColumnDef<T>[] = [];
    for (let i = 0; i < count; i++) {
      const col = createStructureColumn<T>(ids) as IColumnDef<T>;
      ids.push(col.columnId);
      out.push(col);
    }
    return out;
  }, []);

  const insertColumn = useCallback((index: number, columnDef?: ICoreColumnDef<T>) => {
    const column = columnDef as IColumnDef<T> | undefined;
    if (!latest.current.canEditColumns) {
      warn('insertColumn needs an onColumnsChange handler.');
      return;
    }
    const ids = flattenColumns(columnsRef.current).map((c) => c.columnId);
    const col = column ?? newColumns(1)[0];
    if (!col) return;
    if (ids.includes(col.columnId)) {
      warn(`insertColumn: a column with id "${col.columnId}" already exists.`);
      return;
    }
    insertColumnsInternal(index, [col]);
  }, [latest, newColumns, insertColumnsInternal]);

  const deleteColumns = useCallback((columnIds: string[]) => {
    if (!latest.current.canEditColumns) {
      warn('deleteColumn needs an onColumnsChange handler.');
      return;
    }
    const flatIds = flattenColumns(columnsRef.current).map((c) => c.columnId);
    const targets = [...new Set(columnIds)]
      .map((id) => ({ id, index: flatIds.indexOf(id) }))
      .filter((t) => t.index >= 0)
      .sort((a, b) => b.index - a.index);
    if (targets.length === 0) return;
    let before: { columns: ColumnTree<T>; order: string[] | undefined; orderAfter: string[] | undefined };
    // Right to left, so each shift sees the columns to its left unmoved.
    const formulas = shiftMetadata(targets.map((t) => ({ axis: 'col' as const, at: t.index, count: -1 })));
    const takeAll = () => {
      const removed: Array<{ column: IColumnDef<T>; index: number }> = [];
      const [columns, order] = [columnsRef.current, orderRef.current];
      batchColumns(() => {
        for (const t of targets) {
          const taken = takeColumn(t.id);
          if (taken) removed.push(taken);
        }
      });
      before = { columns, order, orderAfter: orderRef.current };
      return removed;
    };
    let removed = takeAll();
    record(
      () => batchColumns(() => {
        // Back in their groups and places, unless the columns were changed since.
        const columns = restoreColumns(before.columns, removed.map(({ column }) => column), columnsRef.current);
        const order = before.order && before.orderAfter?.join('\n') === orderRef.current?.join('\n') ? before.order : undefined;
        for (const r of removed.slice().sort((a, b) => a.index - b.index)) putColumn(r.index, r.column, order);
        if (columns) columnsRef.current = columns;
        restoreMetadata(formulas.before);
      }),
      () => {
        removed = takeAll();
        restoreMetadata(formulas.after);
      },
    );
  }, [latest, shiftMetadata, takeColumn, record, putColumn, restoreMetadata, batchColumns]);

  const deleteColumn = useCallback((columnId: string) => deleteColumns([columnId]), [deleteColumns]);

  // --- Menu actions ---
  const insertRowsNear = useCallback((item: T, position: 'above' | 'below', count: number) => {
    const st = latest.current;
    if (!st.createRow || count < 1) return;
    let idx = dataRef.current.indexOf(item);
    if (idx < 0) {
      const id = st.getRowId(item);
      idx = dataRef.current.findIndex((r) => st.getRowId(r) === id);
    }
    if (idx < 0) return;
    const at = position === 'above' ? idx : idx + 1;
    const create = st.createRow;
    insertRowsAtPlace(at, Array.from({ length: count }, (_, i) => create(at + i)), { rowId: st.getRowId(item), position });
  }, [latest, insertRowsAtPlace]);

  const insertColumnsNear = useCallback((columnId: string, side: 'left' | 'right', count: number) => {
    if (!latest.current.canEditColumns || count < 1) return;
    const idx = flattenColumns(columnsRef.current).findIndex((c) => c.columnId === columnId);
    if (idx < 0) return;
    insertColumnsInternal(side === 'left' ? idx : idx + 1, newColumns(count));
  }, [latest, insertColumnsInternal, newColumns]);

  const canInsertRows = canEditRows && createRow != null;
  const structureActions = useMemo<IGridStructureActions<T> | undefined>(() => {
    if (!allowStructureEdits) return undefined;
    return {
      canInsertRows,
      canDeleteRows: canEditRows,
      canEditColumns,
      insertRowsNear,
      deleteRows,
      insertColumnsNear,
      deleteColumns,
    };
  }, [allowStructureEdits, canInsertRows, canEditRows, canEditColumns, insertRowsNear, deleteRows, insertColumnsNear, deleteColumns]);

  return { insertRows, deleteRows, insertColumn, deleteColumn, structureActions };
}

/** Shift each rule from its surviving anchor, just as a cell formula moves on a structure edit. */
function shiftValidationRules<T>(rules: IDataValidationRule<T>[], columns: string[], axis: StructureAxis, at: number, count: number, names?: ReadonlySet<string>): IDataValidationRule<T>[] {
  if (!rules.length) return rules;
  const endDeleted = at - count;
  const move = (n: number) => n < at ? n : count > 0 ? n + count : Math.max(at, n + count);
  return rules.flatMap(rule => {
    const start = rule.rows?.start ?? 0, end = rule.rows?.end ?? Infinity;
    const anchor = rule.anchor ?? { columnId: rule.columnIds[0] ?? '', row: start };
    const deleted = axis === 'col' && count < 0 ? columns.slice(at, endDeleted) : [];
    const columnIds = rule.columnIds.filter(id => !deleted.includes(id));
    if (!columnIds.length || (axis === 'row' && count < 0 && start >= at && end < endDeleted)) return [];
    const nextStart = axis === 'row' ? move(start) : start;
    const nextEnd = axis === 'row' ? (end < at ? end : count > 0 ? end + count : end >= endDeleted ? end + count : at - 1) : end;
    // When the original anchor is removed, copy its formula to the first survivor before shifting references.
    const survivorCol = deleted.includes(anchor.columnId) ? columnIds[0] ?? '' : anchor.columnId;
    const survivorRow = axis === 'row' && count < 0 && anchor.row >= at && anchor.row < endDeleted ? Math.max(start, endDeleted) : anchor.row;
    const shift = (formula: string) => shiftFormulaReferences(
      adjustFormulaReferences(formula, columns.indexOf(survivorCol) - columns.indexOf(anchor.columnId), survivorRow - anchor.row, { names }),
      axis, at, count, { names },
    );
    const next = { ...rule, columnIds, anchor: { columnId: survivorCol, row: axis === 'row' ? move(survivorRow) : survivorRow },
      ...(rule.rows || axis === 'row' ? { rows: { start: nextStart, ...(Number.isFinite(nextEnd) ? { end: nextEnd } : {}) } } : {}) };
    if (next.type === 'custom') next.formula = shift(next.formula);
    else if (next.type === 'list') { if (next.source) next.source = shift(next.source); }
    else {
      if (typeof next.value === 'string' && next.value.startsWith('=')) next.value = shift(next.value);
      if (typeof next.value2 === 'string' && next.value2.startsWith('=')) next.value2 = shift(next.value2);
    }
    return [next];
  });
}
