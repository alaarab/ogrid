import { useRef } from 'react';
import type { RowId } from '../types';

export interface UseFilteredSheetRowsParams<T> {
  /** A column filter or the quick filter is on, and there are formulas to tell. */
  enabled: boolean;
  /** Changes when the user filters by something else. */
  filters: readonly unknown[];
  /** All rows by sheet row; rows above the data are holes. */
  sheetItems: readonly T[];
  /** Rows that the filters let through and that nobody hid. */
  shownRows: readonly T[];
  hiddenRowIds: ReadonlySet<RowId> | null;
  getRowId: (item: T) => RowId;
}

/** Times in a row that new formula results may filter again, for SUBTOTAL in a column that is filtered itself. */
const MAX_ROUNDS = 3;

/**
 * Tells which sheet rows the grid's filters hide, for SUBTOTAL and AGGREGATE.
 * A new function each time that others are hidden, undefined without filters.
 */
export function useFilteredSheetRows<T>(params: UseFilteredSheetRowsParams<T>): ((row: number) => boolean) | undefined {
  const { enabled, filters, sheetItems, shownRows, hiddenRowIds, getRowId } = params;
  const last = useRef<{ inputs: readonly unknown[]; shownRows: readonly T[]; rounds: number; isFiltered: (row: number) => boolean } | null>(null);
  if (!enabled) {
    last.current = null;
    return undefined;
  }
  const inputs = [sheetItems, hiddenRowIds, ...filters];
  const isSame = last.current?.inputs.length === inputs.length && inputs.every((input, i) => input === last.current?.inputs[i]);
  const rounds = isSame ? (last.current?.rounds ?? 0) + 1 : 0;
  if (!last.current || !isSame || (last.current.shownRows !== shownRows && rounds <= MAX_ROUNDS)) {
    let shown: Set<T> | undefined;
    const isFiltered = (row: number) => {
      const item = sheetItems[row];
      shown ??= new Set(shownRows);
      return item !== undefined && !shown.has(item) && !hiddenRowIds?.has(getRowId(item));
    };
    last.current = { inputs, shownRows, rounds, isFiltered };
  }
  return last.current.isFiltered;
}
