import * as React from 'react';

/**
 * A component in a file of its own, which loads when it is first shown. The hook
 * returns it once it's there, and what stands in for it can keep the focus until
 * then. `React.lazy` would leave its fallback on the page for 300 ms or more.
 */
export function lazyPart<P>(load: () => Promise<React.ComponentType<P>>): () => React.ComponentType<P> | undefined {
  let part: React.ComponentType<P> | undefined;
  return function useLazyPart() {
    const [, setLoaded] = React.useState(false);
    React.useEffect(() => {
      if (part) return;
      load().then(
        (loaded) => { part = loaded; setLoaded(true); },
        // In a render, for the page's error boundary.
        (error) => setLoaded(() => { throw error; }),
      );
    }, []);
    return part;
  };
}
