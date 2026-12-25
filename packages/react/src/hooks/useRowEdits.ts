import { useCallback, useRef } from 'react';
import type { ICellValueChangedEvent, RowId } from '@alaarab/ogrid-core';
import { useLatestRef } from './useLatestRef';

/** `rows` with the new values. Rows without an edit stay the same objects. */
function applyEdits<T>(rows: T[], events: readonly ICellValueChangedEvent<T>[], getRowId: (row: T) => RowId): T[] {
  const edits = new Map<RowId, Record<string, unknown>>();
  for (const { item, columnId, newValue } of events) {
    const id = getRowId(item);
    const values = edits.get(id);
    if (values) values[columnId] = newValue;
    else edits.set(id, { [columnId]: newValue });
  }
  return rows.map((row) => {
    const values = edits.get(getRowId(row));
    return values ? { ...row, ...values } : row;
  });
}

/**
 * An `onCellValueChanged` that puts the new values into rows kept in state:
 *
 * ```tsx
 * const [rows, setRows] = useState(initialRows);
 * const onCellValueChanged = useRowEdits(setRows, (row) => row.id);
 * ```
 *
 * A paste, a fill or a cleared range is one event for each cell. They are put in
 * together, so that the rows are gone through once and not once for each cell.
 *
 * A new value goes to the field with the name of the column. For columns that show
 * something else (`valueGetter`), write a handler of your own.
 */
export function useRowEdits<T>(
  setRows: (update: (rows: T[]) => T[]) => void,
  getRowId: (row: T) => RowId,
): (event: ICellValueChangedEvent<T>) => void {
  const latestRef = useLatestRef({ setRows, getRowId });
  const eventsRef = useRef<ICellValueChangedEvent<T>[]>([]);
  return useCallback((event) => {
    if (eventsRef.current.push(event) > 1) return;
    queueMicrotask(() => {
      const events = eventsRef.current;
      eventsRef.current = [];
      latestRef.current.setRows((rows) => applyEdits(rows, events, latestRef.current.getRowId));
    });
  }, [latestRef]);
}
