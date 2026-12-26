import { useIdentityVersion } from './useIdentityVersion';

/**
 * Compare plain wrappers like `{ fetchPage }` by all their own properties.
 * Class instances can carry private state, so only identity is reliable.
 */
export function isSameDataSource(prev: unknown, next: unknown): boolean {
  if (prev === next) return true;
  if (typeof prev !== 'object' || typeof next !== 'object' || prev === null || next === null) return false;
  const proto = Object.getPrototypeOf(prev);
  if ((proto !== Object.prototype && proto !== null) || proto !== Object.getPrototypeOf(next)) return false;
  const prevKeys = Reflect.ownKeys(prev);
  if (prevKeys.length !== Reflect.ownKeys(next).length) return false;
  const a = prev as Record<PropertyKey, unknown>;
  const b = next as Record<PropertyKey, unknown>;
  for (const key of prevKeys) {
    if (!Object.prototype.hasOwnProperty.call(b, key) || a[key] !== b[key]) return false;
  }
  return true;
}

/**
 * Effect dependency that changes when the grid should treat `dataSource` as a
 * new source (refetch, rebuild caches, reload filter options).
 *
 * - With `dataSourceKey`, only a change of the key counts. The source object
 *   itself may be recreated every render (inline methods included); the grid
 *   always calls the latest one.
 * - Without it, a plain object whose own properties are all identical to the
 *   previous render's is the same source; anything else counts as a swap
 *   (an inline object with inline functions at most once, see
 *   useIdentityVersion).
 */
export function useDataSourceVersion(dataSource: unknown, dataSourceKey?: string | number): string | number {
  const identityVersion = useIdentityVersion(dataSource, isSameDataSource);
  return dataSourceKey !== undefined ? `key:${typeof dataSourceKey}:${String(dataSourceKey)}` : identityVersion;
}
