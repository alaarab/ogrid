import * as React from 'react';
import { applyRowOrder } from '@alaarab/ogrid-core';
import type { IRowOrderChange } from '@alaarab/ogrid-core';
import type { RowId } from '../types';
import { useDroppedOrder, useGridDragDrop, useHostReordered } from '../hooks/useGridDragDrop';
import { buildSheetRowIndex } from '../hooks/ogridDerivations';
import { idOfId, useRowIds, type RowIdList } from '../hooks/useRowIds';
import type { BaseDataGridTableContent } from './BaseDataGridTable';
import type { BaseDataGridTableProps } from './BaseDataGridTable';

/** Apply displayed ordering to its existing slots, leaving other rows in place. */
function orderDisplayedRows<T>(rows: T[], ids: RowId[], getRowId: (item: T) => RowId): T[] {
  const displayed = new Set(ids);
  const reordered = applyRowOrder(rows.filter((row) => displayed.has(getRowId(row))), ids, getRowId);
  let next = 0;
  return rows.map((row) => displayed.has(getRowId(row)) ? (reordered[next++] ?? row) : row);
}

/** Loaded only by grids that enable a drag feature. Order precedes all cell state. */
export type DragDataGridTableProps<T> = BaseDataGridTableProps<T> & {
  renderTable: typeof BaseDataGridTableContent<T>;
};

export default function DragDataGridTable<T>(props: DragDataGridTableProps<T>): React.ReactElement {
  const { renderTable: Table, ...gridProps } = props;
  const { items, rowOrderRows = items, getRowId, onRowOrderChange, sheetKey } = props;
  const [order, setOrder] = useDroppedOrder(JSON.stringify([props.sourceGeneration, sheetKey]));
  const { preservedRowOrder } = props;
  React.useLayoutEffect(() => {
    if (!preservedRowOrder) return;
    preservedRowOrder.dropped = order;
    preservedRowOrder.setDropped = setOrder;
    return () => { preservedRowOrder.setDropped = undefined; };
  }, [preservedRowOrder, order, setOrder]);
  // Reconcile removed/added IDs while retaining order across immutable value updates.
  const sorted = !!props.sortBy || (props.sortModel?.length ?? 0) > 0;
  const hostReordered = useHostReordered(rowOrderRows, getRowId, !sorted, sheetKey);
  React.useEffect(() => {
    const dropOrder = hostReordered();
    setOrder((previous) => {
      if (!previous || dropOrder) return null;
      const ids = applyRowOrder(rowOrderRows, previous, getRowId).map(getRowId);
      return ids.length === previous.length && ids.every((id, i) => id === previous[i]) ? previous : ids;
    });
  }, [rowOrderRows, getRowId, hostReordered, setOrder]);
  const orderedItems = React.useMemo(
    () => order && !sorted && !props.windowed ? applyRowOrder(items, order, getRowId) : items,
    [items, order, getRowId, sorted, props.windowed],
  );
  const ids = useRowIds(items, getRowId);
  const orderedIds = useRowIds(orderedItems, getRowId);
  const formulaRows = React.useRef<{ sheetKey?: string; ids: RowIdList | null; rows: Map<RowId, number> }>({ sheetKey, ids: null, rows: new Map() });
  if (formulaRows.current.sheetKey !== sheetKey) formulaRows.current = { sheetKey, ids: null, rows: new Map() };
  const { rows: firstRows } = formulaRows.current;
  if (formulaRows.current.ids !== ids) {
    formulaRows.current.ids = ids;
    for (const id of ids) if (id !== undefined && !firstRows.has(id)) firstRows.set(id, firstRows.size);
  }
  const formulaRowMap = React.useMemo(() => {
    const originalIndex = buildSheetRowIndex(ids, idOfId);
    const sheetRows = orderedIds.map((id) => {
      const i = id === undefined ? -1 : originalIndex.get(id) ?? -1;
      return i < 0 ? -1 : (props.formulaRowMap?.toSheetRow(i) ?? firstRows.get(id as RowId) ?? i);
    });
    const displayRows = new Map(sheetRows.map((row, i) => [row, i]));
    return {
      toSheetRow: (row: number) => sheetRows[row] ?? -1,
      toDisplayRow: (row: number) => displayRows.get(row) ?? -1,
    };
  }, [orderedIds, ids, props.formulaRowMap, firstRows]);
  const applyOrder = React.useCallback((event: IRowOrderChange<T>) => {
    const current = order ? applyRowOrder(rowOrderRows, order, getRowId) : rowOrderRows;
    const data = orderDisplayedRows(current, event.rowIds, getRowId);
    setOrder(data.map(getRowId));
    onRowOrderChange?.({ ...event, data });
  }, [rowOrderRows, order, getRowId, onRowOrderChange, setOrder]);

  return <Table {...gridProps} items={orderedItems} formulaRowMap={props.windowed ? props.formulaRowMap : formulaRowMap}
    onRowOrderChange={applyOrder} useDragDrop={useGridDragDrop} />;
}
