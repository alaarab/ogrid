import { renderHook } from '@testing-library/react';
import { listFilterOptions, useOGridFilters } from '../useOGridFilters';
import type { IFilters } from '../../types';

describe('listFilterOptions', () => {
  it('collects the values of a column when its list is read, once', () => {
    const readName = jest.fn((row: { name: string }) => row.name);
    const columns = [
      { columnId: 'name', name: 'Name', filterable: { type: 'multiSelect' as const }, valueGetter: readName },
      { columnId: 'status', name: 'Status', filterable: { type: 'multiSelect' as const, options: ['On', 'Off'] } },
      { columnId: 'note', name: 'Note', filterable: { type: 'text' as const } },
    ];
    const rows = [{ name: 'b' }, { name: 'a' }, { name: 'b' }];
    const options = listFilterOptions(columns, rows);
    expect(options.status).toEqual(['On', 'Off']);
    expect(options.note).toBeUndefined();
    expect(readName).not.toHaveBeenCalled();
    expect(options.name).toEqual(['a', 'b']);
    expect(options.name).toBe(options.name as string[]);
    expect(readName).toHaveBeenCalledTimes(3);
    // A data source that lists the options, and one that doesn't know this column.
    expect(listFilterOptions(columns, rows, { name: ['z'], status: ['y'] })).toMatchObject({ name: ['z'], status: ['On', 'Off'] });
    expect(listFilterOptions(columns, rows, {}).name).toBeUndefined();
  });
});

describe('useOGridFilters stableFilters (D18)', () => {
  it('keeps the same reference when controlled filters are rebuilt with equal contents', () => {
    const build = (): IFilters => ({
      status: { type: 'multiSelect', value: ['a', 'b'] },
      name: { type: 'text', value: 'x' },
    });
    const { result, rerender } = renderHook(
      ({ filters }) =>
        useOGridFilters({ controlledFilters: filters, setPage: () => {}, columns: [] }),
      { initialProps: { filters: build() } },
    );
    const first = result.current.stableFilters;
    rerender({ filters: build() });
    expect(result.current.stableFilters).toBe(first);
  });

  it('returns a new reference when a filter value actually changes', () => {
    const { result, rerender } = renderHook(
      ({ filters }) =>
        useOGridFilters({ controlledFilters: filters, setPage: () => {}, columns: [] }),
      { initialProps: { filters: { status: { type: 'multiSelect', value: ['a'] } } as IFilters } },
    );
    const first = result.current.stableFilters;
    rerender({ filters: { status: { type: 'multiSelect', value: ['a', 'b'] } } as IFilters });
    expect(result.current.stableFilters).not.toBe(first);
  });
});
