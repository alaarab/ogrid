import { useEffect, useState } from 'react';
import { useLatestRef } from './useLatestRef';

/** Code that is loaded when something first needs it, once for all grids. */
export interface LazyModule<M> {
  importModule: () => Promise<M>;
  /** What has been loaded. */
  current: M | null;
  /** Start loading, or join a load that is under way. After a failure the next call tries again. */
  load: () => Promise<M>;
  /**
   * The module once it is there, else null. It is loaded only while `enabled`.
   * After a failure (see `onError`) it still arrives when another call loads it.
   */
  useModule: (enabled: boolean, onError?: (error: unknown) => void) => M | null;
}

export function createLazyModule<M>(importModule: () => Promise<M>): LazyModule<M> {
  let pending: Promise<M> | null = null;
  const waiting = new Set<(module: M) => void>();
  const lazy: LazyModule<M> = {
    importModule,
    current: null,
    load: () => {
      if (lazy.current) return Promise.resolve(lazy.current);
      pending ??= lazy.importModule().then(
        (module) => {
          lazy.current = module;
          pending = null;
          for (const arrive of waiting) arrive(module);
          return module;
        },
        (error: unknown) => {
          pending = null;
          throw error;
        },
      );
      return pending;
    },
    useModule: function useLazyModule(enabled, onError) {
      const [module, setModule] = useState<{ loaded: M | null }>({ loaded: lazy.current });
      const onErrorRef = useLatestRef(onError);
      const isWaiting = enabled && !module.loaded;
      useEffect(() => {
        if (!isWaiting) return;
        const arrive = (loaded: M) => setModule({ loaded });
        if (lazy.current) {
          arrive(lazy.current);
          return;
        }
        waiting.add(arrive);
        lazy.load().catch((error: unknown) => {
          if (waiting.has(arrive)) onErrorRef.current?.(error);
        });
        return () => { waiting.delete(arrive); };
      }, [isWaiting, onErrorRef]);
      return module.loaded ?? lazy.current;
    },
  };
  return lazy;
}
