import * as React from 'react';
import { act, renderHook } from '@testing-library/react';
import { useRowEdits } from '../useRowEdits';
import type { ICellValueChangedEvent } from '../../types';

type Row = { id: string; a: number; b: number };
const event = (item: Row, columnId: string, newValue: unknown): ICellValueChangedEvent<Row> => ({ item, columnId, newValue, oldValue: undefined, rowIndex: 0 });

function setup(rows: Row[]) {
  let renders = 0;
  const view = renderHook(() => {
    renders++;
    const [data, setData] = React.useState(rows);
    return { data, setData, edit: useRowEdits(setData, (row) => row.id) };
  });
  return { result: view.result, renders: () => renders };
}

describe('useRowEdits', () => {
  it('puts all edits of an action in at once, and leaves the other rows as they are', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, a: i, b: i }));
    const { result, renders } = setup(rows);
    const [r0, r1] = rows as [Row, Row];
    const { edit } = result.current;
    await act(async () => {
      edit(event(r0, 'a', 10));
      edit(event(r0, 'b', 11));
      edit(event(r1, 'a', 12));
      edit(event(r1, 'a', 13));
    });
    expect(result.current.data.slice(0, 2)).toEqual([{ id: 'r0', a: 10, b: 11 }, { id: 'r1', a: 13, b: 1 }]);
    expect(result.current.data[2]).toBe(rows[2]);
    expect(renders()).toBe(2);
    expect(result.current.edit).toBe(edit);
  });

  it('keeps other changes of the rows, and drops edits of rows that are gone', async () => {
    const rows = [{ id: 'x', a: 1, b: 1 }, { id: 'y', a: 2, b: 2 }];
    const { result } = setup(rows);
    const [x, y] = rows as [Row, Row];
    await act(async () => {
      result.current.edit(event(x, 'a', 5));
      result.current.edit(event(y, 'a', 6));
      result.current.setData((now) => now.filter((r) => r.id !== 'y').map((r) => ({ ...r, b: 9 })));
    });
    expect(result.current.data).toEqual([{ id: 'x', a: 5, b: 9 }]);
  });
});
