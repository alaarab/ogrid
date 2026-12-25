import { useCallback, useState } from 'react';
import type { IDataValidationRule } from '@alaarab/ogrid-core';
import { useLatestRef } from './useLatestRef';
const EMPTY: never[] = [];
/** Local editing also works with a read-only initial rules prop; callbacks can persist it. */
export function useValidationRules<T>(rules: IDataValidationRule<T>[] | undefined, onChange?: (rules: IDataValidationRule<T>[]) => void, sheet?: string) {
  type Local = { input: typeof rules; rules: IDataValidationRule<T>[] };
  const [bySheet, setBySheet] = useState(() => new Map<string | undefined, Local>());
  const state = bySheet.get(sheet);
  if (state && state.input !== rules) {
    const next = new Map(bySheet);
    next.delete(sheet);
    setBySheet(next);
  }
  const latest = useLatestRef({ rules, onChange });
  const change = useCallback((next: IDataValidationRule<T>[]) => {
    const input = latest.current.rules;
    setBySheet(previous => new Map(previous).set(sheet, { input, rules: next }));
    latest.current.onChange?.(next);
  }, [latest, sheet]);
  return { rules: state && state.input === rules ? state.rules : rules ?? EMPTY, change };
}
