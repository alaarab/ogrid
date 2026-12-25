import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { useGridFocus } from '../useGridFocus';
import { useRangeSelection } from '../useRangeSelection';

describe('useGridFocus', () => {
  it('starts with no active cell', () => {
    const { result } = renderHook(() =>
      useGridFocus({ rowCount: 5, colCount: 3 }),
    );
    expect(result.current.activeCell).toBeNull();
  });

  it('setActiveCell sets the coordinate', () => {
    const { result } = renderHook(() =>
      useGridFocus({ rowCount: 5, colCount: 3 }),
    );
    act(() => result.current.setActiveCell({ row: 2, col: 1 }));
    expect(result.current.activeCell).toEqual({ row: 2, col: 1 });
  });

  it('moveDown advances by 1', () => {
    const { result } = renderHook(() =>
      useGridFocus({ rowCount: 5, colCount: 3 }),
    );
    act(() => result.current.setActiveCell({ row: 0, col: 0 }));
    act(() => result.current.moveDown());
    expect(result.current.activeCell).toEqual({ row: 1, col: 0 });
  });

  it('moveDown clamps at the bottom edge', () => {
    const { result } = renderHook(() =>
      useGridFocus({ rowCount: 3, colCount: 3 }),
    );
    act(() => result.current.setActiveCell({ row: 2, col: 1 }));
    act(() => result.current.moveDown());
    expect(result.current.activeCell).toEqual({ row: 2, col: 1 });
  });

  it('moveUp / moveLeft / moveRight respect bounds', () => {
    const { result } = renderHook(() =>
      useGridFocus({ rowCount: 3, colCount: 3 }),
    );
    act(() => result.current.setActiveCell({ row: 0, col: 0 }));
    act(() => result.current.moveUp());
    expect(result.current.activeCell).toEqual({ row: 0, col: 0 });
    act(() => result.current.moveLeft());
    expect(result.current.activeCell).toEqual({ row: 0, col: 0 });
    act(() => result.current.moveRight());
    expect(result.current.activeCell).toEqual({ row: 0, col: 1 });
    act(() => result.current.moveRight());
    expect(result.current.activeCell).toEqual({ row: 0, col: 2 });
    act(() => result.current.moveRight());
    expect(result.current.activeCell).toEqual({ row: 0, col: 2 });
  });

  it('moveToRowStart and moveToRowEnd', () => {
    const { result } = renderHook(() =>
      useGridFocus({ rowCount: 5, colCount: 4 }),
    );
    act(() => result.current.setActiveCell({ row: 2, col: 2 }));
    act(() => result.current.moveToRowStart());
    expect(result.current.activeCell).toEqual({ row: 2, col: 0 });
    act(() => result.current.moveToRowEnd());
    expect(result.current.activeCell).toEqual({ row: 2, col: 3 });
  });

  it('moveToStart and moveToEnd', () => {
    const { result } = renderHook(() =>
      useGridFocus({ rowCount: 5, colCount: 4 }),
    );
    act(() => result.current.setActiveCell({ row: 2, col: 2 }));
    act(() => result.current.moveToStart());
    expect(result.current.activeCell).toEqual({ row: 0, col: 0 });
    act(() => result.current.moveToEnd());
    expect(result.current.activeCell).toEqual({ row: 4, col: 3 });
  });

  it('keyDownHandler ArrowDown moves active cell', () => {
    const { result } = renderHook(() =>
      useGridFocus({ rowCount: 5, colCount: 3 }),
    );
    act(() => result.current.setActiveCell({ row: 0, col: 0 }));
    const handler = result.current.getKeyDownHandler();

    const e = { key: 'ArrowDown' };
    act(() => handler(e));
    expect(result.current.activeCell).toEqual({ row: 1, col: 0 });
  });

  it('keyDownHandler Tab advances right; Shift+Tab goes left', () => {
    const { result } = renderHook(() =>
      useGridFocus({ rowCount: 3, colCount: 3 }),
    );
    act(() => result.current.setActiveCell({ row: 0, col: 1 }));
    const handler = result.current.getKeyDownHandler();
    act(() => handler({ key: 'Tab' }));
    expect(result.current.activeCell).toEqual({ row: 0, col: 2 });
    act(() => handler({ key: 'Tab', shiftKey: true }));
    expect(result.current.activeCell).toEqual({ row: 0, col: 1 });
  });

  it('keyDownHandler Enter moves down; Shift+Enter moves up', () => {
    const { result } = renderHook(() =>
      useGridFocus({ rowCount: 5, colCount: 3 }),
    );
    act(() => result.current.setActiveCell({ row: 1, col: 0 }));
    const handler = result.current.getKeyDownHandler();
    act(() => handler({ key: 'Enter' }));
    expect(result.current.activeCell).toEqual({ row: 2, col: 0 });
    act(() => handler({ key: 'Enter', shiftKey: true }));
    expect(result.current.activeCell).toEqual({ row: 1, col: 0 });
  });

  it('keyDownHandler Home/End scope to current row, Ctrl+Home/End jump to corners', () => {
    const { result } = renderHook(() =>
      useGridFocus({ rowCount: 5, colCount: 4 }),
    );
    act(() => result.current.setActiveCell({ row: 2, col: 2 }));
    const handler = result.current.getKeyDownHandler();

    act(() => handler({ key: 'Home' }));
    expect(result.current.activeCell).toEqual({ row: 2, col: 0 });

    act(() => handler({ key: 'End' }));
    expect(result.current.activeCell).toEqual({ row: 2, col: 3 });

    act(() => handler({ key: 'Home', ctrlKey: true }));
    expect(result.current.activeCell).toEqual({ row: 0, col: 0 });

    act(() => handler({ key: 'End', ctrlKey: true }));
    expect(result.current.activeCell).toEqual({ row: 4, col: 3 });
  });

  it('keyDownHandler PageUp/PageDown jump by pageSize', () => {
    const { result } = renderHook(() =>
      useGridFocus({ rowCount: 50, colCount: 3, pageSize: 10 }),
    );
    act(() => result.current.setActiveCell({ row: 5, col: 0 }));
    const handler = result.current.getKeyDownHandler();

    act(() => handler({ key: 'PageDown' }));
    expect(result.current.activeCell).toEqual({ row: 15, col: 0 });

    act(() => handler({ key: 'PageUp' }));
    expect(result.current.activeCell).toEqual({ row: 5, col: 0 });
  });

  it('keyDownHandler ignores other keys', () => {
    const { result } = renderHook(() =>
      useGridFocus({ rowCount: 3, colCount: 3 }),
    );
    act(() => result.current.setActiveCell({ row: 0, col: 0 }));
    const handler = result.current.getKeyDownHandler();
    act(() => handler({ key: 'a' }));
    expect(result.current.activeCell).toEqual({ row: 0, col: 0 });
  });
});

describe('useGridFocus audit regressions', () => {
  it('first ArrowDown with no active cell focuses (0,0)', () => {
    const { result } = renderHook(() => useGridFocus({ rowCount: 5, colCount: 3 }));
    act(() => { result.current.moveDown(); });
    expect(result.current.activeCell).toEqual({ row: 0, col: 0 });
  });

  it('chains several moves in one tick', () => {
    const { result } = renderHook(() => useGridFocus({ rowCount: 5, colCount: 3 }));
    act(() => {
      result.current.setActiveCell({ row: 0, col: 0 });
      result.current.moveDown();
      result.current.moveDown();
      result.current.moveRight();
    });
    expect(result.current.activeCell).toEqual({ row: 2, col: 1 });
  });

  it('calls rangeSelection outside the state updater (once per move under StrictMode)', () => {
    const startRange = jest.fn();
    const rangeSelection = { startRange, extendRange: jest.fn() } as unknown as Parameters<typeof useGridFocus>[0]['rangeSelection'];
    const { result } = renderHook(() => useGridFocus({ rowCount: 5, colCount: 3, rangeSelection }), {
      wrapper: React.StrictMode,
    });
    act(() => { result.current.setActiveCell({ row: 1, col: 1 }); });
    act(() => { result.current.moveDown(); });
    expect(startRange).toHaveBeenCalledTimes(1);
    expect(startRange).toHaveBeenCalledWith(2, 1);
  });
});

function setup(params: Partial<Parameters<typeof useGridFocus>[0]> = {}, rowCount = 6, colCount = 5) {
  const { result } = renderHook(() => {
    const range = useRangeSelection({ rowCount, colCount });
    const focus = useGridFocus({ rowCount, colCount, rangeSelection: range, ...params });
    return { range, focus };
  });
  const press = (key: string, extra: Partial<Parameters<ReturnType<ReturnType<typeof useGridFocus>['getKeyDownHandler']>>[0]> = {}) => {
    const e = { key, preventDefault: jest.fn(), ...extra };
    act(() => result.current.focus.getKeyDownHandler()(e));
    return e;
  };
  return { result, press };
}

describe('useGridFocus range keyboard navigation', () => {
  it('grows and shrinks from the moving corner while the active cell stays at the anchor', () => {
    const { result, press } = setup();
    const anchor = { row: 2, col: 2 };
    act(() => result.current.focus.setActiveCell(anchor));
    press('ArrowUp', { shiftKey: true });
    act(() => {
      const handler = result.current.focus.getKeyDownHandler();
      handler({ key: 'ArrowLeft', shiftKey: true });
      handler({ key: 'ArrowLeft', shiftKey: true });
    });
    expect(result.current.focus.activeCell).toEqual(anchor);
    expect(result.current.range.focus).toEqual({ row: 1, col: 0 });
    expect(result.current.range.range).toEqual({ startRow: 1, startCol: 0, endRow: 2, endCol: 2 });

    press('ArrowRight', { shiftKey: true });
    press('ArrowDown', { shiftKey: true });
    expect(result.current.focus.activeCell).toEqual(anchor);
    expect(result.current.range.range).toEqual({ startRow: 2, startCol: 1, endRow: 2, endCol: 2 });

    press('ArrowRight');
    expect(result.current.focus.activeCell).toEqual({ row: 2, col: 3 });
    expect(result.current.range.range).toEqual({ startRow: 2, startCol: 3, endRow: 2, endCol: 3 });
  });

  it('extends Shift+Home/End on the moving row and Ctrl/Cmd+Shift+Home/End to the grid corners', () => {
    const { result, press } = setup();
    const anchor = { row: 2, col: 2 };
    act(() => {
      result.current.focus.setActiveCell(anchor);
      result.current.range.startRange(anchor.row, anchor.col);
      result.current.range.extendRange(3, 1);
    });
    press('Home', { shiftKey: true });
    expect(result.current.range.focus).toEqual({ row: 3, col: 0 });
    press('End', { shiftKey: true });
    expect(result.current.range.range).toEqual({ startRow: 2, startCol: 2, endRow: 3, endCol: 4 });
    press('Home', { shiftKey: true, ctrlKey: true });
    expect(result.current.range.range).toEqual({ startRow: 0, startCol: 0, endRow: 2, endCol: 2 });
    press('End', { shiftKey: true, metaKey: true });
    expect(result.current.range.range).toEqual({ startRow: 2, startCol: 2, endRow: 5, endCol: 4 });
    expect(result.current.focus.activeCell).toEqual(anchor);
  });

  it('extends Shift+PageUp/Down from the moving corner', () => {
    const { result, press } = setup({ pageSize: 2 });
    const anchor = { row: 2, col: 2 };
    act(() => result.current.focus.setActiveCell(anchor));
    press('ArrowRight', { shiftKey: true });
    press('PageUp', { shiftKey: true });
    expect(result.current.range.range).toEqual({ startRow: 0, startCol: 2, endRow: 2, endCol: 3 });
    press('PageDown', { shiftKey: true });
    expect(result.current.range.focus).toEqual({ row: 2, col: 3 });
    expect(result.current.focus.activeCell).toEqual(anchor);
  });

  it.each([
    { key: 'Enter', stops: [[2, 3], [1, 4], [2, 4], [1, 3]] },
    { key: 'Tab', stops: [[1, 4], [2, 3], [2, 4], [1, 3]] },
  ])('cycles $key in both directions and wraps without changing the range', ({ key, stops }) => {
    const { result, press } = setup();
    const selection = { startRow: 1, startCol: 3, endRow: 2, endCol: 4 };
    act(() => {
      result.current.focus.setActiveCell({ row: 1, col: 3 });
      result.current.range.setRange(selection);
    });
    const walk = (coordinates: number[][], shiftKey: boolean) => {
      for (const [row, col] of coordinates) {
        expect(press(key, { shiftKey }).preventDefault).toHaveBeenCalled();
        expect(result.current.focus.activeCell).toEqual({ row, col });
        expect(result.current.range.range).toEqual(selection);
      }
    };
    walk(stops, false);
    walk([...stops.slice(0, -1).reverse(), [1, 3]], true);

    // Extending after cycling uses the current active cell as the new anchor.
    press(key);
    const anchor = result.current.focus.activeCell;
    press('ArrowLeft', { shiftKey: true });
    expect(result.current.focus.activeCell).toEqual(anchor);
    expect(result.current.range.anchor).toEqual(anchor);
  });

  it.each(['input', 'textarea', 'select', 'div'])('leaves navigation keys to a text-entry %s', (tag) => {
    const { result, press } = setup();
    const target = document.createElement(tag);
    if (tag === 'div') target.setAttribute('contenteditable', 'true');
    const anchor = { row: 2, col: 2 };
    act(() => result.current.focus.setActiveCell(anchor));
    for (const key of ['ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Enter', 'Tab']) {
      expect(press(key, { target }).preventDefault).not.toHaveBeenCalled();
    }
    expect(result.current.focus.activeCell).toEqual(anchor);
    expect(result.current.range.range).toBeNull();
  });

  it('keeps navigation inside a descendant of a contenteditable cell', () => {
    const { result, press } = setup();
    const root = document.createElement('div');
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'plaintext-only');
    const target = document.createElement('span');
    editor.append(target);
    root.append(editor);
    const active = { row: 2, col: 2 };
    act(() => result.current.focus.setActiveCell(active));

    expect(press('ArrowRight', { target, currentTarget: root }).preventDefault).not.toHaveBeenCalled();
    expect(result.current.focus.activeCell).toEqual(active);
  });

  it('leaves navigation to an open editor and handles its Tab when a commit callback is supplied', () => {
    const onEditorTab = jest.fn();
    const { result, press } = setup({ isEditing: true, onEditorTab });
    const target = document.createElement('input');
    target.setAttribute('data-ogrid-cell-editor', '');
    onEditorTab.mockImplementation(() => result.current.range.clearRange());
    const selection = { startRow: 1, startCol: 1, endRow: 1, endCol: 2 };
    act(() => {
      result.current.focus.setActiveCell({ row: 1, col: 1 });
      result.current.range.setRange(selection);
    });
    for (const key of ['ArrowLeft', 'Home', 'End', 'PageDown', 'Enter', 'Tab']) {
      expect(press(key).preventDefault).not.toHaveBeenCalled();
    }
    expect(press('ArrowLeft', { target }).preventDefault).not.toHaveBeenCalled();
    expect(onEditorTab).not.toHaveBeenCalled();
    expect(press('Tab', { target }).preventDefault).toHaveBeenCalled();
    expect(onEditorTab).toHaveBeenCalledTimes(1);
    expect(result.current.focus.activeCell).toEqual({ row: 1, col: 2 });
    expect(result.current.range.range).toEqual(selection);
  });

  it('lets Tab leave at the last column (and Shift+Tab at the first) instead of trapping focus', () => {
    const { result } = setup();
    act(() => {
      result.current.focus.setActiveCell({ row: 1, col: 4 });
      result.current.range.startRange(1, 4);
    });
    const tab = { key: 'Tab', preventDefault: jest.fn() };
    act(() => result.current.focus.getKeyDownHandler()(tab));
    expect(tab.preventDefault).not.toHaveBeenCalled();
    expect(result.current.focus.activeCell).toEqual({ row: 1, col: 4 });

    act(() => result.current.focus.setActiveCell({ row: 1, col: 0 }));
    const back = { key: 'Tab', shiftKey: true, preventDefault: jest.fn() };
    act(() => result.current.focus.getKeyDownHandler()(back));
    expect(back.preventDefault).not.toHaveBeenCalled();

    const none = renderHook(() => useGridFocus({ rowCount: 5, colCount: 4 }));
    const first = { key: 'Tab', preventDefault: jest.fn() };
    act(() => none.result.current.getKeyDownHandler()(first));
    expect(first.preventDefault).not.toHaveBeenCalled();
    expect(none.result.current.activeCell).toBeNull();
  });
});

describe('useGridFocus Ctrl+Arrow (data-region jumps)', () => {
  // Column 0 down the rows: X X X . X X   Row 1 across the columns: X . . X X
  const filled: Record<string, boolean> = {
    '0,0': true, '1,0': true, '2,0': true, '4,0': true, '5,0': true,
    '1,3': true, '1,4': true,
  };
  const isCellEmpty = (row: number, col: number) => !filled[`${row},${col}`];

  it('jumps to the grid edges when no isCellEmpty predicate is given', () => {
    const { result, press } = setup();
    act(() => result.current.focus.setActiveCell({ row: 2, col: 2 }));
    press('ArrowDown', { ctrlKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 5, col: 2 });
    press('ArrowRight', { ctrlKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 5, col: 4 });
    press('ArrowUp', { metaKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 0, col: 4 });
    const e = press('ArrowLeft', { metaKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 0, col: 0 });
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('follows the data region down a column like Excel', () => {
    const { result, press } = setup({ isCellEmpty });
    act(() => result.current.focus.setActiveCell({ row: 0, col: 0 }));
    // Filled run: stop at the last filled cell before the gap.
    press('ArrowDown', { ctrlKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 2, col: 0 });
    // Next cell is empty: skip the gap to the next filled cell.
    press('ArrowDown', { ctrlKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 4, col: 0 });
    // Filled to the edge: land on the edge, and stay there.
    press('ArrowDown', { ctrlKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 5, col: 0 });
    press('ArrowDown', { ctrlKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 5, col: 0 });
    // From an empty cell, up: land on the next filled cell.
    act(() => result.current.focus.setActiveCell({ row: 3, col: 0 }));
    press('ArrowUp', { ctrlKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 2, col: 0 });
  });

  it('follows the data region across a row, and jumps to the edge when the rest is empty', () => {
    const { result, press } = setup({ isCellEmpty });
    act(() => result.current.focus.setActiveCell({ row: 1, col: 0 }));
    press('ArrowRight', { ctrlKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 1, col: 3 });
    press('ArrowRight', { ctrlKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 1, col: 4 });
    // Row 0 is empty past column 0: Ctrl+Right goes straight to the last column.
    act(() => result.current.focus.setActiveCell({ row: 0, col: 0 }));
    press('ArrowRight', { ctrlKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 0, col: 4 });
  });

  it('Ctrl+Shift+Arrow extends the range to the jump target, keeping the anchor', () => {
    const { result, press } = setup({ isCellEmpty });
    act(() => result.current.focus.setActiveCell({ row: 0, col: 0 }));
    act(() => result.current.range.startRange(0, 0));
    press('ArrowDown', { ctrlKey: true, shiftKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 0, col: 0 });
    expect(result.current.range.range).toEqual({ startRow: 0, startCol: 0, endRow: 2, endCol: 0 });
    press('ArrowRight', { ctrlKey: true, shiftKey: true });
    expect(result.current.range.range).toEqual({ startRow: 0, startCol: 0, endRow: 2, endCol: 4 });
    // A plain jump starts at the active cell and collapses the range.
    press('ArrowDown', { ctrlKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 2, col: 0 });
    expect(result.current.range.range).toEqual({ startRow: 2, startCol: 0, endRow: 2, endCol: 0 });
  });

  it('focuses (0, 0) when there is no active cell, and clamps a stale cell into the grid', () => {
    const { result, press } = setup({ isCellEmpty });
    press('ArrowDown', { ctrlKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 0, col: 0 });
    // Left over after the row count shrank: Ctrl+Down from past the edge clamps.
    act(() => result.current.focus.setActiveCell({ row: 9, col: 1 }));
    press('ArrowDown', { ctrlKey: true });
    expect(result.current.focus.activeCell).toEqual({ row: 5, col: 1 });
  });

  it('plain arrows from a stale cell land on the edge cell, not one past it', () => {
    const { result, press } = setup({ isCellEmpty });
    act(() => result.current.focus.setActiveCell({ row: 9, col: 7 }));
    press('ArrowUp');
    expect(result.current.focus.activeCell).toEqual({ row: 5, col: 4 });
    act(() => result.current.focus.setActiveCell({ row: 9, col: 7 }));
    press('ArrowLeft');
    expect(result.current.focus.activeCell).toEqual({ row: 5, col: 4 });
    act(() => result.current.focus.setActiveCell({ row: 9, col: 7 }));
    press('ArrowDown');
    expect(result.current.focus.activeCell).toEqual({ row: 5, col: 4 });
  });

  it('ArrowRight / ArrowLeft with Ctrl jump within the row of a stale column', () => {
    const { result, press } = setup({ isCellEmpty });
    act(() => result.current.focus.setActiveCell({ row: 1, col: 9 }));
    press('ArrowLeft', { ctrlKey: true });
    // Clamped to (1,4), filled with a filled neighbor: scan left to (1,3).
    expect(result.current.focus.activeCell).toEqual({ row: 1, col: 3 });
  });
});

