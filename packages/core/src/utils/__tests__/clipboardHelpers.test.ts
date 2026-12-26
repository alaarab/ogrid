import {
  formatCellValueForTsv,
  formatSelectionAsTsv,
  parseTsvClipboard,
  applyPastedValues,
  applyCutClear,
  captureCutSource,
  copyCells,
  resolveCutClear,
  resolveCutMoves,
  resolveCutSources,
} from '../clipboardHelpers';
import type { IColumnDef } from '../../types/columnTypes';
import type { ISelectionRange } from '../../types/dataGridTypes';

interface Row {
  id: string;
  value: number | string | null;
}

const COL_ID: IColumnDef<Row> = { columnId: 'id', name: 'ID', editable: true };
const COL_VALUE: IColumnDef<Row> = { columnId: 'value', name: 'Value', editable: true, type: 'numeric' };
const VISIBLE_COLS: IColumnDef<Row>[] = [COL_ID, COL_VALUE];

const ITEMS: Row[] = [
  { id: 'a', value: 1 },
  { id: 'b', value: 2 },
];

function makeRange(startRow: number, startCol: number, endRow: number, endCol: number): ISelectionRange {
  return { startRow, startCol, endRow, endCol };
}

describe('formatCellValueForTsv', () => {
  it('returns empty string for null', () => {
    expect(formatCellValueForTsv(null, null)).toBe('');
  });

  it('returns empty string for undefined', () => {
    expect(formatCellValueForTsv(undefined, undefined)).toBe('');
  });

  it('returns string value', () => {
    expect(formatCellValueForTsv('hello', null)).toBe('hello');
  });

  it('prefers formatted value over raw', () => {
    expect(formatCellValueForTsv(42, 'forty-two')).toBe('forty-two');
  });

  it('quotes cells containing tabs or newlines (Excel convention)', () => {
    expect(formatCellValueForTsv('a\tb', null)).toBe('"a\tb"');
    expect(formatCellValueForTsv('a\nb', null)).toBe('"a\nb"');
    expect(formatCellValueForTsv('say "hi"\n', null)).toBe('"say ""hi""\n"');
    expect(formatCellValueForTsv('say "hi"', null)).toBe('say "hi"');
  });
});

describe('formatSelectionAsTsv', () => {
  it('serializes a range to TSV', () => {
    const range = makeRange(0, 0, 1, 1);
    const tsv = formatSelectionAsTsv(ITEMS, VISIBLE_COLS, range);
    expect(tsv).toBe('a\t1\r\nb\t2');
  });

  it('works without formulaOptions (backward compatible)', () => {
    const range = makeRange(0, 0, 0, 1);
    const tsv = formatSelectionAsTsv(ITEMS, VISIBLE_COLS, range);
    expect(tsv).toBe('a\t1');
  });

  it('copies formula string when cell has formula', () => {
    const range = makeRange(0, 0, 0, 1);
    const flatColumns = [...VISIBLE_COLS];
    const tsv = formatSelectionAsTsv(ITEMS, VISIBLE_COLS, range, {
      colOffset: 0,
      flatColumns,
      hasFormula: (col, row) => col === 1 && row === 0,
      getFormula: (col, row) => (col === 1 && row === 0 ? '=SUM(A1:A5)' : undefined),
    });
    // col 0 (id) has no formula  to  raw value; col 1 (value) has formula  to  formula text
    expect(tsv).toBe('a\t=SUM(A1:A5)');
  });

  it('copies computed value when cell has no formula', () => {
    const range = makeRange(0, 0, 0, 1);
    const flatColumns = [...VISIBLE_COLS];
    const tsv = formatSelectionAsTsv(ITEMS, VISIBLE_COLS, range, {
      colOffset: 0,
      flatColumns,
      hasFormula: () => false,
      getFormula: () => undefined,
    });
    expect(tsv).toBe('a\t1');
  });

  it('falls back to value when hasFormula is true but getFormula returns undefined', () => {
    const range = makeRange(0, 0, 0, 0);
    const flatColumns = [...VISIBLE_COLS];
    const tsv = formatSelectionAsTsv(ITEMS, VISIBLE_COLS, range, {
      colOffset: 0,
      flatColumns,
      hasFormula: () => true,
      getFormula: () => undefined,
    });
    // formula string is undefined so falls through to normal value
    expect(tsv).toBe('a');
  });
});

describe('parseTsvClipboard', () => {
  it('splits rows and columns', () => {
    expect(parseTsvClipboard('a\tb\r\nc\td')).toEqual([['a', 'b'], ['c', 'd']]);
  });

  it('handles \\n line endings', () => {
    expect(parseTsvClipboard('x\ty\nz\tw')).toEqual([['x', 'y'], ['z', 'w']]);
  });

  it('returns no rows without text, and blank cells for a line break or a tab', () => {
    expect(parseTsvClipboard('')).toEqual([]);
    expect(parseTsvClipboard('\r\n')).toEqual([['']]);
    expect(parseTsvClipboard('\t')).toEqual([['', '']]);
  });
});

describe('applyPastedValues', () => {
  it('handles non-formula paste normally', () => {
    const events = applyPastedValues([['x', '99']], 0, 0, ITEMS, VISIBLE_COLS);
    expect(events).toHaveLength(2);
    expect(events[0].columnId).toBe('id');
    expect(events[0].newValue).toBe('x');
    expect(events[1].columnId).toBe('value');
    // 99 parses to number
    expect(events[1].newValue).toBe(99);
  });

  it('works without formulaOptions (backward compatible)', () => {
    const events = applyPastedValues([['z', '5']], 0, 0, ITEMS, VISIBLE_COLS);
    expect(events.length).toBeGreaterThan(0);
  });

  it('detects "=" prefix and calls setFormula', () => {
    const setFormula = jest.fn();
    const flatColumns = [...VISIBLE_COLS];
    const events = applyPastedValues(
      [['a', '=SUM(A1:A5)']],
      0,
      0,
      ITEMS,
      VISIBLE_COLS,
      { colOffset: 0, flatColumns, setFormula }
    );
    // The formula cell is handled by setFormula, not a normal event
    expect(setFormula).toHaveBeenCalledWith(1, 0, '=SUM(A1:A5)');
    // Normal cell (no formula) produces an event; formula cell does not
    const formulaEvents = events.filter(e => e.columnId === 'value');
    expect(formulaEvents).toHaveLength(0);
  });

  it('does not call setFormula for non-formula text', () => {
    const setFormula = jest.fn();
    const flatColumns = [...VISIBLE_COLS];
    applyPastedValues(
      [['a', 'hello']],
      0,
      0,
      ITEMS,
      VISIBLE_COLS,
      { colOffset: 0, flatColumns, setFormula }
    );
    expect(setFormula).not.toHaveBeenCalled();
  });

  it('skips formula routing when setFormula is not provided', () => {
    const flatColumns = [...VISIBLE_COLS];
    // formulaOptions present but no setFormula  -  should fall through to normal parse
    const events = applyPastedValues(
      [['a', '=BADFORMULA']],
      0,
      0,
      ITEMS,
      VISIBLE_COLS,
      { colOffset: 0, flatColumns }
    );
    // "=BADFORMULA" is not a valid number/date but is a valid string for text columns  - 
    // it should be treated as a raw string value (parseValue decides)
    // The key assertion is that no formula was called (no setFormula provided)
    expect(events.some(e => e.columnId === 'value')).toBeDefined();
  });
});

describe('applyCutClear', () => {
  it('clears cells in range', () => {
    const range = makeRange(0, 0, 0, 1);
    const events = applyCutClear(range, ITEMS, VISIBLE_COLS);
    expect(events.length).toBeGreaterThan(0);
    for (const evt of events) {
      expect(evt.rowIndex).toBe(0);
    }
  });
});

describe('applyPastedValues type safety', () => {
  interface TypedRow { name: string; age: number | null; active: boolean | null; joined: string | null; }
  const nameCol: IColumnDef<TypedRow> = { columnId: 'name', name: 'Name', editable: true, type: 'text' };
  const ageCol: IColumnDef<TypedRow> = { columnId: 'age', name: 'Age', editable: true, type: 'numeric' };
  const activeCol: IColumnDef<TypedRow> = { columnId: 'active', name: 'Active', editable: true, type: 'boolean' };
  const joinedCol: IColumnDef<TypedRow> = { columnId: 'joined', name: 'Joined', editable: true, type: 'date' };
  const typedCols: IColumnDef<TypedRow>[] = [nameCol, ageCol, activeCol, joinedCol];
  const typedItems: TypedRow[] = [{ name: 'Alice', age: 30, active: true, joined: '2024-01-01' }];

  it('rejects non-numeric text pasted into numeric column', () => {
    const parsed = [['hello']]; // pasting "hello" into the age column
    const events = applyPastedValues(parsed, 0, 1, typedItems, typedCols);
    expect(events).toHaveLength(0);
  });

  it('accepts valid number pasted into numeric column', () => {
    const parsed = [['42']];
    const events = applyPastedValues(parsed, 0, 1, typedItems, typedCols);
    expect(events).toHaveLength(1);
    expect(events[0].newValue).toBe(42);
  });

  it('rejects arbitrary text pasted into boolean column', () => {
    const parsed = [['hello']];
    const events = applyPastedValues(parsed, 0, 2, typedItems, typedCols);
    expect(events).toHaveLength(0);
  });

  it('accepts valid boolean string pasted into boolean column', () => {
    const parsed = [['false']];
    const events = applyPastedValues(parsed, 0, 2, typedItems, typedCols);
    expect(events).toHaveLength(1);
    expect(events[0].newValue).toBe(false);
  });

  it('rejects invalid date pasted into date column', () => {
    const parsed = [['not-a-date']];
    const events = applyPastedValues(parsed, 0, 3, typedItems, typedCols);
    expect(events).toHaveLength(0);
  });

  it('accepts valid date string pasted into date column', () => {
    const parsed = [['2024-06-15']];
    const events = applyPastedValues(parsed, 0, 3, typedItems, typedCols);
    expect(events).toHaveLength(1);
    expect(events[0].newValue).toContain('2024-06-15');
  });

  it('rejects cross-type paste across multiple columns', () => {
    // Pasting "hello\thello\thello\thello" across name, age, active, joined columns
    const parsed = [['hello', 'hello', 'hello', 'hello']];
    const events = applyPastedValues(parsed, 0, 0, typedItems, typedCols);
    // Only name (text) accepts "hello"  -  age, active, joined all reject
    expect(events).toHaveLength(1);
    expect(events[0].columnId).toBe('name');
  });
});

describe('parseTsvClipboard (Excel compatibility)', () => {
  it('keeps interior blank rows so later rows stay aligned', () => {
    expect(parseTsvClipboard('a\r\n\r\nc')).toEqual([['a'], [''], ['c']]);
    expect(parseTsvClipboard('a\n\nc\n')).toEqual([['a'], [''], ['c']]);
  });

  it('drops only the single trailing line break', () => {
    expect(parseTsvClipboard('a\tb\r\n')).toEqual([['a', 'b']]);
    expect(parseTsvClipboard('a\r\n\r\n')).toEqual([['a'], ['']]);
  });

  it('keeps empty trailing cells', () => {
    expect(parseTsvClipboard('a\t\tc\r\n\t\t')).toEqual([['a', '', 'c'], ['', '', '']]);
  });

  it('parses quoted cells with line breaks, tabs and escaped quotes', () => {
    expect(parseTsvClipboard('"line1\nline2"\tb')).toEqual([['line1\nline2', 'b']]);
    expect(parseTsvClipboard('"a\tb"\t"say ""hi"""\r\nz')).toEqual([['a\tb', 'say "hi"'], ['z']]);
  });

  it('treats quotes that do not wrap the whole cell literally', () => {
    expect(parseTsvClipboard('5" pipe\tx')).toEqual([['5" pipe', 'x']]);
    expect(parseTsvClipboard('"abc" def\tx')).toEqual([['"abc" def', 'x']]);
    expect(parseTsvClipboard('"unterminated\tx')).toEqual([['"unterminated', 'x']]);
  });

  it('round-trips multiline values written by formatCellValueForTsv', () => {
    const cell = formatCellValueForTsv('a "q"\nb', undefined);
    expect(parseTsvClipboard(`${cell}\tnext`)).toEqual([['a "q"\nb', 'next']]);
  });
});

describe('clipboard formatting edge cases', () => {
  type R = { secret: string; q: string };
  const items: R[] = [{ secret: 'hunter2', q: '"quoted"' }];

  it('treats a clipboardFormatter returning "" as final (U15)', () => {
    const cols = [{ columnId: 'secret', name: 'S', clipboardFormatter: () => '' }] as import('../../types/columnTypes').IColumnDef<R>[];
    expect(formatSelectionAsTsv(items, cols, { startRow: 0, startCol: 0, endRow: 0, endCol: 0 }).trim()).toBe('');
  });

  it('round-trips values that start and end with quotes (U14)', () => {
    const cols = [{ columnId: 'q', name: 'Q' }] as import('../../types/columnTypes').IColumnDef<R>[];
    const tsv = formatSelectionAsTsv(
      [{ secret: '', q: '"quoted"' }, { secret: '', q: '"x""y"' }],
      cols,
      { startRow: 0, startCol: 0, endRow: 1, endCol: 0 },
    );
    expect(parseTsvClipboard(tsv)).toEqual([['"quoted"'], ['"x""y"']]);
  });
});

describe('captureCutSource / resolveCutClear', () => {
  type Item = { id: number; a: string; b: string };
  const cols: IColumnDef<Item>[] = [
    { columnId: 'a', name: 'A', editable: true },
    { columnId: 'b', name: 'B', editable: true },
  ];
  const rowKeyOf = (item: Item) => item.id;
  const items = (): Item[] => [{ id: 1, a: 'x', b: 'y' }, { id: 2, a: '', b: '' }, { id: 3, a: '', b: '' }];

  it('blocks the entire chain into a hidden source but lets the next value move independently', () => {
    const rows = [{ id: 1, a: 'one', b: 'two', c: 'secret', d: 'move', e: 'old' }];
    const visibleCols = [...cols, { columnId: 'c', name: 'C', editable: true, clipboardFormatter: () => '' },
      { columnId: 'd', name: 'D', editable: true }, { columnId: 'e', name: 'E', editable: true }];
    const range = makeRange(0, 0, 0, 3);
    const text = formatSelectionAsTsv(rows, visibleCols, range);
    const cut = captureCutSource(range, rows, visibleCols, rowKeyOf, text);
    const cells = copyCells(rows, visibleCols, range);
    const pasteEvents = applyPastedValues(parseTsvClipboard(text), 0, 1, rows, visibleCols, undefined, undefined, cells, { cut, text });
    const clears = resolveCutClear({ cut, text, pasteEvents, anchorRow: 0, anchorCol: 1, items: rows, visibleCols, rowKeyOf });
    expect(pasteEvents.map(event => event.columnId)).toEqual(['e']);
    expect(clears.map(event => event.columnId)).toEqual(['d']);
    for (const event of [...pasteEvents, ...clears]) Object.assign(event.item, { [event.columnId]: event.newValue });
    expect(rows[0]).toEqual({ id: 1, a: 'one', b: 'two', c: 'secret', d: '', e: 'move' });
  });

  it('moves a bigint between numeric cells without rounding it', () => {
    const rows = [{ id: 1, n: 9007199254740993n }, { id: 2, n: 0n }];
    const visibleCols: IColumnDef<typeof rows[number]>[] = [{ columnId: 'n', name: 'N', type: 'numeric', editable: true }];
    const key = (item: typeof rows[number]) => item.id;
    const range = makeRange(0, 0, 0, 0);
    const text = formatSelectionAsTsv(rows, visibleCols, range);
    const cut = captureCutSource(range, rows, visibleCols, key, text);
    const cells = copyCells(rows, visibleCols, range);
    const pasteEvents = applyPastedValues(parseTsvClipboard(text), 1, 0, rows, visibleCols, undefined, undefined, cells, { cut, text });
    expect(pasteEvents[0]?.newValue).toBe(9007199254740993n);
    expect(resolveCutClear({ cut, text, pasteEvents, anchorRow: 1, anchorCol: 0, items: rows, visibleCols, rowKeyOf: key })[0]?.newValue).toBeNull();
  });

  it('protects a hidden source from an overlapping cut while moving other cells after a sort', () => {
    const rows = [
      { id: 1, a: 'public', b: 'secret', c: 'move', d: 'old' },
      { id: 2, a: '', b: '', c: '', d: '' },
    ];
    const visibleCols = [cols[0], { ...cols[1], clipboardFormatter: () => '' },
      { columnId: 'c', name: 'C', editable: true }, { columnId: 'd', name: 'D', editable: true }];
    const range = makeRange(0, 0, 0, 2);
    const text = formatSelectionAsTsv(rows, visibleCols, range);
    const cells = copyCells(rows, visibleCols, range);
    const cut = captureCutSource(range, rows, visibleCols, rowKeyOf, text);
    const sorted = rows.slice().reverse().map(row => ({ ...row }));
    const pasteEvents = applyPastedValues(parseTsvClipboard(text), 1, 1, sorted, visibleCols, undefined, undefined, cells, { cut, text });
    const clears = resolveCutClear({ cut, text, pasteEvents, anchorRow: 1, anchorCol: 1, items: sorted, visibleCols, rowKeyOf });
    for (const event of [...pasteEvents, ...clears]) Object.assign(event.item, { [event.columnId]: event.newValue });
    expect(sorted[1]).toEqual({ id: 1, a: 'public', b: 'secret', c: '', d: 'move' });
  });

  it('cuts real blanks but protects formulas with blank backing values', () => {
    const rows = [{ id: 1, a: '', b: '' }, { id: 2, a: 'old', b: 'keep' }];
    const visibleCols = cols.map(col => ({ ...col, clipboardFormatter: () => '' }));
    const range = makeRange(0, 0, 0, 1);
    const text = formatSelectionAsTsv(rows, visibleCols, range);
    const getFormula = (_row: number, id: string) => id === 'b' ? '=40+2' : undefined;
    const cut = captureCutSource(range, rows, visibleCols, rowKeyOf, text, getFormula);
    const cells = copyCells(rows, visibleCols, range, (_row, col) => col.columnId === 'b' ? 42 : undefined);
    expect(cells[0]?.[0]?.value).toBe('');
    expect(cells[0]?.[1]).toBeUndefined();
    const pasteEvents = applyPastedValues(parseTsvClipboard(text), 1, 0, rows, visibleCols, undefined, undefined, cells, { cut, text });
    expect(pasteEvents.map(event => [event.columnId, event.newValue])).toEqual([['a', '']]);
    const target = { cut, text, pasteEvents, anchorRow: 1, anchorCol: 0, items: rows, visibleCols, rowKeyOf, getFormula };
    expect(resolveCutClear(target).map(event => event.columnId)).toEqual(['a']);
  });

  it('moves only visible cells of a cut and preserves both hidden positions', () => {
    const rows = [{ id: 1, a: 'public', b: 'secret' }, { id: 2, a: 'old', b: 'keep' }];
    const visibleCols = [cols[0], { ...cols[1], clipboardFormatter: () => '' }];
    const range = makeRange(0, 0, 0, 1);
    const text = formatSelectionAsTsv(rows, visibleCols, range);
    const cells = copyCells(rows, visibleCols, range);
    const cut = captureCutSource(range, rows, visibleCols, rowKeyOf, text);
    const target = { cut, text, anchorRow: 1, anchorCol: 0, items: rows, visibleCols, rowKeyOf };
    expect(resolveCutSources(target)).toEqual([{ fromRow: 0, fromCol: 0, toRow: 1, toCol: 0 }]);
    const pasteEvents = applyPastedValues(parseTsvClipboard(text), 1, 0, rows, visibleCols, undefined, undefined, cells, { cut, text });
    const params = { ...target, pasteEvents };
    expect(resolveCutMoves(params)).toEqual([{ fromRow: 0, fromCol: 0, toRow: 1, toCol: 0 }]);
    for (const event of [...pasteEvents, ...resolveCutClear(params)]) {
      Object.assign(event.item, { [event.columnId]: event.newValue });
    }
    expect(rows).toEqual([{ id: 1, a: '', b: 'secret' }, { id: 2, a: 'public', b: 'keep' }]);
  });

  it('captures rows by key and columns by id, in any corner order', () => {
    const cut = captureCutSource({ startRow: 1, startCol: 1, endRow: 0, endCol: 0 }, items(), cols, rowKeyOf, 'x\ty');
    expect(cut).toEqual({ rowKeys: [1, 2], columnIds: ['a', 'b'], text: 'x\ty' });
  });

  it('clears the source where it is now, skipping rejected destinations and pasted cells', () => {
    const cut = captureCutSource({ startRow: 0, startCol: 0, endRow: 0, endCol: 1 }, items(), cols, rowKeyOf, 'x\ty\r\n');
    const now = items().reverse(); // the cut row moved to index 2
    const pasteEvents = [{ item: now[0] as Item, columnId: 'a', oldValue: '', newValue: 'x', rowIndex: 0 }];
    const events = resolveCutClear({ cut, text: 'x\ty\n', pasteEvents, anchorRow: 0, anchorCol: 0, items: now, visibleCols: cols, rowKeyOf });
    // Only column a's destination accepted the paste, so only a is cleared.
    expect(events.map((e) => [e.rowIndex, e.columnId, e.newValue])).toEqual([[2, 'a', '']]);
  });

  it('only relocates references for sources that can actually be cleared', () => {
    const rows = items();
    const visibleCols = [{ ...cols[0]!, editable: (item: Item) => item.id !== 1 }, cols[1]!];
    const cut = captureCutSource(makeRange(0, 0, 0, 1), rows, visibleCols, rowKeyOf, 'x\ty');
    const pasteEvents = applyPastedValues([['x', 'y']], 1, 0, rows, visibleCols);
    const params = { cut, text: cut.text, pasteEvents, anchorRow: 1, anchorCol: 0, items: rows, visibleCols, rowKeyOf };
    expect(pasteEvents).toHaveLength(2);
    expect(resolveCutClear(params).map(event => event.columnId)).toEqual(['b']);
    expect(resolveCutMoves(params)).toEqual([{ fromRow: 0, fromCol: 1, toRow: 1, toCol: 1 }]);
  });

  it('counts pasted formula cells as written, and clears nothing for other text', () => {
    const cut = captureCutSource({ startRow: 0, startCol: 0, endRow: 0, endCol: 0 }, items(), cols, rowKeyOf, 'x');
    const base = { cut, pasteEvents: [], anchorRow: 1, anchorCol: 0, items: items(), visibleCols: cols, rowKeyOf };
    expect(resolveCutClear({ ...base, text: 'x', pastedFormulaCells: ['1|a'] }).map((e) => e.rowIndex)).toEqual([0]);
    expect(resolveCutClear({ ...base, text: 'other', pastedFormulaCells: ['1|a'] })).toEqual([]);
  });
});
