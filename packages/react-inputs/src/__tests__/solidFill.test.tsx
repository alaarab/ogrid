/** Filled parts take their background and text colour from one pair, so both stay readable in a dark theme. */
import { render, screen } from '@testing-library/react';
import type { ICellEditorProps } from '@alaarab/ogrid-core';
import { DatePickerEditor } from '../DatePicker/DatePickerEditor';
import { DateTimePickerEditor } from '../DateTimePicker/DateTimePickerEditor';
import { TagsEditor } from '../Tags/TagsEditor';
import { TimePickerEditor } from '../TimePicker/TimePickerEditor';

function props(value: unknown): ICellEditorProps<{ id: number }> {
  return {
    value, onValueChange: jest.fn(), onCommit: jest.fn(), onCancel: jest.fn(),
    item: { id: 1 }, column: { columnId: 'c', name: 'C' },
  };
}

function expectPair(el: HTMLElement) {
  const style = el.getAttribute('style') ?? '';
  expect(style).toMatch(/background: var\(--ogrid-primary, #0078d4\)/);
  expect(style).toMatch(/[; ]color: var\(--ogrid-primary-fg, #fff\)/);
}

it('selected day, selected time and Apply use the primary colour pair', () => {
  const { unmount } = render(<DatePickerEditor {...props('2024-03-15')} />);
  expectPair(screen.getByRole('button', { name: 'March 15, 2024' }));
  unmount();
  const dateTime = render(<DateTimePickerEditor {...props('2024-03-15 2:30 PM')} />);
  expectPair(screen.getByRole('button', { name: 'March 15, 2024' }));
  dateTime.unmount();
  const time = render(<TimePickerEditor {...props('2:30 PM')} />);
  for (const option of screen.getAllByRole('option', { selected: true })) expectPair(option);
  time.unmount();
  render(<TagsEditor {...props('a')} />);
  expectPair(screen.getByRole('button', { name: 'Apply tags' }));
});
