import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { useClipboard } from '../useClipboard';
import { copyOf } from '../useClipboardMarks';

describe('useClipboard', () => {
  const items = [
    { id: '1', name: 'Alice', score: 10 },
    { id: '2', name: 'Bob', score: 20 },
  ];
  const visibleCols = [
    { columnId: 'name', name: 'Name' },
    { columnId: 'score', name: 'Score' },
  ] as import('../../types').IColumnDef<{ id: string; name: string; score: number }>[];

  let writeTextMock: jest.Mock;
  let readTextMock: jest.Mock;

  beforeEach(() => {
    writeTextMock = jest.fn().mockResolvedValue(undefined);
    readTextMock = jest.fn().mockResolvedValue('');
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextMock, readText: readTextMock },
      writable: true,
      configurable: true,
    });
  });

  it('returns handleCopy, handleCut, handlePaste, cutRange and copyRange', () => {
    const { result } = renderHook(() =>
      useClipboard({
        items,
        visibleCols,
        colOffset: 0,
        selectionRange: null,
        activeCell: null,
        onCellValueChanged: undefined,
      })
    );

    expect(typeof result.current.handleCopy).toBe('function');
    expect(typeof result.current.handleCut).toBe('function');
    expect(typeof result.current.handlePaste).toBe('function');
    expect(result.current.cutRange).toBeNull();
  });

  it.each(['name', 'score'] as const)('a matching copy in another grid cancels the first cut of %s', async columnId => {
    const change = jest.fn();
    const columns: typeof visibleCols = [{ columnId, name: columnId, editable: true,
      ...(columnId === 'score' ? { type: 'numeric' as const, valueFormatter: () => '10' } : {}),
    }];
    const grid = (rows: typeof items) => renderHook((rowIndex: number) => useClipboard({
      items: rows, visibleCols: columns, colOffset: 0, selectionRange: null,
      activeCell: { rowIndex, columnIndex: 0 }, onCellValueChanged: change,
    }), { initialProps: 0 });
    const first = grid(items);
    const other = grid(items.map(row => ({ ...row, score: 10.4 })));
    act(() => first.result.current.handleCut());
    act(() => other.result.current.handleCopy());
    const text = columnId === 'score' ? '10' : 'Alice';
    expect(writeTextMock.mock.calls).toEqual([[text], [text]]);
    first.rerender(1);
    readTextMock.mockResolvedValue(text);
    await act(async () => { await first.result.current.handlePaste(); });
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith(expect.objectContaining({ rowIndex: 1, newValue: columnId === 'score' ? 10.4 : 'Alice' }));
  });

  describe.each(['handlePaste', 'handlePasteValues'] as const)('%s during a clipboard read', method => {
    it.each(['selection', 'range', 'sort', 'page', 'column', 'editable'])('cancels after a change to %s', async kind => {
      let finish!: (text: string) => void;
      readTextMock.mockReturnValue(new Promise<string>(resolve => { finish = resolve; }));
      const change = jest.fn();
      const columns = visibleCols.map(column => ({ ...column, editable: true }));
      const { result, rerender } = renderHook((state: string) => useClipboard({
        items: state === 'sort' ? [...items].reverse() : items, currentPage: state === 'page' ? 2 : 1,
        getRowId: row => row.id, visibleCols: state === 'column' ? [...columns].reverse() : columns,
        colOffset: 0, activeCell: { rowIndex: state === 'selection' ? 1 : 0, columnIndex: 0 },
        selectionRange: state === 'range' ? { startRow: 0, endRow: 1, startCol: 0, endCol: 1 } : null,
        editable: state !== 'editable', onCellValueChanged: change,
      }), { initialProps: '' });
      const paste = result.current[method]();
      rerender(kind);
      await act(async () => { finish('42'); await paste; });
      expect(change).not.toHaveBeenCalled();
    });
  });

  it.each(['rows', 'columns'])('cancels a menu paste after reordering %s beyond its anchor', async kind => {
    let finish!: (text: string) => void;
    readTextMock.mockReturnValue(new Promise<string>(resolve => { finish = resolve; }));
    const change = jest.fn();
    const rows = [...items, { id: '3', name: 'Third', score: 30 }];
    const cols = [...visibleCols, { columnId: 'id', name: 'ID' }].map(col => ({ ...col, editable: true }));
    const { result, rerender } = renderHook((state: string) => useClipboard({
      items: state === 'rows' ? [rows[0]!, rows[2]!, rows[1]!] : rows,
      visibleCols: state === 'columns' ? [cols[0]!, cols[2]!, cols[1]!] : cols,
      getRowId: row => row.id, colOffset: 0, activeCell: { rowIndex: 0, columnIndex: 0 },
      selectionRange: null, onCellValueChanged: change,
    }), { initialProps: '' });
    const pending = result.current.handlePaste();
    rerender(kind);
    await act(async () => { finish('first\t7\nsecond'); await pending; });
    expect(change).not.toHaveBeenCalled();
  });

  it.each(['copy', 'cut'])('forgets a cut when a text input receives a native %s', async type => {
    const change = jest.fn();
    const { result, rerender } = renderHook((rowIndex: number) => useClipboard({
      items, visibleCols: visibleCols.map(col => ({ ...col, editable: true })),
      colOffset: 0, activeCell: { rowIndex, columnIndex: 0 }, selectionRange: null, onCellValueChanged: change,
    }), { initialProps: 0 });
    act(() => result.current.handleCut());
    const input = document.body.appendChild(document.createElement('input'));
    input.value = 'Alice';
    input.dispatchEvent(new Event(type, { bubbles: true }));
    input.remove();
    expect(copyOf('Alice')).toBeNull();
    rerender(1);
    readTextMock.mockResolvedValue('Alice');
    await act(() => result.current.handlePaste());
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith(expect.objectContaining({ rowIndex: 1, newValue: 'Alice' }));
  });

  it('keeps the captured numeric values while a paste waits for more rows', async () => {
    let finish!: () => void;
    const growth = new Promise<void>(resolve => { finish = resolve; });
    const change = jest.fn();
    const grid = (score: number) => renderHook((target: number) => useClipboard({
      items: [...items.map(row => ({ ...row, score })), ...(target === 2 ? [{ ...items[0]!, id: '3' }] : [])],
      getRowId: row => row.id, visibleCols: [{ columnId: 'score', name: 'Score', editable: true, type: 'numeric', valueFormatter: () => '10' }],
      colOffset: 0, activeCell: null, selectionRange: { startRow: target ? 1 : 0, endRow: 1, startCol: 0, endCol: 0 },
      onCellValueChanged: change, onPasteOverflow: () => growth,
    }), { initialProps: 0 });
    const first = grid(10.4), other = grid(10.2);
    act(() => first.result.current.handleCopy());
    first.rerender(1);
    readTextMock.mockResolvedValue('10\n10');
    await act(() => first.result.current.handlePaste());
    expect(change).not.toHaveBeenCalled();
    act(() => other.result.current.handleCopy());
    first.rerender(2);
    await act(async () => { finish(); await growth; });
    expect(change.mock.calls.map(([event]) => event.newValue)).toEqual([10.4, 10.4]);
  });

  it('visits only loaded cells and tiles by absolute offset across a million sparse rows', () => {
    const sparse = new Array<(typeof items)[number]>(1_000_000);
    const loadedRowIndexes = [10, 900000, 999999];
    for (const row of loadedRowIndexes) sparse[row] = items[0]!;
    const change = jest.fn();
    let visits = 0;
    const { result } = renderHook(() => useClipboard({
      items: sparse, loadedRowIndexes, visibleCols: visibleCols.map(column => ({ ...column, editable: true })),
      colOffset: 0, activeCell: null, selectionRange: { startRow: 0, endRow: 999999, startCol: 0, endCol: 1 },
      onCellValueChanged: change, isCoveredCell: () => {
        if (++visits > 6) throw new Error('Visited an unloaded cell');
        return false;
      },
    }));
    act(() => result.current.handlePasteEvent({ clipboardData: { getData: () => 'even\nodd' }, preventDefault: jest.fn() }));
    expect(visits).toBe(6);
    expect(change.mock.calls.map(([event]) => [event.rowIndex, event.columnId, event.newValue])).toEqual([
      [10, 'name', 'even'], [10, 'score', 'even'], [900000, 'name', 'even'], [900000, 'score', 'even'],
      [999999, 'name', 'odd'], [999999, 'score', 'odd'],
    ]);
  });

  it('uses the original formula and stored value at each sparse repeat offset', () => {
    const sparse = new Array<(typeof items)[number]>(1_000_000);
    const loadedRowIndexes = [0, 1, 10, 900000, 999999];
    for (const row of loadedRowIndexes) sparse[row] = items[row % 2]!;
    const change = jest.fn(), setFormula = jest.fn(), copied = jest.fn();
    const columns = visibleCols.map(column => ({ ...column, editable: true }));
    const { result, rerender } = renderHook((copying: boolean) => useClipboard({
      items: sparse, loadedRowIndexes, visibleCols: columns, flatColumns: columns,
      colOffset: 0, activeCell: null, selectionRange: { startRow: copying ? 0 : 10, endRow: copying ? 1 : 999999, startCol: 0, endCol: 1 },
      onCellValueChanged: change, onCellsCopied: copied, formulas: true, setFormula,
      hasFormula: col => col === 0, getFormula: (_, row) => row === 0 ? '=B1' : '=B2*2',
    }), { initialProps: true });
    act(() => result.current.handleCopy());
    rerender(false);
    act(() => result.current.handlePasteEvent({ clipboardData: { getData: () => writeTextMock.mock.calls[0]![0] }, preventDefault: jest.fn() }));
    expect(setFormula.mock.calls.map(call => call.slice(0, 3))).toEqual([[0, 10, '=B11'], [0, 900000, '=B900001'], [0, 999999, '=B1000000*2']]);
    expect(change.mock.calls.map(([event]) => event.newValue)).toEqual([10, 10, 20]);
    expect(copied.mock.calls[0]?.[0]).toContainEqual({ from: { col: 0, row: 0 }, toRow: 900000, toCol: 0 });
  });

  it('leaves a hidden value in place, and no other, when a cut lands on rows that are only partly loaded', () => {
    const row = (name: string) => ({ id: name, name, score: 0 });
    const sparse = new Array<(typeof items)[number]>(1_000);
    const loadedRowIndexes = [0, 1, 2, 10, 12];
    loadedRowIndexes.forEach((index, i) => { sparse[index] = row(['a', 'secret', 'c', 'x', 'z'][i]!); });
    const change = jest.fn();
    const { result, rerender } = renderHook((cutting: boolean) => useClipboard({
      items: sparse, loadedRowIndexes, getRowId: item => item.id, colOffset: 0, activeCell: null, onCellValueChanged: change,
      visibleCols: [{ columnId: 'name', name: 'Name', editable: true, clipboardFormatter: (value: unknown) => value === 'secret' ? '' : String(value) }],
      selectionRange: cutting ? { startRow: 0, endRow: 2, startCol: 0, endCol: 0 } : { startRow: 10, endRow: 10, startCol: 0, endCol: 0 },
    }), { initialProps: true });
    act(() => result.current.handleCut());
    rerender(false);
    act(() => result.current.handlePasteEvent({ clipboardData: { getData: () => writeTextMock.mock.calls[0]![0] }, preventDefault: jest.fn() }));
    expect(change.mock.calls.map(([event]) => [event.rowIndex, event.newValue]).slice(0, 2)).toEqual([[10, 'a'], [12, 'c']]);
    expect(change.mock.calls.every(([event]) => event.oldValue !== 'secret')).toBe(true);
  });

  it('discards a clipboard read across a round trip to another sheet', async () => {
    let finish!: (text: string) => void;
    readTextMock.mockReturnValue(new Promise<string>(resolve => { finish = resolve; }));
    const change = jest.fn();
    const { result, rerender } = renderHook((sheetKey: string) => useClipboard({
      sheetKey, items, visibleCols: [{ columnId: 'name', name: 'Name', editable: true }], colOffset: 0, selectionRange: null,
      activeCell: { rowIndex: 0, columnIndex: 0 }, onCellValueChanged: change,
    }), { initialProps: 'One' });
    const paste = result.current.handlePasteValues();
    rerender('Two');
    rerender('One');
    await act(async () => { finish('old paste'); await paste; });
    expect(change).not.toHaveBeenCalled();
  });

  it('abandons a paste waiting for more rows when switching to a larger sheet', async () => {
    let finish!: () => void;
    const growth = new Promise<void>((resolve) => { finish = resolve; });
    const change = jest.fn();
    const { result, rerender } = renderHook((sheetKey: string) => useClipboard({
      sheetKey, items: sheetKey === 'One' ? items.slice(0, 1) : items,
      visibleCols: [{ columnId: 'name', name: 'Name', editable: true }], colOffset: 0,
      selectionRange: null, activeCell: { rowIndex: 0, columnIndex: 0 },
      onCellValueChanged: change, onPasteOverflow: () => growth,
    }), { initialProps: 'One' });
    readTextMock.mockResolvedValue('p\nq');
    await act(async () => { await result.current.handlePaste(); });
    rerender('Two');
    await act(async () => { finish(); await growth; });
    expect(change).not.toHaveBeenCalled();
  });

  it('remembers a shared owner by token without retaining the engine in the page clipboard', () => {
    const engine = { workbook: {} };
    const { result, rerender } = renderHook(copyOwner => useClipboard({
      items, visibleCols, colOffset: 0, selectionRange: null, activeCell: { rowIndex: 0, columnIndex: 0 },
      onCellValueChanged: undefined, copyOwner,
    }), { initialProps: engine });
    const copyOwner = () => {
      act(() => result.current.handleCopy());
      return copyOf('Alice')?.owner;
    };
    const token = copyOwner();
    expect(token).toBeDefined();
    expect(token).not.toBe(engine);
    expect(copyOwner()).toBe(token);
    rerender({ workbook: {} });
    expect(copyOwner()).not.toBe(token);
  });

  it('handleCopy with no selection and no activeCell does nothing', () => {
    const { result } = renderHook(() =>
      useClipboard({
        items,
        visibleCols,
        colOffset: 0,
        selectionRange: null,
        activeCell: null,
        onCellValueChanged: undefined,
      })
    );

    act(() => {
      result.current.handleCopy();
    });

    expect(writeTextMock).not.toHaveBeenCalled();
  });

  it('copies only loaded rows and keeps their absolute formula coordinates for a windowed selection', () => {
    const sparse = new Array<(typeof items)[number]>(1_000_000);
    sparse[10] = items[0]!;
    sparse[900000] = items[1]!;
    const { result } = renderHook(() => useClipboard({
      items: sparse, loadedRowIndexes: [10, 900000], visibleCols, colOffset: 0,
      selectionRange: { startRow: 0, endRow: 999999, startCol: 0, endCol: 1 }, activeCell: null,
      onCellValueChanged: jest.fn(), formulas: true, flatColumns: visibleCols,
      hasFormula: (col, row) => col === 1 && row === 900000, getFormula: () => '=A900001', getFormulaValue: () => 20,
    }));
    const data: Record<string, string> = {};
    act(() => result.current.handleCutEvent({
      clipboardData: { setData: (format, value) => { data[format] = value; } }, preventDefault: jest.fn(),
    }));
    const tsv = 'Alice\t10\r\nBob\t=A900001';
    expect(data['text/plain'] === tsv).toBe(true);
    expect(data['text/html']?.match(/<tr>/g)).toHaveLength(2);
    expect(copyOf(tsv)?.source?.sheetRows).toEqual([10, 900000]);
    expect(copyOf(tsv)?.cells).toHaveLength(2);
  });

  it('handleCopy with activeCell writes single cell as TSV', () => {
    const { result } = renderHook(() =>
      useClipboard({
        items,
        visibleCols,
        colOffset: 0,
        selectionRange: null,
        activeCell: { rowIndex: 0, columnIndex: 0 },
        onCellValueChanged: undefined,
      })
    );

    act(() => {
      result.current.handleCopy();
    });

    // Single cell (row 0, col 0)  to  only first column value
    expect(writeTextMock).toHaveBeenCalledWith('Alice');
  });

  it('handleCut without onCellValueChanged does not call handleCopy', () => {
    const { result } = renderHook(() =>
      useClipboard({
        items,
        visibleCols,
        colOffset: 0,
        selectionRange: { startRow: 0, startCol: 0, endRow: 0, endCol: 0 },
        activeCell: null,
        onCellValueChanged: undefined,
      })
    );

    act(() => {
      result.current.handleCut();
    });

    expect(writeTextMock).not.toHaveBeenCalled();
    expect(result.current.cutRange).toBeNull();
  });

  it('handleCut with onCellValueChanged sets cutRange and calls handleCopy', () => {
    const onCellValueChanged = jest.fn();
    const { result } = renderHook(() =>
      useClipboard({
        items,
        visibleCols,
        colOffset: 0,
        selectionRange: { startRow: 0, startCol: 0, endRow: 0, endCol: 1 },
        activeCell: null,
        onCellValueChanged,
      })
    );

    act(() => {
      result.current.handleCut();
    });

    expect(writeTextMock).toHaveBeenCalled();
    expect(result.current.cutRange).toEqual({
      startRow: 0,
      startCol: 0,
      endRow: 0,
      endCol: 1,
    });
  });

  it('handlePaste without onCellValueChanged returns early without reading clipboard', async () => {
    readTextMock.mockResolvedValue('X\t99');
    const { result } = renderHook(() =>
      useClipboard({
        items,
        visibleCols,
        colOffset: 0,
        selectionRange: null,
        activeCell: { rowIndex: 0, columnIndex: 0 },
        onCellValueChanged: undefined,
      })
    );

    await act(async () => {
      await result.current.handlePaste();
    });

    expect(readTextMock).not.toHaveBeenCalled();
  });

  it('handlePaste with text and onCellValueChanged fires for each cell', async () => {
    readTextMock.mockResolvedValue('NewName\t42');
    const onCellValueChanged = jest.fn();
    const editableCols = visibleCols.map((c) => ({ ...c, editable: true as const }));
    const { result } = renderHook(() =>
      useClipboard({
        items,
        visibleCols: editableCols,
        colOffset: 0,
        selectionRange: null,
        activeCell: { rowIndex: 0, columnIndex: 0 },
        onCellValueChanged,
      })
    );

    await act(async () => {
      await result.current.handlePaste();
    });

    expect(onCellValueChanged).toHaveBeenCalledTimes(2);
    expect(onCellValueChanged).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        columnId: 'name',
        newValue: 'NewName',
        rowIndex: 0,
      })
    );
    expect(onCellValueChanged).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        columnId: 'score',
        newValue: '42',
        rowIndex: 0,
      })
    );
  });

  describe('handlePasteEvent (native paste event)', () => {
    const editableCols = visibleCols.map((c) => ({ ...c, editable: true as const }));
    const makeEvent = (text: string | null) => ({
      clipboardData: text == null ? null : { getData: jest.fn((format: string) => (format === 'text/plain' ? text : '')) },
      preventDefault: jest.fn(),
    });

    it('pastes the event text at the active cell, prevents default and never reads navigator.clipboard', () => {
      readTextMock.mockResolvedValue('FromReadText');
      const onCellValueChanged = jest.fn();
      const { result } = renderHook(() =>
        useClipboard({ items, visibleCols: editableCols, colOffset: 0, selectionRange: null, activeCell: { rowIndex: 1, columnIndex: 0 }, onCellValueChanged })
      );
      const event = makeEvent('NewName\t42');
      act(() => { result.current.handlePasteEvent(event); });

      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(readTextMock).not.toHaveBeenCalled();
      expect(onCellValueChanged).toHaveBeenCalledTimes(2);
      expect(onCellValueChanged).toHaveBeenNthCalledWith(1, expect.objectContaining({ rowIndex: 1, columnId: 'name', newValue: 'NewName' }));
      expect(onCellValueChanged).toHaveBeenNthCalledWith(2, expect.objectContaining({ rowIndex: 1, columnId: 'score', newValue: '42' }));
    });

    it('rejects an image-only clipboard without pasting or completing a pending cut', () => {
      const onCellValueChanged = jest.fn();
      const { result, rerender } = renderHook((rowIndex: number) =>
        useClipboard({ items, visibleCols: editableCols, colOffset: 0, selectionRange: null,
          activeCell: { rowIndex, columnIndex: 0 }, onCellValueChanged }), { initialProps: 0 });
      act(() => result.current.handleCut());
      rerender(1);
      act(() => result.current.handlePasteEvent({
        clipboardData: { types: ['image/png'], getData: () => '' }, preventDefault: jest.fn(),
      }));
      expect(onCellValueChanged).not.toHaveBeenCalled();
      expect(result.current.cutRange).toBeNull();
    });

    it('falls back to the in-page copy when the event carries no text (plain http)', () => {
      const onCellValueChanged = jest.fn();
      const { result, rerender } = renderHook(
        ({ activeCell }: { activeCell: { rowIndex: number; columnIndex: number } }) =>
          useClipboard({ items, visibleCols: editableCols, colOffset: 0, selectionRange: null, activeCell, onCellValueChanged }),
        { initialProps: { activeCell: { rowIndex: 0, columnIndex: 0 } } }
      );
      act(() => { result.current.handleCopy(); }); // single active cell: 'Alice'
      rerender({ activeCell: { rowIndex: 1, columnIndex: 0 } });
      const event = makeEvent('');
      act(() => { result.current.handlePasteEvent(event); });

      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(onCellValueChanged).toHaveBeenCalledTimes(1);
      expect(onCellValueChanged).toHaveBeenCalledWith(expect.objectContaining({ rowIndex: 1, columnId: 'name', newValue: 'Alice' }));
    });

    it('does nothing (and leaves the default) when the grid is read-only or has no change handler', () => {
      const onCellValueChanged = jest.fn();
      const { result: readOnly } = renderHook(() =>
        useClipboard({ items, visibleCols: editableCols, colOffset: 0, selectionRange: null, activeCell: { rowIndex: 0, columnIndex: 0 }, editable: false, onCellValueChanged })
      );
      const { result: noHandler } = renderHook(() =>
        useClipboard({ items, visibleCols: editableCols, colOffset: 0, selectionRange: null, activeCell: { rowIndex: 0, columnIndex: 0 }, onCellValueChanged: undefined })
      );
      const e1 = makeEvent('X');
      const e2 = makeEvent('X');
      act(() => { readOnly.current.handlePasteEvent(e1); });
      act(() => { noHandler.current.handlePasteEvent(e2); });
      expect(e1.preventDefault).not.toHaveBeenCalled();
      expect(e2.preventDefault).not.toHaveBeenCalled();
      expect(onCellValueChanged).not.toHaveBeenCalled();
    });

    it('clears a pending cut when the event text is what the cut copied', () => {
      const onCellValueChanged = jest.fn();
      const { result, rerender } = renderHook(
        ({ activeCell }: { activeCell: { rowIndex: number; columnIndex: number } }) =>
          useClipboard({ items, visibleCols: editableCols, colOffset: 0, selectionRange: null, activeCell, onCellValueChanged }),
        { initialProps: { activeCell: { rowIndex: 0, columnIndex: 0 } } }
      );
      act(() => { result.current.handleCut(); });
      expect(result.current.cutRange).not.toBeNull();
      rerender({ activeCell: { rowIndex: 1, columnIndex: 0 } });
      // The event carries the cut cell's own text ('Alice'), so the source is cleared.
      act(() => { result.current.handlePasteEvent(makeEvent('Alice')); });

      const changes = onCellValueChanged.mock.calls.map((c) => ({ rowIndex: c[0].rowIndex, columnId: c[0].columnId, newValue: c[0].newValue }));
      expect(changes).toEqual([
        { rowIndex: 1, columnId: 'name', newValue: 'Alice' },
        { rowIndex: 0, columnId: 'name', newValue: '' },
      ]);
      expect(result.current.cutRange).toBeNull();
    });
  });

  describe('handleCopyEvent / handleCutEvent (native copy and cut events)', () => {
    const editableCols = visibleCols.map((c) => ({ ...c, editable: true as const }));
    const makeEvent = (withData = true) => ({
      clipboardData: withData ? { setData: jest.fn() } : null,
      preventDefault: jest.fn(),
    });
    const range = { startRow: 0, startCol: 0, endRow: 1, endCol: 1 };

    it('copy puts the TSV on clipboardData, prevents default, marks the copy range and never calls writeText', () => {
      const { result } = renderHook(() =>
        useClipboard({ items, visibleCols, colOffset: 0, selectionRange: range, activeCell: null, onCellValueChanged: undefined })
      );
      const event = makeEvent();
      act(() => { result.current.handleCopyEvent(event); });

      expect(event.clipboardData?.setData).toHaveBeenCalledTimes(2);
      expect(event.clipboardData?.setData).toHaveBeenCalledWith('text/plain', 'Alice\t10\r\nBob\t20');
      expect(event.clipboardData?.setData).toHaveBeenCalledWith(
        'text/html',
        '<table><tbody><tr><td>Alice</td><td>10</td></tr><tr><td>Bob</td><td>20</td></tr></tbody></table>'
      );
      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(writeTextMock).not.toHaveBeenCalled();
      expect(result.current.copyRange).toEqual(range);
      expect(result.current.cutRange).toBeNull();
    });

    it('does nothing (and leaves the default) with no selection or active cell', () => {
      const { result } = renderHook(() =>
        useClipboard({ items, visibleCols, colOffset: 0, selectionRange: null, activeCell: null, onCellValueChanged: undefined })
      );
      const event = makeEvent();
      act(() => { result.current.handleCopyEvent(event); });
      expect(event.clipboardData?.setData).not.toHaveBeenCalled();
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(result.current.copyRange).toBeNull();
    });

    it('falls back to writeText when the event has no clipboardData', () => {
      const { result } = renderHook(() =>
        useClipboard({ items, visibleCols, colOffset: 0, selectionRange: null, activeCell: { rowIndex: 0, columnIndex: 0 }, onCellValueChanged: undefined })
      );
      const event = makeEvent(false);
      act(() => { result.current.handleCopyEvent(event); });
      expect(writeTextMock).toHaveBeenCalledWith('Alice');
      expect(event.preventDefault).not.toHaveBeenCalled();
    });

    it('a copy event fills the in-page clipboard used when a later paste event carries no text (plain http)', () => {
      const onCellValueChanged = jest.fn();
      const { result, rerender } = renderHook(
        ({ activeCell }: { activeCell: { rowIndex: number; columnIndex: number } }) =>
          useClipboard({ items, visibleCols: editableCols, colOffset: 0, selectionRange: null, activeCell, onCellValueChanged }),
        { initialProps: { activeCell: { rowIndex: 0, columnIndex: 1 } } }
      );
      act(() => { result.current.handleCopyEvent(makeEvent()); });
      rerender({ activeCell: { rowIndex: 1, columnIndex: 1 } });
      act(() => { result.current.handlePasteEvent({ clipboardData: { getData: () => '' }, preventDefault: jest.fn() }); });
      expect(onCellValueChanged).toHaveBeenCalledTimes(1);
      // The number that the cell holds, not its text.
      expect(onCellValueChanged).toHaveBeenCalledWith(expect.objectContaining({ rowIndex: 1, columnId: 'score', newValue: 10 }));
    });

    it('cut marks the cut range; the following paste event moves the values and clears the source', () => {
      const onCellValueChanged = jest.fn();
      const { result, rerender } = renderHook(
        ({ activeCell }: { activeCell: { rowIndex: number; columnIndex: number } }) =>
          useClipboard({ items, visibleCols: editableCols, colOffset: 0, selectionRange: null, activeCell, onCellValueChanged }),
        { initialProps: { activeCell: { rowIndex: 0, columnIndex: 0 } } }
      );
      const cut = makeEvent();
      act(() => { result.current.handleCutEvent(cut); });
      expect(cut.clipboardData?.setData).toHaveBeenCalledWith('text/plain', 'Alice');
      expect(cut.preventDefault).toHaveBeenCalledTimes(1);
      expect(result.current.cutRange).toEqual({ startRow: 0, startCol: 0, endRow: 0, endCol: 0 });
      expect(result.current.copyRange).toBeNull();
      expect(onCellValueChanged).not.toHaveBeenCalled();

      rerender({ activeCell: { rowIndex: 1, columnIndex: 0 } });
      act(() => { result.current.handlePasteEvent({ clipboardData: { getData: () => 'Alice' }, preventDefault: jest.fn() }); });
      const changes = onCellValueChanged.mock.calls.map((c) => ({ rowIndex: c[0].rowIndex, columnId: c[0].columnId, newValue: c[0].newValue }));
      expect(changes).toEqual([
        { rowIndex: 1, columnId: 'name', newValue: 'Alice' },
        { rowIndex: 0, columnId: 'name', newValue: '' },
      ]);
      expect(result.current.cutRange).toBeNull();
    });

    it('cut does nothing (and leaves the default) when the grid is read-only', () => {
      const { result } = renderHook(() =>
        useClipboard({ items, visibleCols: editableCols, colOffset: 0, selectionRange: null, activeCell: { rowIndex: 0, columnIndex: 0 }, editable: false, onCellValueChanged: jest.fn() })
      );
      const event = makeEvent();
      act(() => { result.current.handleCutEvent(event); });
      expect(event.clipboardData?.setData).not.toHaveBeenCalled();
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(result.current.cutRange).toBeNull();
    });
  });

  describe('paste validation (valueParser)', () => {
    type Item = { id: string; name: string; score: number; status: string };
    const editableItems: Item[] = [
      { id: '1', name: 'Alice', score: 10, status: 'Active' },
      { id: '2', name: 'Bob', score: 20, status: 'Closed' },
    ];

    it('skips cells when valueParser returns undefined (rejects)', async () => {
      readTextMock.mockResolvedValue('Alice\tnotanumber');
      const onCellValueChanged = jest.fn();
      const cols = [
        { columnId: 'name', name: 'Name', editable: true },
        {
          columnId: 'score',
          name: 'Score',
          editable: true,
          valueParser: ({ newValue }: { newValue: unknown }) => {
            const n = Number(newValue);
            return Number.isNaN(n) ? undefined : n;
          },
        },
      ] as import('../../types').IColumnDef<Item>[];

      const { result } = renderHook(() =>
        useClipboard({
          items: editableItems,
          visibleCols: cols,
          colOffset: 0,
          selectionRange: null,
          activeCell: { rowIndex: 0, columnIndex: 0 },
          onCellValueChanged,
        })
      );

      await act(async () => {
        await result.current.handlePaste();
      });

      // name column passes through (no parser); score rejects 'notanumber'
      expect(onCellValueChanged).toHaveBeenCalledTimes(1);
      expect(onCellValueChanged).toHaveBeenCalledWith(
        expect.objectContaining({ columnId: 'name', newValue: 'Alice' })
      );
    });

    it('uses parsed value from valueParser', async () => {
      readTextMock.mockResolvedValue('42');
      const onCellValueChanged = jest.fn();
      const cols = [
        {
          columnId: 'score',
          name: 'Score',
          editable: true,
          valueParser: ({ newValue }: { newValue: unknown }) => Number(newValue),
        },
      ] as import('../../types').IColumnDef<Item>[];

      const { result } = renderHook(() =>
        useClipboard({
          items: editableItems,
          visibleCols: cols,
          colOffset: 0,
          selectionRange: null,
          activeCell: { rowIndex: 0, columnIndex: 0 },
          onCellValueChanged,
        })
      );

      await act(async () => {
        await result.current.handlePaste();
      });

      expect(onCellValueChanged).toHaveBeenCalledTimes(1);
      expect(onCellValueChanged).toHaveBeenCalledWith(
        expect.objectContaining({ columnId: 'score', newValue: 42 })
      );
    });

    it('auto-validates select columns and rejects invalid options', async () => {
      readTextMock.mockResolvedValue('InvalidStatus');
      const onCellValueChanged = jest.fn();
      const cols = [
        {
          columnId: 'status',
          name: 'Status',
          editable: true,
          cellEditor: 'select' as const,
          cellEditorParams: { values: ['Active', 'Closed'] },
        },
      ] as import('../../types').IColumnDef<Item>[];

      const { result } = renderHook(() =>
        useClipboard({
          items: editableItems,
          visibleCols: cols,
          colOffset: 0,
          selectionRange: null,
          activeCell: { rowIndex: 0, columnIndex: 0 },
          onCellValueChanged,
        })
      );

      await act(async () => {
        await result.current.handlePaste();
      });

      expect(onCellValueChanged).not.toHaveBeenCalled();
    });

    it('auto-validates select columns with case-insensitive match', async () => {
      readTextMock.mockResolvedValue('active');
      const onCellValueChanged = jest.fn();
      const cols = [
        {
          columnId: 'status',
          name: 'Status',
          editable: true,
          cellEditor: 'select' as const,
          cellEditorParams: { values: ['Active', 'Closed'] },
        },
      ] as import('../../types').IColumnDef<Item>[];

      const { result } = renderHook(() =>
        useClipboard({
          items: editableItems,
          visibleCols: cols,
          colOffset: 0,
          selectionRange: null,
          activeCell: { rowIndex: 0, columnIndex: 0 },
          onCellValueChanged,
        })
      );

      await act(async () => {
        await result.current.handlePaste();
      });

      expect(onCellValueChanged).toHaveBeenCalledTimes(1);
      expect(onCellValueChanged).toHaveBeenCalledWith(
        expect.objectContaining({ columnId: 'status', newValue: 'Active' })
      );
    });
  });

  it('cut then paste onto an overlapping range keeps the pasted values', async () => {
    const rows = [{ id: '1', name: 'a', score: 1 }, { id: '2', name: 'b', score: 2 }, { id: '3', name: 'c', score: 3 }, { id: '4', name: 'd', score: 4 }];
    const cols = [{ columnId: 'name', name: 'Name', editable: true }] as import('../../types').IColumnDef<typeof rows[number]>[];
    const events: { rowIndex: number; newValue: unknown }[] = [];
    let selection = { startRow: 0, startCol: 0, endRow: 2, endCol: 0 };
    const { result, rerender } = renderHook(() =>
      useClipboard({
        items: rows,
        visibleCols: cols,
        colOffset: 0,
        selectionRange: selection,
        activeCell: null,
        editable: true,
        onCellValueChanged: (e) => { events.push({ rowIndex: e.rowIndex, newValue: e.newValue }); },
      })
    );
    act(() => { result.current.handleCut(); });
    readTextMock.mockResolvedValue('a\r\nb\r\nc\r\n');
    selection = { startRow: 1, startCol: 0, endRow: 1, endCol: 0 };
    rerender();
    await act(async () => { await result.current.handlePaste(); });
    // Paste writes rows 1-3; the cut clears only row 0 (rows 1-2 were pasted over).
    const last = new Map(events.map((e) => [e.rowIndex, e.newValue]));
    expect(last.get(0)).toBe('');
    expect(last.get(1)).toBe('a');
    expect(last.get(2)).toBe('b');
    expect(last.get(3)).toBe('c');
  });

  it('pastes at the top-left of a selection made upward (a single value fills it)', async () => {
    const events: { rowIndex: number }[] = [];
    const { result } = renderHook(() =>
      useClipboard({
        items,
        visibleCols: [{ columnId: 'name', name: 'Name', editable: true }] as typeof visibleCols,
        colOffset: 0,
        selectionRange: { startRow: 1, startCol: 0, endRow: 0, endCol: 0 },
        activeCell: null,
        editable: true,
        onCellValueChanged: (e) => { events.push({ rowIndex: e.rowIndex }); },
      })
    );
    readTextMock.mockResolvedValue('x');
    await act(async () => { await result.current.handlePaste(); });
    expect(events.map((e) => e.rowIndex)).toEqual([0, 1]);
  });

  it('copy does not throw when navigator.clipboard is unavailable (non-secure context)', () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, writable: true, configurable: true });
    const { result } = renderHook(() =>
      useClipboard({
        items,
        visibleCols,
        colOffset: 0,
        selectionRange: null,
        activeCell: { rowIndex: 0, columnIndex: 0 },
        onCellValueChanged: undefined,
      })
    );
    expect(() => act(() => { result.current.handleCopy(); })).not.toThrow();
  });

  describe('cut/paste identity and clipboard source (S02, S03, S04, S06)', () => {
    type Row = { id: string; name: string };
    const mkRows = (): Row[] => [
      { id: '1', name: 'a' },
      { id: '2', name: 'b' },
      { id: '3', name: 'c' },
    ];
    const cols = [{ columnId: 'name', name: 'Name', editable: true }] as import('../../types').IColumnDef<Row>[];

    function setup(initialRows: Row[], onClipboardError?: (error: unknown) => void) {
      const events: { rowIndex: number; newValue: unknown; item: Row }[] = [];
      const state = { rows: initialRows, selection: { startRow: 0, startCol: 0, endRow: 0, endCol: 0 } };
      const hook = renderHook(() =>
        useClipboard<Row>({
          items: state.rows,
          visibleCols: cols,
          colOffset: 0,
          selectionRange: state.selection,
          activeCell: null,
          editable: true,
          getRowId: (r) => r.id,
          onClipboardError,
          onCellValueChanged: (e) => { events.push({ rowIndex: e.rowIndex, newValue: e.newValue, item: e.item }); },
        }),
      );
      return { events, state, ...hook };
    }

    it('copies the original value without clearing a newer value under the same id', async () => {
      const { events, state, result, rerender } = setup(mkRows());
      act(() => { result.current.handleCut(); });
      readTextMock.mockResolvedValue('a');
      state.rows = [{ id: '1', name: 'new' }, ...state.rows.slice(1)];
      state.selection = { startRow: 1, startCol: 0, endRow: 1, endCol: 0 };
      rerender();
      await act(async () => { await result.current.handlePaste(); });
      expect(events.map(e => [e.item.id, e.newValue])).toEqual([['2', 'a']]);
    });

    it('clears the cut row by id after the rows are re-sorted before paste (S03)', async () => {
      const { events, state, result, rerender } = setup(mkRows());
      act(() => { result.current.handleCut(); }); // cuts row id 1 at index 0
      const text = writeTextMock.mock.calls[0]![0] as string;
      readTextMock.mockResolvedValue(text);
      const [r1, r2, r3] = state.rows as [Row, Row, Row];
      state.rows = [r3, r2, r1]; // sort/page change: id 1 now at index 2
      state.selection = { startRow: 1, startCol: 0, endRow: 1, endCol: 0 };
      rerender();
      await act(async () => { await result.current.handlePaste(); });
      const cleared = events.filter((e) => e.newValue === '');
      expect(cleared).toHaveLength(1);
      expect(cleared[0]!.item.id).toBe('1');
      expect(cleared[0]!.rowIndex).toBe(2);
    });

    it('a later copy cancels the pending cut (S02)', async () => {
      const { events, state, result, rerender } = setup(mkRows());
      act(() => { result.current.handleCut(); });
      expect(result.current.cutRange).not.toBeNull();
      state.selection = { startRow: 2, startCol: 0, endRow: 2, endCol: 0 };
      rerender();
      act(() => { result.current.handleCopy(); });
      expect(result.current.cutRange).toBeNull();
      readTextMock.mockResolvedValue('c');
      state.selection = { startRow: 1, startCol: 0, endRow: 1, endCol: 0 };
      rerender();
      await act(async () => { await result.current.handlePaste(); });
      expect(events.some((e) => e.newValue === '' && e.rowIndex === 0)).toBe(false);
    });

    it('does not clear the cut cells when the pasted text came from elsewhere (S02)', async () => {
      const { events, state, result, rerender } = setup(mkRows());
      act(() => { result.current.handleCut(); });
      readTextMock.mockResolvedValue('copied in another app');
      state.selection = { startRow: 1, startCol: 0, endRow: 1, endCol: 0 };
      rerender();
      await act(async () => { await result.current.handlePaste(); });
      expect(events.map((e) => e.newValue)).toEqual(['copied in another app']);
      expect(result.current.cutRange).toBeNull();
    });

    it('clears only transferred rows when clipboard line endings change and the paste clips at the grid edge (S02)', async () => {
      const { events, state, result, rerender } = setup(mkRows());
      state.selection = { startRow: 0, startCol: 0, endRow: 1, endCol: 0 };
      rerender();
      act(() => { result.current.handleCut(); });
      const text = writeTextMock.mock.calls[0]![0] as string;
      expect(text).toBe('a\r\nb');
      readTextMock.mockResolvedValue('a\nb\n'); // line endings rewritten by the OS clipboard
      state.selection = { startRow: 2, startCol: 0, endRow: 2, endCol: 0 };
      rerender();
      await act(async () => { await result.current.handlePaste(); });
      expect(events.filter((e) => e.newValue === '').map((e) => e.item.id)).toEqual(['1']);
    });

    it('does not paste the stale internal copy when the clipboard read is rejected (S06)', async () => {
      const onClipboardError = jest.fn();
      const { events, state, result, rerender } = setup(mkRows(), onClipboardError);
      act(() => { result.current.handleCopy(); }); // internal clipboard = 'a'
      readTextMock.mockRejectedValue(new Error('NotAllowedError'));
      state.selection = { startRow: 1, startCol: 0, endRow: 1, endCol: 0 };
      rerender();
      await act(async () => { await result.current.handlePaste(); });
      expect(events).toHaveLength(0);
      expect(onClipboardError).toHaveBeenCalledTimes(1);
    });

    it('pastes under React.StrictMode (S04)', async () => {
      const events: unknown[] = [];
      const rows = mkRows();
      readTextMock.mockResolvedValue('zzz');
      const { result } = renderHook(
        () =>
          useClipboard<Row>({
            items: rows,
            visibleCols: cols,
            colOffset: 0,
            selectionRange: null,
            activeCell: { rowIndex: 0, columnIndex: 0 },
            editable: true,
            onCellValueChanged: (e) => { events.push(e); },
          }),
        { wrapper: React.StrictMode },
      );
      await act(async () => { await result.current.handlePaste(); });
      expect(events).toHaveLength(1);
    });
  });

  describe('cut and paste of formula cells (S02/S03 + K07)', () => {
    type Row = { id: string; name: string };
    const cols = [{ columnId: 'name', name: 'Name', editable: true }] as import('../../types').IColumnDef<Row>[];

    function setup(visibleCols = cols) {
      const formulas = new Map<string, string>([['0,0', '=B1']]);
      const events: { rowIndex: number; newValue: unknown }[] = [];
      const state = { selection: { startRow: 0, startCol: 0, endRow: 0, endCol: 0 } };
      const hook = renderHook(() =>
        useClipboard<Row>({
          items: [{ id: '1', name: '' }, { id: '2', name: '' }],
          visibleCols,
          colOffset: 0,
          selectionRange: state.selection,
          activeCell: null,
          editable: true,
          getRowId: (r) => r.id,
          onCellValueChanged: (e) => { events.push({ rowIndex: e.rowIndex, newValue: e.newValue }); },
          formulas: true,
          flatColumns: cols,
          getFormula: (col, row) => formulas.get(`${col},${row}`),
          hasFormula: (col, row) => formulas.has(`${col},${row}`),
          setFormula: (col, row, formula) => {
            if (formula) formulas.set(`${col},${row}`, formula);
            else formulas.delete(`${col},${row}`);
          },
        }),
      );
      return { formulas, events, state, ...hook };
    }

    it('pasting a cut formula back onto its own cell keeps it (no cut-clear over the pasted formula)', async () => {
      const { formulas, events, result } = setup();
      act(() => { result.current.handleCut(); });
      const text = writeTextMock.mock.calls[0]![0] as string;
      expect(text).toBe('=B1');
      readTextMock.mockResolvedValue(text);
      await act(async () => { await result.current.handlePaste(); });
      expect(formulas.get('0,0')).toBe('=B1');
      expect(events.filter((e) => e.rowIndex === 0)).toEqual([]);
    });

    it('keeps a replacement formula even when the underlying row value is unchanged', async () => {
      const { formulas, events, state, result, rerender } = setup();
      act(() => { result.current.handleCut(); });
      readTextMock.mockResolvedValue('=B1');
      formulas.set('0,0', '=C1');
      state.selection = { startRow: 1, startCol: 0, endRow: 1, endCol: 0 };
      rerender();
      await act(async () => { await result.current.handlePaste(); });
      expect(formulas.get('0,0')).toBe('=C1');
      expect(formulas.get('0,1')).toBe('=B2');
      expect(events).toEqual([]);
    });

    it('preserves a cut formula when the destination is read-only', async () => {
      const restricted = [{ ...cols[0]!, editable: (item: Row) => item.id === '1' }];
      const { formulas, events, state, result, rerender } = setup(restricted);
      act(() => { result.current.handleCut(); });
      readTextMock.mockResolvedValue(writeTextMock.mock.calls[0]![0] as string);
      state.selection = { startRow: 1, startCol: 0, endRow: 1, endCol: 0 };
      rerender();
      await act(async () => { await result.current.handlePaste(); });
      expect(formulas.get('0,0')).toBe('=B1');
      expect(formulas.has('0,1')).toBe(false);
      expect(events).toEqual([]);
    });

    it('pasting a cut formula elsewhere clears the cut source', async () => {
      const { formulas, events, state, result, rerender } = setup();
      act(() => { result.current.handleCut(); });
      readTextMock.mockResolvedValue(writeTextMock.mock.calls[0]![0] as string);
      state.selection = { startRow: 1, startCol: 0, endRow: 1, endCol: 0 };
      rerender();
      await act(async () => { await result.current.handlePaste(); });
      expect(formulas.has('0,1')).toBe(true);
      expect(events.filter((e) => e.rowIndex === 0)).toEqual([{ rowIndex: 0, newValue: '' }]);
    });
  });
});
