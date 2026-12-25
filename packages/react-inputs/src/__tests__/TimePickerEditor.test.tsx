import '@testing-library/jest-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TimePickerEditor } from '../TimePicker/TimePickerEditor';
import type { ICellEditorProps } from '@alaarab/ogrid-core';

type TimePickerParams = NonNullable<ICellEditorProps<{ id: number }>['cellEditorParams']> & {
  minuteStep?: number;
};

type TimePickerTestProps = Omit<ICellEditorProps<{ id: number }>, 'cellEditorParams'> & {
  cellEditorParams?: TimePickerParams;
};

function createMockProps(overrides: Partial<TimePickerTestProps> = {}): TimePickerTestProps {
  return {
    value: '2:30 PM',
    onValueChange: jest.fn(),
    onCommit: jest.fn(),
    onCancel: jest.fn(),
    item: { id: 1 },
    column: { columnId: 'time', name: 'Time' },
    ...overrides,
  };
}

function renderEditor(overrides: Partial<TimePickerTestProps> = {}) {
  const props = createMockProps(overrides);
  const result = render(<TimePickerEditor {...props} />);
  return { ...result, props };
}

function getInput(): HTMLInputElement {
  return screen.getByLabelText('Time') as HTMLInputElement;
}

describe('TimePickerEditor', () => {
  describe('I08 - hour/minute/AM-PM selections are committable', () => {
    it('commits the picked hour and minute via the Apply button', async () => {
      const user = userEvent.setup();
      const { props } = renderEditor({ value: '2:30 PM' });

      await user.click(screen.getByRole('option', { name: '3' }));
      await user.click(screen.getByRole('option', { name: '05' }));
      await user.click(screen.getByRole('button', { name: 'Apply' }));

      expect(props.onValueChange).toHaveBeenLastCalledWith('3:05 PM');
      expect(props.onCommit).toHaveBeenCalled();
    });

    it('renders an Apply button', () => {
      renderEditor();
      expect(screen.getByRole('button', { name: 'Apply' })).toBeInTheDocument();
    });
  });

  describe('I01 - invalid minuteStep does not hang', () => {
    it('renders minute options when minuteStep is 0', () => {
      renderEditor({ value: '2:30 PM', cellEditorParams: { minuteStep: 0 } });
      expect(screen.getByRole('option', { name: '00' })).toBeInTheDocument();
    });
  });

  describe('I07 - Enter validates input', () => {
    it('refuses to commit unparseable text', async () => {
      const user = userEvent.setup();
      const { props } = renderEditor({ value: '2:30 PM' });

      const input = getInput();
      await user.clear(input);
      await user.type(input, '25:99');
      await user.keyboard('{Enter}');

      expect(props.onCommit).not.toHaveBeenCalled();
    });

    it('commits the canonical value for valid text', async () => {
      const user = userEvent.setup();
      const { props } = renderEditor({ value: '2:30 PM' });

      const input = getInput();
      await user.clear(input);
      await user.type(input, '9:15 AM');
      await user.keyboard('{Enter}');

      expect(props.onValueChange).toHaveBeenLastCalledWith('9:15 AM');
      expect(props.onCommit).toHaveBeenCalled();
    });
  });

  describe('I10 - stored 24-hour format is preserved', () => {
    it('shows and re-commits "14:30" as 24-hour, not "2:30 PM"', async () => {
      const user = userEvent.setup();
      const { props } = renderEditor({ value: '14:30' });

      expect(getInput().value).toBe('14:30');

      await user.click(getInput());
      await user.keyboard('{Enter}');

      expect(props.onValueChange).toHaveBeenLastCalledWith('14:30');
    });
  });

  describe('I10 - stored seconds are preserved', () => {
    it('opens "14:30:45" and re-commits it unchanged', async () => {
      const user = userEvent.setup();
      const { props } = renderEditor({ value: '14:30:45' });
      expect(getInput().value).toBe('14:30:45');
      await user.click(getInput());
      await user.keyboard('{Enter}');
      expect(props.onValueChange).toHaveBeenLastCalledWith('14:30:45');
    });

    it('zeroes the seconds once the minute changes', async () => {
      const user = userEvent.setup();
      const { props } = renderEditor({ value: '14:30:45' });
      await user.clear(getInput());
      await user.type(getInput(), '15:00:00');
      await user.keyboard('{Enter}');
      expect(props.onValueChange).toHaveBeenLastCalledWith('15:00:00');
    });
  });

  it('Apply saves the time shown for a blank cell', async () => {
    const { props } = renderEditor({ value: null });
    const shown = getInput().value;
    expect(shown).not.toBe('');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Apply' }));
    expect(props.onValueChange).toHaveBeenLastCalledWith(shown);
    expect(props.onCommit).toHaveBeenCalledTimes(1);
  });

  it('Apply refuses unparseable text and clears the cell for an empty box', async () => {
    const user = userEvent.setup();
    const { props } = renderEditor({ value: '2:30 PM' });
    fireEvent.change(getInput(), { target: { value: '25:99' } });
    expect(props.onValueChange).toHaveBeenLastCalledWith('2:30 PM');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(props.onCommit).not.toHaveBeenCalled();
    await user.clear(getInput());
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(props.onValueChange).toHaveBeenLastCalledWith('');
    expect(props.onCommit).toHaveBeenCalledTimes(1);
  });

  describe('hour, minute and AM/PM lists', () => {
    it('are named listboxes that expose the selected option and take one tab stop each', () => {
      renderEditor({ value: '2:30 PM' });
      for (const [name, selected] of [['Hour', '2'], ['Minute', '30'], ['AM or PM', 'PM']] as const) {
        const list = within(screen.getByRole('listbox', { name }));
        expect(list.getByRole('option', { selected: true })).toHaveTextContent(selected);
        expect(list.getAllByRole('option').filter((o) => o.tabIndex === 0)).toEqual([list.getByRole('option', { selected: true })]);
      }
    });

    it('arrow keys, Home and End choose an option without reaching the grid', () => {
      const onKeyDown = jest.fn();
      const props = createMockProps({ value: '2:30 PM' });
      // The wrapper stands in for the grid around the editor.
      render(<div onKeyDown={onKeyDown}><TimePickerEditor {...props} /></div>);
      const press = (key: string) => fireEvent.keyDown(document.activeElement as Element, { key });
      screen.getByRole('option', { name: '2' }).focus();
      press('ArrowDown');
      expect(props.onValueChange).toHaveBeenLastCalledWith('3:30 PM');
      expect(screen.getByRole('option', { name: '3' })).toHaveFocus();
      press('ArrowUp');
      expect(props.onValueChange).toHaveBeenLastCalledWith('2:30 PM');
      press('End');
      expect(props.onValueChange).toHaveBeenLastCalledWith('11:30 PM');
      press('Home');
      expect(props.onValueChange).toHaveBeenLastCalledWith('12:30 PM');
      expect(onKeyDown).not.toHaveBeenCalled();
    });
  });
});
