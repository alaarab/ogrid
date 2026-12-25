import { act, renderHook } from '@testing-library/react';
import { useOGridCellNotes } from '../useOGridCellNotes';
import { useDataValidation } from '../useDataValidation';
import { useValidationRules } from '../useValidationRules';

it('keeps locally edited notes and validation rules with their sheet', () => {
  const { result, rerender } = renderHook((activeSheet: string) => ({
    notes: useOGridCellNotes({ activeSheet, cellNotesEditable: true }),
    validation: useValidationRules(undefined, undefined, activeSheet),
  }), { initialProps: 'One' });
  const note = { rowId: 1, columnId: 'a', text: 'Only on One' };
  const rule = { type: 'whole' as const, columnIds: ['a'], operator: 'greaterThan' as const, value: 0 };
  act(() => {
    result.current.notes.onCellNotesChange?.([note]);
    result.current.validation.change([rule]);
  });
  rerender('Two');
  expect(result.current.notes.cellNotes ?? []).toEqual([]);
  expect(result.current.validation.rules).toEqual([]);
  rerender('One');
  expect(result.current.notes.cellNotes).toEqual([note]);
  expect(result.current.validation.rules).toEqual([rule]);
});

it('discards the old sheet’s pending validation warning and its edits', () => {
  const item = { a: 1 };
  const apply = jest.fn();
  const { result, rerender } = renderHook((sheetKey: string) => useDataValidation({
    sheetKey, sheetRow: () => 0, context: { items: [item], columns: [{ columnId: 'a', name: 'A' }] },
    rules: [{ type: 'whole', columnIds: ['a'], operator: 'greaterThan', value: 0, errorAlert: { style: 'warning' } }],
  }), { initialProps: 'One' });
  act(() => { result.current.guard({ item, rowIndex: 0, columnId: 'a', oldValue: 1, newValue: -1 }, apply); });
  expect(result.current.alert?.style).toBe('warning');
  rerender('Two');
  expect(result.current.alert).toBeNull();
  act(() => { result.current.respond(true); });
  expect(apply).not.toHaveBeenCalled();
});
