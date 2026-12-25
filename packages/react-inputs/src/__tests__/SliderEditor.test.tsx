import '@testing-library/jest-dom';
import { render, screen, act, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SliderEditor } from '../Slider/SliderEditor';
import type { ICellEditorProps } from '@alaarab/ogrid-core';

// ---------- Helpers ----------

type SliderEditorParams = NonNullable<ICellEditorProps<{ id: number }>['cellEditorParams']> & {
  min?: number;
  max?: number;
  step?: number;
};

type SliderEditorTestProps = Omit<ICellEditorProps<{ id: number }>, 'cellEditorParams'> & {
  cellEditorParams?: SliderEditorParams;
};

function createMockProps(
  overrides: Partial<SliderEditorTestProps> = {},
): SliderEditorTestProps {
  return {
    value: 50,
    onValueChange: jest.fn(),
    onCommit: jest.fn(),
    onCancel: jest.fn(),
    item: { id: 1 },
    column: { columnId: 'progress', name: 'Progress' },
    ...overrides,
  };
}

function renderEditor(overrides: Partial<SliderEditorTestProps> = {}) {
  const props = createMockProps(overrides);
  const result = render(<SliderEditor {...props} />);
  return { ...result, props };
}

function getValueInput(): HTMLInputElement {
  return screen.getByRole('textbox') as HTMLInputElement;
}

// ---------- Tests ----------

describe('SliderEditor', () => {
  // ── 1. Rendering ──

  describe('Rendering', () => {
    it('renders without errors', () => {
      expect(() => renderEditor()).not.toThrow();
    });

    it('renders a text input with the initial value', () => {
      renderEditor({ value: 50 });
      const input = getValueInput();
      expect(input).toBeInTheDocument();
      expect(input.value).toBe('50');
    });

    it('shows min and max range labels (default 0 and 100)', () => {
      renderEditor({ value: 50 });
      expect(screen.getByText('0')).toBeInTheDocument();
      expect(screen.getByText('100')).toBeInTheDocument();
    });

    it('shows custom min and max labels', () => {
      renderEditor({
        value: 5,
        cellEditorParams: { min: 1, max: 10, step: 1 },
      });
      expect(screen.getByText('1')).toBeInTheDocument();
      expect(screen.getByText('10')).toBeInTheDocument();
    });

    it('shows current value as a label', () => {
      renderEditor({ value: 75 });
      // The value label is a <span> alongside the input
      expect(screen.getByText('75')).toBeInTheDocument();
    });
  });

  // ── 2. Initial Value ──

  describe('Initial Value', () => {
    it('null value defaults to min (0)', () => {
      renderEditor({ value: null });
      const input = getValueInput();
      expect(input.value).toBe('0');
    });

    it('undefined value defaults to min', () => {
      renderEditor({ value: undefined });
      const input = getValueInput();
      expect(input.value).toBe('0');
    });

    it('value above max is clamped to max', () => {
      renderEditor({ value: 200, cellEditorParams: { min: 0, max: 100, step: 1 } });
      const input = getValueInput();
      expect(input.value).toBe('100');
    });

    it('value below min is clamped to min', () => {
      renderEditor({ value: -50, cellEditorParams: { min: 0, max: 100, step: 1 } });
      const input = getValueInput();
      expect(input.value).toBe('0');
    });

    it('string numeric value is parsed', () => {
      renderEditor({ value: '42' });
      const input = getValueInput();
      expect(input.value).toBe('42');
    });
  });

  // ── 3. Text Input Interaction ──

  describe('Text Input', () => {
    it('typing a valid number in the input calls onValueChange', async () => {
      const user = userEvent.setup();
      const { props } = renderEditor({ value: 50 });

      const input = getValueInput();
      await user.clear(input);
      await user.type(input, '75');

      expect(props.onValueChange).toHaveBeenCalled();
    });

    it('pressing Enter on the input calls onCommit', async () => {
      const user = userEvent.setup();
      const { props } = renderEditor({ value: 50 });

      const input = getValueInput();
      await user.click(input);
      await user.keyboard('{Enter}');

      expect(props.onCommit).toHaveBeenCalled();
    });

    it('pressing Escape on the input calls onCancel', async () => {
      const user = userEvent.setup();
      const { props } = renderEditor({ value: 50 });

      const input = getValueInput();
      await user.click(input);
      await user.keyboard('{Escape}');

      expect(props.onCancel).toHaveBeenCalled();
    });

    it('typing a number within range updates the value label', async () => {
      const user = userEvent.setup();
      renderEditor({ value: 50 });

      const input = getValueInput();
      await user.clear(input);
      await user.type(input, '80');

      expect(screen.getByText('80')).toBeInTheDocument();
    });
  });

  // ── 4. Range Info ──

  describe('Range Info', () => {
    it('shows Value label text', () => {
      renderEditor({ value: 50 });
      expect(screen.getByText('Value:')).toBeInTheDocument();
    });

    it('respects step snapping  -  value typed snaps to step', async () => {
      const user = userEvent.setup();
      const { props } = renderEditor({
        value: 0,
        cellEditorParams: { min: 0, max: 100, step: 10 },
      });

      const input = getValueInput();
      await user.clear(input);
      await user.type(input, '53');

      // 53 snaps to 50 (nearest multiple of 10)
      expect(props.onValueChange).toHaveBeenCalledWith(50);
    });
  });

  // ── 5. Edge Cases ──

  describe('Edge Cases', () => {
    it('renders with custom step', () => {
      renderEditor({ value: 5, cellEditorParams: { min: 0, max: 10, step: 2.5 } });
      expect(screen.getByText('5')).toBeInTheDocument();
    });

    it('non-numeric value input falls back to min', () => {
      renderEditor({ value: 'not-a-number' });
      const input = getValueInput();
      expect(input.value).toBe('0');
    });

    it('I08 - clicking the track commits the picked value', async () => {
      const { props } = renderEditor({ value: 50 });
      const thumb = screen.getByRole('slider', { name: 'Slider' });
      const track = thumb.parentElement as HTMLElement;

      fireEvent.click(track);

      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });

      expect(props.onValueChange).toHaveBeenCalled();
      expect(props.onCommit).toHaveBeenCalled();
    });

    it('I08 - a thumb drag that ends with a click on the track commits once', async () => {
      const { props } = renderEditor({ value: 50 });
      const thumb = screen.getByRole('slider', { name: 'Slider' });
      const track = thumb.parentElement as HTMLElement;

      fireEvent.pointerDown(thumb, { button: 0 });
      fireEvent.pointerUp(document);
      fireEvent.click(track);

      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });

      expect(props.onCommit).toHaveBeenCalledTimes(1);
    });

    it('I13 - clearing the value box does not commit 0', async () => {
      const user = userEvent.setup();
      const { props } = renderEditor({ value: 50 });

      const input = getValueInput();
      await user.clear(input);
      await user.keyboard('{Enter}');

      expect(props.onValueChange).not.toHaveBeenCalledWith(0);
      expect(props.onCommit).toHaveBeenCalled();
    });

    it('I04 - the slider thumb is focusable and adjusts with arrow keys', async () => {
      const user = userEvent.setup();
      const { props } = renderEditor({ value: 50 });

      const thumb = screen.getByRole('slider', { name: 'Slider' });
      thumb.focus();
      await user.keyboard('{ArrowUp}');

      expect(props.onValueChange).toHaveBeenCalledWith(51);
    });
  });

  it('Enter without a change reports nothing, so an off-step or blank cell keeps its value', () => {
    for (const value of [47, null]) {
      const { props, unmount } = renderEditor({ value, cellEditorParams: { min: 0, max: 100, step: 5 } });
      fireEvent.keyDown(getValueInput(), { key: 'Enter' });
      expect(props.onCommit).toHaveBeenCalledTimes(1);
      expect(props.onValueChange).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('emptying the value box clears the cell, and text that is no number keeps it', () => {
    const { props } = renderEditor({ value: 47, cellEditorParams: { step: 5 } });
    fireEvent.change(getValueInput(), { target: { value: '' } });
    expect(props.onValueChange).toHaveBeenLastCalledWith('');
    fireEvent.change(getValueInput(), { target: { value: '-' } });
    expect(props.onValueChange).toHaveBeenLastCalledWith(47);
  });

  it('the thumb is dragged with pointer events, so touch works too', async () => {
    const { props } = renderEditor({ value: 50 });
    const thumb = screen.getByRole('slider', { name: 'Slider' });
    (thumb.parentElement as HTMLElement).getBoundingClientRect = () => new DOMRect(0, 0, 200, 6);
    expect(thumb.style.touchAction).toBe('none');
    fireEvent.pointerDown(thumb, { button: 0, pointerType: 'touch', clientX: 100 });
    fireEvent.pointerMove(document, { pointerType: 'touch', clientX: 160 });
    expect(props.onValueChange).toHaveBeenLastCalledWith(80);
    fireEvent.pointerUp(document, { pointerType: 'touch', clientX: 160 });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(props.onCommit).toHaveBeenCalledTimes(1);
    fireEvent.pointerMove(document, { clientX: 20 });
    expect(props.onValueChange).toHaveBeenLastCalledWith(80);
  });
});
