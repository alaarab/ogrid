import { useMemo, useRef } from 'react';
import { getFilterField, getHeaderFilterConfig } from '../utils';
import type { HeaderFilterConfig, HeaderFilterConfigInput } from '../utils';
import type { IColumnDef } from '../types';

interface CachedConfig<T> {
  col: IColumnDef<T>;
  input: HeaderFilterConfigInput;
  config: HeaderFilterConfig;
}

/** Same values, ignoring closures (callers check what the closures capture). Empty arrays match. */
function sameConfigValues(a: HeaderFilterConfig, b: HeaderFilterConfig): boolean {
  const ra = a as unknown as Record<string, unknown>;
  const rb = b as unknown as Record<string, unknown>;
  const keys = Object.keys(ra);
  if (keys.length !== Object.keys(rb).length) return false;
  for (const key of keys) {
    const va = ra[key];
    const vb = rb[key];
    if (va === vb || typeof va === 'function') continue;
    if (Array.isArray(va) && Array.isArray(vb) && va.length === 0 && vb.length === 0) continue;
    return false;
  }
  return true;
}

/** Whether a field has the same list. Doesn't read a list that is made when it is read, see `listFilterOptions`. */
function sameOptions(a: HeaderFilterConfigInput['filterOptions'], b: HeaderFilterConfigInput['filterOptions'], field: string): boolean {
  if (a === b) return true;
  const [before, now] = [a, b].map((options) => Object.getOwnPropertyDescriptor(options, field));
  return !before?.get && !now?.get && before?.value === now?.value;
}

/**
 * Per-column ColumnHeaderFilter props, keyed by columnId. A column's config
 * keeps its identity until its own sort/filter/options change, so the kits'
 * memoized ColumnHeaderFilter skips re-rendering on unrelated grid renders.
 */
export function useHeaderFilterConfigs<T>(
  visibleCols: IColumnDef<T>[],
  input: HeaderFilterConfigInput,
): Map<string, HeaderFilterConfig> {
  const cacheRef = useRef<Map<string, CachedConfig<T>>>(new Map());
  return useMemo(() => {
    const prevCache = cacheRef.current;
    const nextCache = new Map<string, CachedConfig<T>>();
    const configs = new Map<string, HeaderFilterConfig>();
    for (const col of visibleCols) {
      let config = getHeaderFilterConfig(col, input);
      const prev = prevCache.get(col.columnId);
      // The config's closures capture only the column, the input's handlers and its filter options.
      if (
        prev &&
        prev.col === col &&
        prev.input.onColumnSort === input.onColumnSort &&
        prev.input.onFilterChange === input.onFilterChange &&
        (typeof config.options !== 'function' || sameOptions(prev.input.filterOptions, input.filterOptions, getFilterField(col))) &&
        sameConfigValues(prev.config, config)
      ) {
        config = prev.config;
      }
      nextCache.set(col.columnId, { col, input, config });
      configs.set(col.columnId, config);
    }
    cacheRef.current = nextCache;
    return configs;
  }, [visibleCols, input]);
}
