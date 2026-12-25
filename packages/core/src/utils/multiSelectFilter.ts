import type { IColumnMeta, MultiSelectFilterMode } from '../types';
import { toDateTimestamp } from '../workers/sortFilterPrimitives';

type ColumnType = IColumnMeta['type'];

/** The last moment that a Date can hold. */
const MAX_TIME = 8.64e15;

/**
 * The option that a single value stands for. In a date column that is its
 * calendar day (`2024-01-15`, read in UTC as the cells are), so the times of a
 * day are one option, and a saved filter means the same day in every time zone.
 */
function optionOf(value: unknown, type: ColumnType): string {
  if (type === 'date') {
    const time = toDateTimestamp(value);
    if (Math.abs(time) <= MAX_TIME) return new Date(time).toISOString().slice(0, -14);
    if (value instanceof Date) return '';
  }
  return String(value ?? '');
}

/**
 * The option values a cell holds: each item of an array value (an empty array
 * is the blank option), otherwise the value itself. null/undefined is blank ('').
 * With the column type `'date'`, dates are their calendar day (`2024-01-15`).
 */
export function getMultiSelectCellValues(value: unknown, type?: ColumnType): string[] {
  if (Array.isArray(value)) {
    return value.length === 0 ? [''] : value.map((item) => optionOf(item, type));
  }
  return [optionOf(value, type)];
}

/**
 * Row predicate input for a multi-select filter. `any` (default) keeps cells
 * holding at least one selected option, `all` cells holding every selected
 * option, and `none` cells holding none of them (exclude, "not in"). Pass the
 * column type to compare the calendar days of a date column.
 */
export function createMultiSelectMatcher(
  selected: readonly string[],
  mode: MultiSelectFilterMode = 'any',
  type?: ColumnType,
): (value: unknown) => boolean {
  const set = new Set(selected.map((option) => optionOf(option, type)));
  if (mode === 'all') {
    return (value) => {
      const held = new Set(getMultiSelectCellValues(value, type));
      for (const option of set) if (!held.has(option)) return false;
      return true;
    };
  }
  const anyHeld = (value: unknown) => {
    if (!Array.isArray(value)) return set.has(optionOf(value, type));
    return getMultiSelectCellValues(value, type).some((v) => set.has(v));
  };
  return mode === 'none' ? (value) => !anyHeld(value) : anyHeld;
}
