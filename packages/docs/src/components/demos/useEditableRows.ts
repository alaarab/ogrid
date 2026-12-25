import { useCallback, useState } from 'react';
import type { ICellValueChangedEvent } from '@alaarab/ogrid-react-radix';

/** Rows for an editable demo grid, with a handler that saves its edits. */
export function useEditableRows<T extends { id: number }>(initial: T[]) {
  const [data, setData] = useState(initial);
  const onCellValueChanged = useCallback(({ item, columnId, newValue }: ICellValueChangedEvent<T>) => {
    setData((rows) => rows.map((row) => (row.id === item.id ? { ...row, [columnId]: newValue } : row)));
  }, []);
  return { data, onCellValueChanged };
}
