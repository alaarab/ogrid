import { useMemo, useRef } from 'react';
import type { RowId } from '../types';

/** Compare displayed positions only when a grid replaced its arrays. */
export function sameOrder<T>(before: readonly T[], after: readonly T[], id?: (value: T) => unknown): boolean {
  if (before === after) return true;
  if (before.length !== after.length) return false;
  for (let i = 0; i < before.length; i++) {
    const a = before[i], b = after[i];
    if (a !== b && (!id || a === undefined || b === undefined || id(a) !== id(b))) return false;
  }
  return true;
}

/** Ids of rows by place. A windowed source has holes for the rows that aren't loaded. */
export type RowIdList = readonly (RowId | undefined)[];

/** For the helpers that take rows and `getRowId`, when all they need is the ids. */
export const idOfId = (id: RowId | undefined): RowId => id as RowId;

/**
 * The ids of `rows`, by place. It is the same array as before while the same ids
 * are in the same places, so that what is built from it (an index of a hundred
 * thousand rows, say) is kept when only cells change.
 */
export function useRowIds<T>(rows: readonly T[], getRowId: (row: T) => RowId): RowIdList {
  const previousRef = useRef<{ rows: readonly T[]; getRowId: (row: T) => RowId; ids: RowIdList } | null>(null);
  return useMemo(() => {
    const previous = previousRef.current;
    let ids: RowIdList;
    if (previous?.getRowId === getRowId && hasSameIds(rows, previous.rows, previous.ids, getRowId)) {
      ids = previous.ids;
    } else {
      const next = new Array<RowId | undefined>(rows.length);
      rows.forEach((row, i) => { if (row !== undefined) next[i] = getRowId(row); });
      ids = next;
    }
    previousRef.current = { rows, getRowId, ids };
    return ids;
  }, [rows, getRowId]);
}

function hasSameIds<T>(rows: readonly T[], before: readonly T[], ids: RowIdList, getRowId: (row: T) => RowId): boolean {
  if (rows.length !== before.length) return false;
  // Not `every`, which skips holes.
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row !== before[i] && (row === undefined || getRowId(row) !== ids[i])) return false;
  }
  return true;
}
