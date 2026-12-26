import { renderHook, act } from '@testing-library/react';
import { useRichSelectState } from '../useRichSelectState';

describe('useRichSelectState', () => {
  const values = ['Apple', 'Banana', 'Cherry', 'Date', 'Elderberry'];
  const onCommit = jest.fn();
  const onCancel = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function setup(overrides = {}) {
    return renderHook(() =>
      useRichSelectState({
        values,
        initialValue: 'Apple',
        onCommit,
        onCancel,
        ...overrides,
      })
    );
  }

  it('returns all values when search is empty', () => {
    const { result } = setup();
    expect(result.current.filteredValues).toEqual(values);
  });

  it('filters values by search text (case-insensitive)', () => {
    const { result } = setup();
    act(() => { result.current.setSearchText('an'); });
    expect(result.current.filteredValues).toEqual(['Banana']);
  });

  it('returns empty array when no match', () => {
    const { result } = setup();
    act(() => { result.current.setSearchText('zzz'); });
    expect(result.current.filteredValues).toEqual([]);
  });

  it.each(['Enter', 'Tab'])('keeps Apple on ArrowDown and %s with no matches', (key) => {
    let value = 'Apple';
    const commit = jest.fn((next: string) => { value = next; });
    const { result } = setup({ values: ['Apple', 'Banana'], onCommit: commit });
    act(() => result.current.setSearchText('zzz'));
    for (const k of ['ArrowDown', key]) {
      act(() => result.current.handleKeyDown({ key: k, preventDefault() {}, stopPropagation() {} } as React.KeyboardEvent));
    }
    expect(commit).not.toHaveBeenCalled();
    expect(value).toBe('Apple');
  });

  it('uses formatValue for display text', () => {
    const formatValue = (v: unknown) => `Fruit: ${v}`;
    const { result } = setup({ formatValue });
    expect(result.current.getDisplayText('Apple')).toBe('Fruit: Apple');
  });

  it('commits selected value via selectValue', () => {
    const { result } = setup();
    act(() => { result.current.selectValue('Banana'); });
    expect(onCommit).toHaveBeenCalledWith('Banana');
  });

  it('keyboard ArrowDown increments highlighted index', () => {
    const { result } = setup();
    expect(result.current.highlightedIndex).toBe(0);
    act(() => {
      result.current.handleKeyDown({ key: 'ArrowDown', preventDefault: jest.fn(), stopPropagation: jest.fn() } as any);
    });
    expect(result.current.highlightedIndex).toBe(1);
  });

  it('keyboard ArrowUp decrements highlighted index (min 0)', () => {
    const { result } = setup();
    act(() => {
      result.current.handleKeyDown({ key: 'ArrowUp', preventDefault: jest.fn(), stopPropagation: jest.fn() } as any);
    });
    expect(result.current.highlightedIndex).toBe(0);
  });

  it('keyboard Enter commits highlighted value', () => {
    const { result } = setup();
    act(() => {
      result.current.handleKeyDown({ key: 'ArrowDown', preventDefault: jest.fn(), stopPropagation: jest.fn() } as any);
    });
    act(() => {
      result.current.handleKeyDown({ key: 'Enter', preventDefault: jest.fn(), stopPropagation: jest.fn() } as any);
    });
    expect(onCommit).toHaveBeenCalledWith('Banana');
  });

  it('keyboard Escape calls onCancel', () => {
    const { result } = setup();
    act(() => {
      result.current.handleKeyDown({ key: 'Escape', preventDefault: jest.fn(), stopPropagation: jest.fn() } as any);
    });
    expect(onCancel).toHaveBeenCalled();
  });

  it('formatValue filters correctly', () => {
    const formatValue = (v: unknown) => `item-${v}`;
    const { result } = setup({ formatValue });
    act(() => { result.current.setSearchText('item-ch'); });
    expect(result.current.filteredValues).toEqual(['Cherry']);
  });
});

describe('useRichSelectState Tab', () => {
  const tabValues = ['A', 'B', 'C'];

  it('commits the highlighted value and lets Tab bubble to the grid', () => {
    const onCommit = jest.fn();
    const { result } = renderHook(() =>
      useRichSelectState({ values: tabValues, initialValue: 'A', onCommit, onCancel: jest.fn() })
    );
    act(() => {
      result.current.handleKeyDown({ key: 'ArrowDown', preventDefault: jest.fn(), stopPropagation: jest.fn() } as any);
    });
    const e = { key: 'Tab', preventDefault: jest.fn(), stopPropagation: jest.fn() };
    act(() => { result.current.handleKeyDown(e as any); });
    expect(onCommit).toHaveBeenCalledWith('B');
    expect(e.preventDefault).toHaveBeenCalled();
    expect(e.stopPropagation).not.toHaveBeenCalled();
  });
});

describe('useRichSelectState search highlight (R14)', () => {
  it('Enter selects the first match after typing a search when the current value was lower in the list', () => {
    const onCommit = jest.fn();
    const fruit = ['Apple', 'Banana', 'Cherry'];
    const { result } = renderHook(() =>
      useRichSelectState({ values: fruit, initialValue: 'Cherry', onCommit, onCancel: jest.fn() })
    );
    act(() => { result.current.setSearchText('an'); });
    expect(result.current.highlightedIndex).toBe(0);
    act(() => { result.current.handleKeyDown({ key: 'Enter', preventDefault() {}, stopPropagation() {} } as unknown as React.KeyboardEvent); });
    expect(onCommit).toHaveBeenCalledWith('Banana');
  });

  it('keeps the highlighted choice when the parent passes an equal list again', () => {
    const values = ['Apple', 'Banana', 'Cherry'];
    const { result, rerender } = renderHook(({ list }) => useRichSelectState({ values: list, initialValue: 'Apple', onCommit: jest.fn(), onCancel: jest.fn() }), { initialProps: { list: [...values] } });
    act(() => { result.current.handleKeyDown({ key: 'ArrowDown', preventDefault() {}, stopPropagation() {} } as never); });
    expect(result.current.highlightedIndex).toBe(1);
    rerender({ list: [...values] });
    expect(result.current.highlightedIndex).toBe(1);
    rerender({ list: ['Fig', ...values] });
    expect(result.current.highlightedIndex).toBe(1);
    rerender({ list: ['Fig', 'Grape', ...values] });
    expect(result.current.highlightedIndex).toBe(2);
  });

  const onCommit = jest.fn();
  const open = (initialValue: string) =>
    renderHook(() => useRichSelectState({ values: ['Apple', 'Banana', 'Cherry'], initialValue, onCommit, onCancel: jest.fn() }));

  it.each([['', 'a blank cell'], ['Fig', 'a value that is no longer a choice']])('Enter and Tab keep %p (%s)', (initialValue) => {
    for (const key of ['Enter', 'Tab']) {
      const { result } = open(initialValue);
      expect(result.current.highlightedIndex).toBe(-1);
      act(() => { result.current.handleKeyDown({ key, preventDefault: jest.fn(), stopPropagation: jest.fn() } as any); });
      expect(onCommit).toHaveBeenLastCalledWith(initialValue);
    }
  });

  it('a search that is cleared again goes back to the current value', () => {
    const { result } = open('');
    act(() => { result.current.setSearchText('an'); });
    expect(result.current.highlightedIndex).toBe(0);
    act(() => { result.current.setSearchText(''); });
    expect(result.current.highlightedIndex).toBe(-1);
    act(() => { result.current.handleKeyDown({ key: 'ArrowDown', preventDefault: jest.fn(), stopPropagation: jest.fn() } as any); });
    act(() => { result.current.handleKeyDown({ key: 'Enter', preventDefault: jest.fn(), stopPropagation: jest.fn() } as any); });
    expect(onCommit).toHaveBeenLastCalledWith('Apple');
  });
});
