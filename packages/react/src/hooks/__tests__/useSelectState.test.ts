import { act, renderHook } from '@testing-library/react';
import { useSelectState } from '../useSelectState';

const values = ['Open', 'Closed'];

function open(initialValue: unknown) {
  const onCommit = jest.fn();
  const { result } = renderHook(() => useSelectState({ values, initialValue, onCommit, onCancel: jest.fn() }));
  const press = (key: string) => act(() => {
    result.current.handleKeyDown({ key, preventDefault: () => {}, stopPropagation: () => {} } as unknown as React.KeyboardEvent);
  });
  return { result, onCommit, press };
}

describe('useSelectState', () => {
  it.each([[null], [''], ['Legacy']])('Enter and Tab keep %p, which is not a choice', (value) => {
    for (const key of ['Enter', 'Tab']) {
      const { result, onCommit, press } = open(value);
      expect(result.current.highlightedIndex).toBe(-1);
      press(key);
      expect(onCommit.mock.calls).toEqual([[value]]);
    }
  });

  it('the arrow keys start at the first choice, and Enter saves the highlighted one', () => {
    const { result, onCommit, press } = open('');
    press('ArrowDown');
    expect(result.current.highlightedIndex).toBe(0);
    press('Enter');
    expect(onCommit.mock.calls).toEqual([['Open']]);
  });

  it('opens on the current value', () => {
    const { result, press, onCommit } = open('Closed');
    expect(result.current.highlightedIndex).toBe(1);
    press('ArrowUp');
    press('Tab');
    expect(onCommit.mock.calls).toEqual([['Open']]);
  });
});
