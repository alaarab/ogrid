import { act, renderHook } from '@testing-library/react';
import { useOGridCellNotes } from '../useOGridCellNotes';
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
