import { useLayoutEffect, useRef } from 'react';

/**
 * Returns a number that increments when `value` is swapped for a different
 * object after having been referentially stable across a render.
 *
 * Use it as an effect dependency for props like `dataSource` that are held in
 * a ref to tolerate inline objects: an inline object changes identity on every
 * render, so it bumps the version at most once and can't cause a fetch loop,
 * while a memoized object that is deliberately replaced bumps it every time.
 *
 * `isSame` widens "the same value" beyond identity (e.g. an inline object
 * whose properties are all identical to the previous one's).
 */
export function useIdentityVersion<V>(value: V, isSame?: (prev: V, next: V) => boolean): number {
  // Derive the version now, but compare only with committed renders. A
  // render restarted to drop old rows must see the same version again.
  const last = useRef({ value, stable: true, version: 0 });
  const before = last.current;
  const stable = value === before.value || !!isSame?.(before.value, value);
  const version = before.version + (before.stable && !stable ? 1 : 0);
  useLayoutEffect(() => {
    last.current = { value, stable, version };
  });

  return version;
}
