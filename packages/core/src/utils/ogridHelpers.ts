import type { IColumnDef, IColumnFilterDef, IFilters, FilterValue, FilterOption } from '../types';
import { getCellValue } from './cellValue';
import { normalizeConditionFilter } from './conditionFilter';
import { formatCellValue } from './cellFormatting';
import { getMultiSelectCellValues } from './multiSelectFilter';
import { createSortCollator } from '../workers/sortFilterPrimitives';

export function getFilterOptionValue(option: FilterOption): string {
  return typeof option === 'string' ? option : option.value;
}

export function getFilterOptionLabel(option: FilterOption): string {
  return typeof option === 'string' ? (option === '' ? '(Blanks)' : option) : option.label;
}

/** Type guard: returns true if val is an IColumnFilterDef (an object with a filter type). */
export function isFilterConfig(val: unknown): val is IColumnFilterDef {
  return val != null && typeof val === 'object' && 'type' in val;
}

/** Resolve the filter field key for a column (filterField or columnId). */
export function getFilterField<T>(col: IColumnDef<T>): string {
  const f = isFilterConfig(col.filterable) ? col.filterable : null;
  return (f?.filterField ?? col.columnId) as string;
}

/** Merge a single filter change into a full IFilters object. Strips empty values automatically. */
export function mergeFilter(
  prev: IFilters,
  key: string,
  value: FilterValue | undefined
): IFilters {
  const isEmpty =
    value === undefined ||
    (value.type === 'text' && value.value.trim() === '') ||
    (value.type === 'multiSelect' && value.value.length === 0) ||
    (value.type === 'date' && !value.value.from && !value.value.to) ||
    (value.type === 'people' && !value.value) ||
    (value.type === 'condition' && !normalizeConditionFilter(value.value));
  if (isEmpty) {
    const { [key]: _, ...rest } = prev;
    return rest;
  }
  return { ...prev, [key]: value };
}

/**
 * Derive filter options for multiSelect columns from client-side data. The
 * label of an option is the text that its cells show; an option whose label
 * equals its value is a plain string.
 */
export function deriveFilterOptionsFromData<T>(
  items: T[],
  columns: IColumnDef<T>[]
): Record<string, FilterOption[]> {
  // Every column with its values, and the text shown for each of them.
  const lists: { col: IColumnDef<T>; field: string; labels: Map<string, string>; numeric: boolean }[] = [];
  for (const col of columns) {
    const f = isFilterConfig(col.filterable) ? col.filterable : null;
    if (f?.type === 'multiSelect') lists.push({ col, field: getFilterField(col), labels: new Map(), numeric: true });
  }

  for (const item of items) {
    // Loaded rows of a windowed source can have holes.
    if (item === undefined) continue;
    for (const list of lists) {
      const { col, labels } = list;
      const v = getCellValue(item, col);
      if (typeof v !== 'number' && v != null) list.numeric = false;
      // Array values (multiValue columns) contribute each item as an option.
      if (Array.isArray(v)) {
        for (const option of getMultiSelectCellValues(v, col.type)) if (!labels.has(option)) labels.set(option, option);
        continue;
      }
      const [option = ''] = getMultiSelectCellValues(v, col.type);
      // The blank option has a name of its own.
      if (!labels.has(option)) labels.set(option, option && (formatCellValue(v, item, col) || option));
    }
  }

  const out: Record<string, FilterOption[]> = {};
  // One for all: `localeCompare` with options is some 20 times slower.
  const collator = createSortCollator();
  for (const { col, field, labels, numeric } of lists) {
    // Values that look the same (a rounded price, a month) also say what they are.
    const seen = new Map<string, number>();
    for (const label of labels.values()) seen.set(label, (seen.get(label) ?? 0) + 1);
    // Dates and numbers are listed by value, everything else by the text on screen.
    const byValue = numeric || col.type === 'date' || col.type === 'numeric';
    out[field] = Array.from(labels, ([value, label]) => ({ value, label: label !== value && (seen.get(label) ?? 0) > 1 ? `${label} (${value})` : label }))
      .sort((a, b) => collator.compare(byValue ? a.value : a.label, byValue ? b.value : b.label))
      .map((option) => (option.label === option.value ? option.value : option));
  }
  return out;
}

/** Get list of filter fields that use multiSelect (for useFilterOptions). */
export function getMultiSelectFilterFields<T>(columns: IColumnDef<T>[]): string[] {
  const fields: string[] = [];
  for (const col of columns) {
    const f = isFilterConfig(col.filterable) ? col.filterable : null;
    if (f?.type === 'multiSelect' && f.options === undefined) fields.push(getFilterField(col));
  }
  return fields;
}
