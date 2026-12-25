import { renderHook } from '@testing-library/react';
import { useRowIds } from '../useRowIds';

interface Row { id: number; name: string }
const rows: Row[] = [1, 2, 3].map((id) => ({ id, name: `Row ${id}` }));
const getRowId = (row: Row) => row.id;

describe('useRowIds', () => {
  const setup = (first: readonly Row[]) => renderHook(({ rows, idOf = getRowId }: { rows: readonly Row[]; idOf?: (row: Row) => number }) => useRowIds(rows, idOf), { initialProps: { rows: first } as { rows: readonly Row[]; idOf?: (row: Row) => number } });

  it('gives the same array while only cells change, over several changes', () => {
    const { result, rerender } = setup(rows);
    const first = result.current;
    expect(first).toEqual([1, 2, 3]);
    let next = rows;
    for (const id of [1, 2, 3, 2]) {
      next = next.map((row) => row.id === id ? { ...row, name: `${row.name}!` } : row);
      rerender({ rows: next });
      expect(result.current).toBe(first);
    }
  });

  it('gives a new array for added, removed, moved and replaced rows', () => {
    const { result, rerender } = setup(rows);
    const [a, b, c] = rows as [Row, Row, Row];
    for (const next of [[a, b, c, { id: 4, name: 'Row 4' }], [a, b], [b, a], [b, { id: 9, name: 'Row 9' }]]) {
      const before = result.current;
      rerender({ rows: next });
      expect(result.current).not.toBe(before);
      expect(result.current).toEqual(next.map(getRowId));
    }
  });

  it('reads the ids again with another getRowId', () => {
    const { result, rerender } = setup(rows);
    rerender({ rows, idOf: (row) => row.id * 10 });
    expect(result.current).toEqual([10, 20, 30]);
  });

  it('sees the holes of a windowed source', () => {
    const [a, , c] = rows as [Row, Row, Row];
    const holes: Row[] = [];
    holes[0] = a;
    holes[2] = c;
    const { result, rerender } = setup(holes);
    expect([...result.current]).toEqual([1, undefined, 3]);
    rerender({ rows });
    expect(result.current).toEqual([1, 2, 3]);
    rerender({ rows: holes });
    expect([...result.current]).toEqual([1, undefined, 3]);
  });
});
