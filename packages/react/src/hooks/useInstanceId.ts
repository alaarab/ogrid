import * as React from 'react';

let counter = 0;
const useCountedId = (): string => React.useState(() => String(++counter))[0];
// React 17 has no useId. The copy keeps bundlers from reporting the missing export.
const useReactId = ({ ...React } as { useId?: () => string }).useId ?? useCountedId;

/** An element id for this component instance, the same on the server and in the browser (React 18 and later). */
export function useInstanceId(prefix: string): string {
  return `${prefix}-${useReactId().replace(/\W/g, '')}`;
}
