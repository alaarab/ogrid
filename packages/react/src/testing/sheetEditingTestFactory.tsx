/**
 * Shared tests of editing in a workbook-like grid: stored values and formulas
 * through copy, cut and move, history and marks per sheet, and a selection,
 * editor and row order that stay right while the data changes around them.
 * Each UI package calls createSheetEditingTests(OGrid).
 */
import * as React from 'react';
import { render, fireEvent, waitFor, act, screen } from '@testing-library/react';
import { FormulaEngine } from '@alaarab/ogrid-core/formula';
import type { ICellEditorProps, ICellSelection, ICellsCopiedEvent, ICellsMovedEvent, IPasteOverflowEvent, ICellValueChangedEvent, IColumnDef, IOGridApi, IOGridProps, IRowsChangeEvent } from '../types';

interface Row {
  id: string;
  a?: unknown;
  b?: unknown;
  c?: unknown;
}

// A = a, B = b, C = c. The grid sorts by A unless a test sets defaultSortBy.
const columns: IColumnDef<Row>[] = (['a', 'b', 'c'] as const).map((key) => ({
  columnId: key, name: key.toUpperCase(), editable: true, sortable: true, cellEditor: 'text' as const,
}));
const sheetOne: Row[] = [
  { id: 'r1', a: 5, b: 'x' },
  { id: 'r2', a: 7, b: 'y' },
  { id: 'r3', a: 9, b: 'z' },
];
const sheetTwo: Row[] = [
  { id: 'r1', a: 100, b: 'p' },
  { id: 'r2', a: 200, b: 'q' },
];

type Overrides = Partial<IOGridProps<Row>>;
type OGridComponent = React.ForwardRefExoticComponent<IOGridProps<Row> & React.RefAttributes<IOGridApi<Row>>>;

export function createSheetEditingTests(OGrid: OGridComponent): void {
  interface Host {
    api: () => IOGridApi<Row>;
    rows: (sheet?: string) => Row[];
    setRows: (rows: Row[]) => void;
    open: (sheet: string) => void;
    changes: ICellValueChangedEvent<Row>[];
  }

  function renderBook(overrides: Overrides = {}, first: Row[] = sheetOne) {
    const ref = React.createRef<IOGridApi<Row>>();
    const changes: ICellValueChangedEvent<Row>[] = [];
    let current: Record<string, Row[]> = {};
    let setCurrent: (update: (all: Record<string, Row[]>) => Record<string, Row[]>) => void = () => {};
    let setActive: (sheet: string) => void = () => {};
    let active = 'one';

    function Book(props: Overrides): React.ReactElement {
      const [sheets, setSheets] = React.useState<Record<string, Row[]>>({ one: first, two: sheetTwo });
      const [sheet, setSheet] = React.useState('one');
      current = sheets;
      setCurrent = setSheets;
      setActive = setSheet;
      active = sheet;
      const all = {
        columns,
        data: sheets[sheet],
        getRowId: (r: Row) => r.id,
        editable: true,
        defaultPageSize: 20,
        sheetDefs: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }],
        activeSheet: sheet,
        onSheetChange: setSheet,
        onCellValueChanged: (e: ICellValueChangedEvent<Row>) => {
          changes.push(e);
          setSheets((s) => ({ ...s, [sheet]: (s[sheet] ?? []).map((r) => (r.id === e.item.id ? { ...r, [e.columnId]: e.newValue } : r)) }));
        },
        onRowsChange: (e: IRowsChangeEvent<Row>) => setSheets((s) => ({ ...s, [sheet]: e.data })),
        ...props,
      } as IOGridProps<Row>;
      return <OGrid {...all} ref={ref} />;
    }

    const utils = render(<Book {...overrides} />);
    const host: Host = {
      api: () => {
        if (!ref.current) throw new Error('grid api not ready');
        return ref.current;
      },
      rows: (sheet = active) => current[sheet] ?? [],
      setRows: (rows) => act(() => setCurrent((s) => ({ ...s, [active]: rows }))),
      open: (sheet) => act(() => setActive(sheet)),
      changes,
    };
    return { ...utils, host, update: (next: Overrides) => utils.rerender(<Book {...next} />) };
  }

  const region = (container: HTMLElement) => container.querySelector('[role="region"]') as HTMLElement;
  function cellAt(container: HTMLElement, rowId: string, columnId: string): HTMLElement {
    const el = container.querySelector<HTMLElement>(`tbody tr[data-row-id="${rowId}"] td[data-column-id="${columnId}"] [data-row-index]`);
    if (!el) throw new Error(`no cell ${rowId}/${columnId}`);
    return el;
  }
  const text = (container: HTMLElement, rowId: string, columnId: string) => cellAt(container, rowId, columnId).textContent;
  const shownRows = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('tbody tr[data-row-id]')).map((r) => r.getAttribute('data-row-id'));
  function select(container: HTMLElement, from: [string, string], to?: [string, string]) {
    fireEvent.pointerDown(cellAt(container, ...from));
    fireEvent.pointerUp(window);
    if (to) {
      fireEvent.pointerDown(cellAt(container, ...to), { shiftKey: true });
      fireEvent.pointerUp(window);
    }
  }
  function key(container: HTMLElement, init: KeyboardEventInit) {
    const grid = region(container);
    act(() => grid.focus());
    fireEvent.keyDown(grid, init);
  }
  const undo = (container: HTMLElement) => key(container, { key: 'z', ctrlKey: true });
  function clipboardEvent(container: HTMLElement, type: 'copy' | 'cut' | 'paste', data: Record<string, string> = {}): Record<string, string> {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { setData: (format: string, value: string) => { data[format] = value; }, getData: (format: string) => data[format] ?? '' },
    });
    fireEvent(region(container), event);
    return data;
  }
  const activeCell = (container: HTMLElement) => {
    const td = container.querySelector('tbody [data-active-cell="true"]')?.closest('td');
    return td ? `${td.closest('tr')?.getAttribute('data-row-id')}/${td.getAttribute('data-column-id')}` : null;
  };
  const selected = (container: HTMLElement) => Array.from(container.querySelectorAll('tbody td[aria-selected="true"]'))
    .map((td) => `${td.closest('tr')?.getAttribute('data-row-id')}/${td.getAttribute('data-column-id')}`);
  const editor = (container: HTMLElement) => container.querySelector<HTMLInputElement>('[data-ogrid-cell-editor] input');
  async function openEditor(container: HTMLElement, rowId: string, columnId: string): Promise<HTMLInputElement> {
    select(container, [rowId, columnId]);
    key(container, { key: 'F2' });
    return waitFor(() => {
      const input = editor(container);
      if (!input) throw new Error('no editor');
      return input;
    });
  }

  it('refetches and drops edits when instances with hidden tenant state reuse row ids', async () => {
    const fetched = jest.fn();
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    class Source {
      private readonly tenant!: Row[];
      constructor(rows: Row[]) {
        Object.defineProperty(this, 'tenant', { value: rows, enumerable: false });
      }
      async fetchPage() {
        fetched(this.tenant);
        if (this.tenant === sheetTwo) await pending;
        return { items: this.tenant, totalCount: this.tenant.length };
      }
    }
    const change = jest.fn();
    const grid = (dataSource: Source) => (
      <OGrid columns={columns} getRowId={r => r.id} dataSource={dataSource} editable onCellValueChanged={change} />
    );
    const { container, rerender } = render(grid(new Source(sheetOne)));
    await waitFor(() => expect(text(container, 'r1', 'a')).toBe('5'));
    select(container, ['r1', 'a']);
    clipboardEvent(container, 'paste', { 'text/plain': '42' });
    expect(change).toHaveBeenCalledTimes(1);
    await openEditor(container, 'r1', 'b');
    rerender(grid(new Source(sheetTwo)));
    expect(editor(container)).toBeNull();
    expect(shownRows(container)).toEqual([]);
    await act(async () => { release(); await pending; });
    await waitFor(() => expect(text(container, 'r1', 'a')).toBe('100'));
    expect(fetched).toHaveBeenLastCalledWith(sheetTwo);
    undo(container);
    expect(change).toHaveBeenCalledTimes(1);
    select(container, ['r1', 'a']);
    clipboardEvent(container, 'paste', { 'text/plain': '43' });
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ item: sheetTwo[0] }));
  });

  it('drops the old rows before parent layout effects and fetches the replacement page once', async () => {
    class Source {
      readonly items: Row[];
      constructor(items: Row[]) { this.items = items; }
      fetchPage = jest.fn(async (_params: { page: number }) => ({ items: this.items, totalCount: 4 }));
    }
    const first = new Source(sheetOne.slice(0, 2)), second = new Source(sheetTwo);
    const change = jest.fn();
    function Parent({ source }: { source: Source }) {
      const ref = React.useRef<IOGridApi<Row>>(null);
      React.useLayoutEffect(() => {
        if (source === second) ref.current!.setCellValue('r1', 'a', 42);
      }, [source]);
      return <OGrid ref={ref} columns={columns} getRowId={r => r.id} dataSource={source}
        page={source === first ? 2 : 1} pageSize={2} editable onCellValueChanged={change} />;
    }
    const { container, rerender } = render(<Parent source={first} />);
    await waitFor(() => expect(text(container, 'r1', 'a')).toBe('5'));
    rerender(<Parent source={second} />);
    await waitFor(() => expect(text(container, 'r1', 'a')).toBe('100'));
    expect(change).not.toHaveBeenCalled();
    expect(second.fetchPage).toHaveBeenCalledTimes(1);
    expect(second.fetchPage).toHaveBeenCalledWith(expect.objectContaining({ page: 1 }));
  });

  it('drops history, open editors and remembered records when the backend changes', async () => {
    const ref = React.createRef<IOGridApi<Row>>();
    const onChange = jest.fn();
    const selection = jest.fn();
    const grid = (key: string, items: Row[]) => (
      <OGrid ref={ref} columns={columns} getRowId={r => r.id} dataSourceKey={key}
        dataSource={{ fetchPage: async () => ({ items, totalCount: items.length }) }}
        editable rowSelection="multiple" onSelectionChange={selection} onCellValueChanged={onChange} />
    );
    const { container, rerender } = render(grid('one', sheetOne));
    await waitFor(() => expect(text(container, 'r1', 'a')).toBe('5'));
    act(() => ref.current!.setSelectedRows(['r3']));
    select(container, ['r1', 'a']);
    clipboardEvent(container, 'paste', { 'text/plain': '42' });
    expect(onChange).toHaveBeenCalledTimes(1);
    rerender(grid('one', sheetOne));
    expect(ref.current!.getSelectedRows()).toEqual(['r3']);
    await openEditor(container, 'r1', 'b');
    rerender(grid('two', sheetTwo));
    await waitFor(() => expect(text(container, 'r1', 'a')).toBe('100'));
    expect(editor(container)).toBeNull();
    undo(container);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(ref.current!.getSelectedRows()).toEqual([]);
    act(() => ref.current!.setSelectedRows(['r1', 'r3']));
    expect(selection.mock.calls[selection.mock.calls.length - 1]?.[0].selectedItems).toEqual([sheetTwo[0]]);
  });

  it('keeps the previous server page visible but read-only until the requested page arrives', async () => {
    let answer!: (items: Row[]) => void;
    const next = new Promise<Row[]>(resolve => { answer = resolve; });
    const dataSource = { fetchPage: async ({ page }: { page: number }) => ({
      items: page === 1 ? sheetOne.slice(0, 2) : await next, totalCount: 4,
    }) };
    const ref = React.createRef<IOGridApi<Row>>();
    const change = jest.fn();
    const grid = (page: number) => (
      <OGrid ref={ref} columns={columns} getRowId={r => r.id} dataSource={dataSource}
        page={page} pageSize={2} formulas editable onCellValueChanged={change}
        initialFormulas={[{ col: 2, row: 0, formula: '=11' }, { col: 2, row: 2, formula: '=22' }]} />
    );
    const { container, rerender } = render(grid(1));
    await waitFor(() => expect(text(container, 'r1', 'a')).toBe('5'));
    await waitFor(() => expect(text(container, 'r1', 'c')).toBe('11'));
    select(container, ['r1', 'a']);
    rerender(grid(2));
    expect(text(container, 'r1', 'a')).toBe('5');
    key(container, { key: 'ArrowRight' });
    key(container, { key: 'ArrowRight' });
    expect(activeCell(container)).toBe('r1/c');
    expect(text(container, 'r1', 'c')).toBe('11');
    expect(clipboardEvent(container, 'copy')['text/plain']).toBe('=11');
    key(container, { key: 'ArrowLeft' });
    key(container, { key: 'ArrowLeft' });
    expect(activeCell(container)).toBe('r1/a');
    clipboardEvent(container, 'paste', { 'text/plain': '42' });
    clipboardEvent(container, 'paste', { 'text/plain': '=42' });
    key(container, { key: 'Delete' });
    key(container, { key: 'F2' });
    fireEvent.doubleClick(cellAt(container, 'r1', 'a'));
    act(() => ref.current!.setCellValue('r1', 'a', 43));
    expect(editor(container)).toBeNull();
    expect(change).not.toHaveBeenCalled();
    await act(async () => { answer(sheetTwo); await next; });
    await waitFor(() => expect(text(container, 'r1', 'a')).toBe('100'));
    expect(text(container, 'r1', 'c')).toBe('22');
    expect(change).not.toHaveBeenCalled();
    select(container, ['r1', 'a']);
    clipboardEvent(container, 'paste', { 'text/plain': '44' });
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith(expect.objectContaining({ item: sheetTwo[0] }));
  });

  it('discards a context-menu paste when a server page changes under the same row id', async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    let answer!: (value: string) => void;
    const read = new Promise<string>(resolve => { answer = resolve; });
    const readText = jest.fn(() => read);
    Object.defineProperty(navigator, 'clipboard', { value: { readText }, configurable: true });
    try {
      const change = jest.fn();
      const source = { fetchPage: async ({ page }: { page: number }) => ({
        items: page === 1 ? sheetOne.slice(0, 2) : sheetTwo, totalCount: 4,
      }) };
      const grid = (page: number) => <OGrid columns={columns} getRowId={r => r.id}
        dataSource={source} page={page} pageSize={2} editable onCellValueChanged={change} />;
      const { container, rerender } = render(grid(1));
      await waitFor(() => expect(text(container, 'r1', 'a')).toBe('5'));
      select(container, ['r1', 'a']);
      fireEvent.contextMenu(cellAt(container, 'r1', 'a'), { clientX: 10, clientY: 10 });
      fireEvent.click(await screen.findByText('Paste'));
      expect(readText).toHaveBeenCalledTimes(1);
      rerender(grid(2));
      await waitFor(() => expect(text(container, 'r1', 'a')).toBe('100'));
      await act(async () => { answer('42'); await read; });
      expect(change).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('discards a warning when a refresh fails before another page loads', async () => {
    const ref = React.createRef<IOGridApi<Row>>();
    const change = jest.fn(), error = jest.fn();
    let fail = false;
    const source = { fetchPage: async ({ page }: { page: number }) => {
      if (fail) throw new Error('Refresh failed');
      return { items: page === 1 ? sheetOne.slice(0, 2) : sheetTwo, totalCount: 4 };
    } };
    const grid = (page: number) => <OGrid ref={ref} columns={columns} getRowId={r => r.id}
      dataSource={source} page={page} pageSize={2} editable onCellValueChanged={change} onError={error}
      dataValidations={[{ type: 'whole', columnIds: ['a'], operator: 'lessThan', value: 10, errorAlert: { style: 'warning' } }]} />;
    const { container, rerender } = render(grid(1));
    await waitFor(() => expect(text(container, 'r1', 'a')).toBe('5'));
    select(container, ['r1', 'a']);
    clipboardEvent(container, 'paste', { 'text/plain': '42' });
    await screen.findByRole('button', { name: 'Accept value' });
    fail = true;
    act(() => ref.current!.refreshData());
    await waitFor(() => expect(error).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'Accept value' })).toBeNull();
    fail = false;
    rerender(grid(2));
    await waitFor(() => expect(text(container, 'r1', 'a')).toBe('100'));
    expect(screen.queryByRole('button', { name: 'Accept value' })).toBeNull();
    expect(change).not.toHaveBeenCalled();
  });

  it('discards a pending warning and its paste when switching sheets', async () => {
    const { host, container } = renderBook({ dataValidations: [{
      type: 'whole', columnIds: ['a'], operator: 'lessThan', value: 10, errorAlert: { style: 'warning' },
    }] });
    select(container, ['r1', 'a']);
    clipboardEvent(container, 'paste', { 'text/plain': '11\tnew' });
    await screen.findByRole('button', { name: 'Accept value' });
    host.open('two');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Accept value' })).toBeNull());
    expect(host.changes).toEqual([]);
  });

  it('drops local formulas and an unfinished formula bar edit on a source switch', async () => {
    const change = jest.fn();
    const grid = (key: string, items: Row[]) => (
      <OGrid columns={columns} getRowId={r => r.id} dataSourceKey={key} formulas editable
        dataSource={{ fetchPage: async () => ({ items, totalCount: items.length }) }} onCellValueChanged={change} />
    );
    const { container, rerender } = render(grid('one', sheetOne));
    await waitFor(() => expect(text(container, 'r1', 'a')).toBe('5'));
    select(container, ['r1', 'c']);
    clipboardEvent(container, 'paste', { 'text/plain': '=A1*2' });
    await waitFor(() => expect(text(container, 'r1', 'c')).toBe('10'));
    select(container, ['r1', 'b']);
    const bar = container.querySelector('[aria-label="Formula input"]') as HTMLInputElement;
    act(() => bar.focus());
    fireEvent.click(bar);
    await waitFor(() => expect(bar.readOnly).toBe(false));
    fireEvent.change(bar, { target: { value: 'pending' } });
    change.mockClear();
    rerender(grid('two', sheetTwo));
    await waitFor(() => expect(text(container, 'r1', 'a')).toBe('100'));
    expect(text(container, 'r1', 'c')).toBe('');
    expect(bar.readOnly).toBe(true);
    expect(change).not.toHaveBeenCalled();
  });

  it.each(['drag', 'double-click', 'Ctrl+D'])('keeps the value and formula under a merge during %s fill', async (method) => {
    const rows = [
      { id: 'r1', a: 'seed', b: 1 }, { id: 'r2', a: '', b: 2 },
      { id: 'r3', a: 'keep', b: 3 }, { id: 'r4', a: '', b: 4 },
    ];
    const options = { defaultSortBy: '', formulas: true, initialFormulas: [{ col: 0, row: 2, formula: '=B3*10' }] };
    const { container, host, update } = renderBook({
      ...options, mergedCells: [{ rowId: 'r2', columnId: 'a', rowSpan: 2, colSpan: 1 }],
    }, rows);
    await waitFor(() => expect(host.api().getCellValue('r3', 'a')).toBe(30));
    expect(shownRows(container)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(container.querySelector('tr[data-row-id="r3"] td[data-column-id="a"]')).toBeNull();
    select(container, ['r1', 'a'], method === 'Ctrl+D' ? ['r4', 'a'] : undefined);
    if (method === 'Ctrl+D') key(container, { key: 'd', ctrlKey: true });
    else {
      const handle = screen.getByLabelText('Fill handle');
      if (method === 'double-click') fireEvent.doubleClick(handle);
      else {
        const original = document.elementFromPoint;
        const destination = cellAt(container, 'r4', 'a');
        document.elementFromPoint = () => destination;
        try {
          fireEvent.pointerDown(handle, { button: 0 });
          fireEvent.pointerMove(window, { clientX: 1, clientY: 1 });
          fireEvent.pointerUp(window);
        } finally { document.elementFromPoint = original; }
      }
    }
    update(options);
    expect(host.rows().map(r => r.a)).toEqual(['seed', 'seed', 'keep', 'seed']);
    expect(text(container, 'r3', 'a')).toBe('30');
  });

  describe('windowed editing', () => {
    it.each(['cellDrop', 'rangeMove', 'rowDragging'])('enters, pastes and undoes formulas with %s', async (feature) => {
      const { container } = render(<OGrid columns={columns} getRowId={r => r.id}
        dataSource={{ getRowCount: async () => sheetOne.length, getRows: async () => ({ items: sheetOne }) }}
        {...{ [feature]: true }} formulas initialFormulas={[{ col: 2, row: 1, formula: '=A2*2' }]}
        editable onCellValueChanged={jest.fn()} />);
      // The fallback can display the source rows before the drag table mounts.
      // A calculated value also confirms that the formula engine is ready.
      await waitFor(() => {
        expect(container.querySelector('[aria-busy="true"] [role="region"]') === null).toBe(true);
        expect(text(container, 'r2', 'a')).toBe('7');
        expect(text(container, 'r2', 'c')).toBe('14');
      }, { timeout: 2000 });
      const input = await openEditor(container, 'r2', 'a');
      fireEvent.change(input, { target: { value: '=1+2' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(text(container, 'r2', 'a')).toBe('3');
      select(container, ['r2', 'a']);
      clipboardEvent(container, 'paste', { 'text/plain': '=4+5' });
      expect(text(container, 'r2', 'a')).toBe('9');
      undo(container);
      expect(text(container, 'r2', 'a')).toBe('3');
      undo(container);
      expect(text(container, 'r2', 'a')).toBe('7');
      expect(text(container, 'r2', 'c')).toBe('14');
    });

    it('keeps the draft through cache eviction and commits it once', async () => {
      const change = jest.fn();
      const requested = new Set<number>();
      const ref = React.createRef<IOGridApi<Row>>();
      const { container } = render(<OGrid ref={ref} columns={columns.slice(0, 1)} getRowId={r => r.id}
        dataSource={{
          getRowCount: async () => 6000,
          getRows: async ({ start, end }) => {
            requested.add(start);
            return { items: Array.from({ length: end - start }, (_, i) => ({ id: String(start + i), a: 'original' })) };
          },
        }} rowHeight={36} editable onCellValueChanged={change} />);
      await waitFor(() => expect(text(container, '0', 'a')).toBe('original'));
      const input = await openEditor(container, '0', 'a');
      fireEvent.change(input, { target: { value: 'draft' } });
      const scroll = async (row: number) => {
        await act(async () => { fireEvent.scroll(region(container), { target: { scrollTop: row * 36 } }); });
      };
      for (let block = 1; block <= 26; block++) await scroll(block * 200 + 20);
      expect(requested.size).toBeGreaterThan(25);
      expect(ref.current!.getDisplayedRows().length).toBeLessThanOrEqual(5000);
      await scroll(0);
      await waitFor(() => expect(editor(container)?.value).toBe('draft'));
      fireEvent.keyDown(editor(container)!, { key: 'Enter' });
      expect(change).toHaveBeenCalledTimes(1);
      expect(change).toHaveBeenCalledWith(expect.objectContaining({ item: expect.objectContaining({ id: '0' }), newValue: 'draft' }));
    });
  });

  describe('copy, cut and move', () => {
    it('pastes the value that a cell holds, not its text, on another sheet too', () => {
      const shown = columns.map((c) => (c.columnId === 'a' ? { ...c, valueFormatter: (v: unknown) => `$${String(v)}.00` } : c));
      const { container, host } = renderBook({ columns: shown });
      select(container, ['r1', 'a']);
      const copied = clipboardEvent(container, 'copy');
      expect(copied['text/plain']).toBe('$5.00');
      host.open('two');
      select(container, ['r2', 'a']);
      clipboardEvent(container, 'paste', copied);
      expect(host.rows('two')[1]?.a).toBe(5);
    });

    it('a copied blank cell clears the cell it is pasted on', () => {
      const { container, host } = renderBook();
      select(container, ['r1', 'c']);
      const copied = clipboardEvent(container, 'copy');
      select(container, ['r1', 'a']);
      clipboardEvent(container, 'paste', copied);
      expect(host.rows()[0]?.a ?? '').toBe('');
    });

    it('formulas follow a cell that is cut and pasted, and undo takes it all back', async () => {
      const { container, host } = renderBook({ formulas: true, initialFormulas: [{ col: 2, row: 0, formula: '=A1*2' }] });
      await waitFor(() => expect(text(container, 'r1', 'c')).toBe('10'));
      select(container, ['r1', 'a']);
      const data = clipboardEvent(container, 'cut');
      select(container, ['r3', 'b']);
      clipboardEvent(container, 'paste', data);
      await waitFor(() => expect(host.rows()[2]?.b).toBe(5));
      expect(host.rows()[0]?.a ?? '').toBe('');
      expect(text(container, 'r1', 'c')).toBe('10');
      select(container, ['r1', 'c']);
      expect(container.querySelector<HTMLInputElement>('[aria-label="Formula input"]')?.value).toBe('=B3*2');
      undo(container);
      await waitFor(() => expect(host.rows()[0]?.a).toBe(5));
      expect(host.rows()[2]?.b).toBe('z');
      expect(container.querySelector<HTMLInputElement>('[aria-label="Formula input"]')?.value).toBe('=A1*2');
    });

    it('a cut empties its cells also when they are on another page or in a hidden column', async () => {
      const { container, host } = renderBook({
        formulas: true, defaultPageSize: 2, pageSizeOptions: [2, 10],
        initialFormulas: [{ col: 2, row: 0, formula: '=A1*2' }, { col: 0, row: 1, formula: '=3+4' }],
      });
      await waitFor(() => expect(text(container, 'r1', 'c')).toBe('10'));
      select(container, ['r1', 'a'], ['r2', 'a']);
      const data = clipboardEvent(container, 'cut');
      act(() => host.api().applyColumnState({ visibleColumns: ['b', 'c'] }));
      fireEvent.click(screen.getByRole('button', { name: /next page/i }));
      select(container, ['r3', 'b']);
      clipboardEvent(container, 'paste', data);
      await waitFor(() => expect(host.rows()[2]?.b).toBe(5));
      expect(host.rows()[0]?.a ?? '').toBe('');
      expect(host.api().getCellValue('r1', 'c')).toBe(10);
      undo(container);
      await waitFor(() => expect(host.rows()).toEqual(sheetOne));
      expect(host.api().getCellValue('r1', 'c')).toBe(10);
      expect(host.api().getCellValue('r2', 'a')).toBe(7);
    });

    it('a formula that is cut and pasted keeps what it reads; a copy moves on', async () => {
      const { container } = renderBook({ formulas: true, initialFormulas: [{ col: 2, row: 0, formula: '=A1*2' }] });
      await waitFor(() => expect(text(container, 'r1', 'c')).toBe('10'));
      select(container, ['r1', 'c']);
      const copied = clipboardEvent(container, 'copy');
      select(container, ['r2', 'c']);
      clipboardEvent(container, 'paste', copied);
      await waitFor(() => expect(text(container, 'r2', 'c')).toBe('14'));
      select(container, ['r1', 'c']);
      const data = clipboardEvent(container, 'cut');
      select(container, ['r3', 'c']);
      clipboardEvent(container, 'paste', data);
      await waitFor(() => expect(text(container, 'r3', 'c')).toBe('10'));
      expect(text(container, 'r1', 'c')).toBe('');
    });

    it('a host with onCellsMoved gets the moved cells and moves the formulas itself', async () => {
      const onCellsMoved = jest.fn<void, [ICellsMovedEvent]>();
      const { container } = renderBook({ formulas: true, initialFormulas: [{ col: 2, row: 0, formula: '=A1*2' }], onCellsMoved });
      await waitFor(() => expect(text(container, 'r1', 'c')).toBe('10'));
      select(container, ['r1', 'a']);
      const data = clipboardEvent(container, 'cut');
      select(container, ['r2', 'b']);
      clipboardEvent(container, 'paste', data);
      await waitFor(() => expect(onCellsMoved).toHaveBeenCalledTimes(1));
      expect(onCellsMoved.mock.calls[0]?.[0]).toEqual({ cells: [{ from: { col: 0, row: 0 }, to: { col: 1, row: 1 } }] });
      expect(text(container, 'r1', 'c')).toBe('0');
    });

    it('onCellsCopied tells where pasted and filled cells came from', () => {
      const onCellsCopied = jest.fn<void, [ICellsCopiedEvent]>();
      const { container, host } = renderBook({ onCellsCopied });
      const places = () => onCellsCopied.mock.calls.pop()?.[0].cells.map(({ from, to }) => `${from.col},${from.row}>${to.col},${to.row}`);
      select(container, ['r1', 'a'], ['r1', 'b']);
      const copied = clipboardEvent(container, 'copy');
      select(container, ['r2', 'a'], ['r3', 'b']);
      clipboardEvent(container, 'paste', copied);
      expect(places()).toEqual(['0,0>0,1', '1,0>1,1', '0,0>0,2', '1,0>1,2']);
      select(container, ['r1', 'a'], ['r3', 'a']);
      key(container, { key: 'd', ctrlKey: true });
      expect(places()).toEqual(['0,0>0,1', '0,0>0,2']);
      host.open('two');
      select(container, ['r2', 'b']);
      clipboardEvent(container, 'paste', copied);
      expect(onCellsCopied.mock.calls.pop()?.[0]).toEqual({ sheet: 'One', cells: [{ from: { col: 0, row: 0 }, to: { col: 1, row: 1 } }, { from: { col: 1, row: 0 }, to: { col: 2, row: 1 } }] });
      clipboardEvent(container, 'paste', { 'text/plain': 'from elsewhere' });
      expect(onCellsCopied.mock.calls).toEqual([]);
    });

    const blankRows = (count: number): Row[] => Array.from({ length: count }, (_, i) => ({ id: `new${i}` }) as Row);
    it('onPasteOverflow is asked for the rows and columns that a paste lacks, and the paste waits for them', async () => {
      const onPasteOverflow = jest.fn<Promise<void>, [IPasteOverflowEvent]>(async ({ rows }) => {
        await Promise.resolve();
        host.setRows([...host.rows(), ...blankRows(rows)]);
      });
      const { container, host } = renderBook({ onPasteOverflow });
      select(container, ['r3', 'c']);
      clipboardEvent(container, 'paste', { 'text/plain': 'p\tq\nr\ts\nt' });
      expect(onPasteOverflow.mock.calls).toEqual([[{ rows: 2, columns: 1 }]]);
      await waitFor(() => expect(host.rows().slice(2).map(({ c }) => c)).toEqual(['p', 'r', 't']));
    });

    /** A host that answers `onPasteOverflow` when it is told to. */
    const slowHost = () => {
      let answer = () => {};
      const onPasteOverflow = () => new Promise<void>((resolve) => { answer = resolve; });
      return { onPasteOverflow, answer: () => act(async () => { answer(); await new Promise((resolve) => setTimeout(resolve, 20)); }) };
    };
    it('a waiting paste goes where it was pasted, also when other cells are selected meanwhile', async () => {
      const { onPasteOverflow, answer } = slowHost();
      const { container, host } = renderBook({ onPasteOverflow });
      select(container, ['r3', 'c']);
      clipboardEvent(container, 'paste', { 'text/plain': 'p\nr' });
      select(container, ['r1', 'a'], ['r2', 'b']);
      host.setRows([...host.rows(), ...blankRows(1)]);
      await answer();
      expect(host.rows().map(({ c }) => c)).toEqual([undefined, undefined, 'p', 'r']);
      expect(host.rows()[0]?.a).toBe(5);
    });

    it('a waiting paste ends when another sheet is shown', async () => {
      const { onPasteOverflow, answer } = slowHost();
      const { container, host } = renderBook({ onPasteOverflow });
      select(container, ['r3', 'a']);
      clipboardEvent(container, 'paste', { 'text/plain': 'p\nq' });
      host.open('two');
      await answer();
      expect(host.rows('two')).toEqual(sheetTwo);
      expect(host.rows('one')).toEqual(sheetOne);
    });

    it('a paste goes on on the next pages, and one undo takes it all back', async () => {
      const four: Row[] = [...sheetOne, { id: 'r4', a: 11 }];
      const onPasteOverflow = jest.fn<void, [IPasteOverflowEvent]>();
      const { container, host } = renderBook({ onPasteOverflow, defaultPageSize: 2, pageSizeOptions: [2, 10] }, four);
      select(container, ['r2', 'a']);
      clipboardEvent(container, 'paste', { 'text/plain': 'p\nq\ns' });
      expect(host.rows().map(({ a }) => a)).toEqual([5, 'p', 'q', 's']);
      expect(onPasteOverflow).not.toHaveBeenCalled();
      undo(container);
      await waitFor(() => expect(host.rows()).toEqual(four));
      // Only the rows that no page has are missing.
      select(container, ['r2', 'a']);
      clipboardEvent(container, 'paste', { 'text/plain': '1\n2\n3\n4\n5' });
      expect(onPasteOverflow.mock.calls.map(([event]) => event.rows)).toEqual([2]);
    });

    it('skips a covered destination when a paste crosses a page boundary', () => {
      const paging = { defaultPageSize: 2, pageSizeOptions: [2, 10], defaultSortBy: '' };
      const { container, host, update } = renderBook({ ...paging, mergedCells: [{ rowId: 'r3', columnId: 'a', colSpan: 2 }] });
      select(container, ['r2', 'b']);
      clipboardEvent(container, 'paste', { 'text/plain': 'first\nsecond' });
      expect(host.rows()[1]?.b).toBe('first');
      fireEvent.click(screen.getByRole('button', { name: /next page/i }));
      update(paging);
      expect(text(container, 'r3', 'b')).toBe('z');
    });

    it.each([false, true])('keeps a covered cut source when pasting on another page (unmerged before paste: %s)', unmerge => {
      const paging = { defaultPageSize: 2, pageSizeOptions: [2, 10], defaultSortBy: '' };
      const { container, host, update } = renderBook({ ...paging, mergedCells: [{ rowId: 'r1', columnId: 'a', colSpan: 2 }] });
      select(container, ['r1', 'a']);
      const data = clipboardEvent(container, 'cut');
      expect(data['text/plain']).toBe('5\t');
      if (unmerge) update(paging);
      fireEvent.click(screen.getByRole('button', { name: /next page/i }));
      select(container, ['r3', 'a']);
      clipboardEvent(container, 'paste', data);
      expect(host.rows()[2]?.a).toBe(5);
      expect(host.rows()[0]?.a ?? '').toBe('');
      fireEvent.click(screen.getByRole('button', { name: /previous page/i }));
      update(paging);
      expect(text(container, 'r1', 'b')).toBe('x');
    });

    it('validates formulas pasted onto the next page before committing them', async () => {
      const fail = jest.fn();
      const { container, host } = renderBook({
        formulas: true, defaultPageSize: 2, pageSizeOptions: [2, 10], onValidationFail: fail,
        dataValidations: [{ type: 'whole', columnIds: ['a'], rows: { start: 2, end: 2 }, operator: 'lessThanOrEqual', value: 10 }],
      });
      select(container, ['r2', 'a']);
      clipboardEvent(container, 'paste', { 'text/plain': '1\n=99' });
      await waitFor(() => expect(fail).toHaveBeenCalledWith(expect.objectContaining({ rowIndex: 2, value: '=99' })));
      expect(host.api().getCellValue('r3', 'a')).toBe(9);
    });

    it('skips spill children on the next page', async () => {
      const { container, host } = renderBook({
        formulas: true, defaultPageSize: 2, pageSizeOptions: [2, 10],
        initialFormulas: [{ col: 0, row: 2, formula: '=SEQUENCE(1,2,9)' }],
      }, [sheetOne[0]!, sheetOne[1]!, { id: 'r3' }]);
      // Rows are sorted by A, so the 9 keeps this row on the second page.
      await waitFor(() => expect(host.api().getCellValue('r3', 'b')).toBe(10));
      select(container, ['r2', 'b']);
      clipboardEvent(container, 'paste', { 'text/plain': 'p\nq' });
      expect(host.rows()[1]?.b).toBe('p');
      expect(host.rows()[2]?.b).toBeUndefined();
    });

    it('formulas that are pasted over the end of a page read the cells next to them', async () => {
      const { container, host } = renderBook({
        formulas: true, defaultPageSize: 2, pageSizeOptions: [2, 10],
        initialFormulas: [{ col: 2, row: 0, formula: '=A1*2' }, { col: 2, row: 1, formula: '=A2*3' }],
      });
      await waitFor(() => expect(text(container, 'r2', 'c')).toBe('21'));
      select(container, ['r1', 'c'], ['r2', 'c']);
      const copied = clipboardEvent(container, 'copy');
      select(container, ['r2', 'c']);
      clipboardEvent(container, 'paste', copied);
      await waitFor(() => expect(host.api().getCellValue('r3', 'c')).toBe(27));
      expect(host.api().getCellValue('r2', 'c')).toBe(14);
      undo(container);
      await waitFor(() => expect(host.api().getCellValue('r2', 'c')).toBe(21));
      expect(host.api().getCellValue('r3', 'c') ?? '').toBe('');
    });

    it('Ctrl+End and Ctrl+A stop at the last cell that has something in it', () => {
      const { container, host } = renderBook({ cellReferences: true });
      host.setRows([...host.rows(), ...blankRows(3)]);
      select(container, ['r1', 'a']);
      key(container, { key: 'End', ctrlKey: true });
      expect(activeCell(container)).toBe('r3/b');
      key(container, { key: 'a', ctrlKey: true });
      expect(selected(container)).toHaveLength(6);
      key(container, { key: 'a', ctrlKey: true });
      expect(selected(container)).toHaveLength(18);
    });

    it('Delete and Ctrl+D leave the hidden values under a merged cell alone', () => {
      const { container, host } = renderBook({ mergedCells: [{ rowId: 'r2', columnId: 'a', colSpan: 2 }] });
      select(container, ['r1', 'a'], ['r3', 'b']);
      key(container, { key: 'd', ctrlKey: true });
      expect(host.rows()[1]?.b).toBe('y');
      expect(host.rows()[2]?.b).toBe('x');
      key(container, { key: 'Delete' });
      expect(host.rows()[1]?.b).toBe('y');
      expect(host.rows()[2]?.b ?? '').toBe('');
    });
  });

  describe('sheets', () => {
    it('each sheet has its own undo history', () => {
      const { container, host } = renderBook();
      select(container, ['r1', 'a']);
      key(container, { key: 'Delete' });
      expect(host.rows('one')[0]?.a ?? '').toBe('');
      host.open('two');
      select(container, ['r1', 'a']);
      const changes = host.changes.length;
      undo(container);
      expect(host.changes).toHaveLength(changes);
      expect(host.rows('two')).toEqual(sheetTwo);
      key(container, { key: 'Delete' });
      undo(container);
      expect(host.rows('two')).toEqual(sheetTwo);
      host.open('one');
      select(container, ['r2', 'a']);
      undo(container);
      expect(host.rows('one')).toEqual(sheetOne);
    });

    it('a cut ends with its sheet: pasted on another one, it is a copy', () => {
      const { container, host } = renderBook();
      select(container, ['r1', 'a']);
      const data = clipboardEvent(container, 'cut');
      host.open('two');
      select(container, ['r2', 'b']);
      clipboardEvent(container, 'paste', data);
      expect(host.rows('two')[1]?.b).toBe(5);
      expect(host.rows('two')[0]).toEqual(sheetTwo[0]);
      expect(host.rows('one')).toEqual(sheetOne);
    });

    it('an open editor closes when the host shows another sheet', async () => {
      const { container, host } = renderBook();
      const input = await openEditor(container, 'r1', 'b');
      fireEvent.change(input, { target: { value: 'draft' } });
      host.open('two');
      expect(editor(container)).toBeNull();
      host.open('one');
      expect(editor(container)).toBeNull();
      expect(host.changes).toEqual([]);
    });

    it('each sheet has its own hidden columns, also with defaultColumnVisibility', () => {
      const { container, host } = renderBook({ defaultColumnVisibility: { hidden: ['c'], shown: [] } });
      const shown = () => Array.from(container.querySelectorAll('thead th[data-column-id]')).map((th) => th.getAttribute('data-column-id'));
      host.open('two');
      act(() => host.api().applyColumnState({ visibleColumns: ['a'] }));
      expect(shown()).toEqual(['a']);
      host.open('one');
      expect(shown()).toEqual(['a', 'b']);
      host.open('two');
      expect(shown()).toEqual(['a']);
    });

    it('each sheet keeps the formulas that were typed on it', async () => {
      const { container, host } = renderBook({ formulas: true });
      act(() => host.api().setCellValue('r1', 'c', '=SUM(A1:A3)'));
      await waitFor(() => expect(text(container, 'r1', 'c')).toBe('21'));
      host.open('two');
      expect(text(container, 'r1', 'c')).toBe('');
      act(() => host.api().setCellValue('r2', 'c', '=A1+A2'));
      await waitFor(() => expect(text(container, 'r2', 'c')).toBe('300'));
      host.open('one');
      await waitFor(() => expect(text(container, 'r1', 'c')).toBe('21'));
      expect(text(container, 'r2', 'c')).toBe('');
    });

    it('counts rows from the one above the data when that has the column names', async () => {
      const { container, host } = renderBook({
        formulas: true, firstRowNumber: 2, allowStructureEdits: true,
        initialFormulas: [{ col: 2, row: 1, formula: '=SUM(A2:A4)' }, { col: 2, row: 2, formula: '=A1&ROW()' }],
        dataValidations: [{ type: 'custom', formula: '=A2>6', columnIds: ['a'], rows: { start: 1, end: 3 }, errorAlert: { style: 'stop', show: true } }],
        conditionalFormats: [{ type: 'formula', formula: '=A2=7', columnIds: ['a'], rows: { start: 1 }, style: { bold: true } }],
      });
      await waitFor(() => expect(text(container, 'r1', 'c')).toBe('21'));
      expect(text(container, 'r2', 'c')).toBe('A3');
      expect(Array.from(container.querySelectorAll('tbody tr[data-row-id]')).map((row) => row.querySelector('td')?.textContent)).toEqual(['2', '3', '4']);
      const isBold = (rowId: string) => container.querySelector(`tr[data-row-id="${rowId}"] td[data-column-id="a"]`)?.innerHTML.includes('font-weight') ?? false;
      expect(['r1', 'r2', 'r3'].map(isBold)).toEqual([false, true, false]);
      act(() => host.api().setCellValue('r2', 'a', 1));
      expect(text(container, 'r2', 'a')).toBe('7');
      act(() => host.api().setCellValue('r2', 'a', 70));
      await waitFor(() => expect(text(container, 'r1', 'c')).toBe('84'));
      act(() => host.api().insertRows(1, [{ id: 'new', a: 6 }]));
      await waitFor(() => expect(text(container, 'r1', 'c')).toBe('90'));
      expect(text(container, 'r2', 'c')).toBe('A4');
    });

    it('shows the results of an engine that the host runs', async () => {
      const engine = new FormulaEngine({});
      const accessor = {
        getCellValue: (col: number, row: number) => (sheetOne[row] as unknown as Record<string, unknown> | undefined)?.[['a', 'b', 'c'][col] ?? ''],
        getRowCount: () => 3,
        getColumnCount: () => 3,
      };
      engine.setFormula(2, 1, '=A1+A2', accessor);
      const { container, update } = renderBook({ formulas: true, onUndo: () => {}, formulaEngine: { engine, accessor, version: 0 } });
      expect(text(container, 'r2', 'c')).toBe('12');
      engine.setFormula(2, 1, '=A1*A2', accessor);
      update({ formulas: true, onUndo: () => {}, formulaEngine: { engine, accessor, version: 1 } });
      await waitFor(() => expect(text(container, 'r2', 'c')).toBe('35'));
    });
  });

  describe('selection and editors while the data changes', () => {
    it.each(['sort', 'remove'])('resolves a delayed formula commit by row id after %s', async action => {
      let finish!: () => void;
      function Picker({ onValueChange, onCommit }: ICellEditorProps<Row>) {
        return <button type="button" onClick={() => { onValueChange('=42'); finish = onCommit; }}>Start lookup</button>;
      }
      const options: Overrides = {
        columns: columns.map(col => col.columnId === 'b' ? { ...col, cellEditor: Picker } : col),
        formulas: true, sort: { field: 'a', direction: 'asc' },
      };
      const { container, host, update } = renderBook(options, sheetOne.slice(0, 2));
      fireEvent.doubleClick(cellAt(container, 'r1', 'b'));
      fireEvent.click(await screen.findByText('Start lookup'));
      if (action === 'sort') update({ ...options, sort: { field: 'a', direction: 'desc' } });
      else host.setRows([sheetOne[1]!]);
      expect(shownRows(container)[0]).toBe('r2');
      act(() => finish());
      if (action === 'sort') await waitFor(() => expect(text(container, 'r1', 'b')).toBe('42'));
      expect(text(container, 'r2', 'b')).toBe('y');
      expect(host.changes).toEqual([]);
    });

    it('closes the validation rule editor when switching sheets', async () => {
      const change = jest.fn();
      const { container, host } = renderBook({ allowValidationEditing: true, onDataValidationsChange: change });
      select(container, ['r1', 'a']);
      fireEvent.contextMenu(cellAt(container, 'r1', 'a'), { clientX: 10, clientY: 10 });
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Data validation…' }));
      const apply = await screen.findByRole('button', { name: 'Apply' });
      host.open('two');
      expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
      fireEvent.click(apply);
      expect(change).not.toHaveBeenCalled();
    });

    it.each(['switch sheets', 'cancel'])('ignores a delayed popover commit after %s and reopening', async (action) => {
      let finish!: () => void;
      const lookup = new Promise<void>((resolve) => { finish = resolve; });
      function Picker({ value, onValueChange, onCommit, onCancel }: ICellEditorProps<Row>) {
        return <>
          <button type="button" data-testid="lookup" onClick={() => {
            onValueChange('Alice');
            void lookup.then(() => onCommit());
          }}>{String(value)}</button>
          <button type="button" onClick={onCancel}>Cancel lookup</button>
        </>;
      }
      const { container, host } = renderBook({ columns: [{ columnId: 'b', name: 'B', editable: true, cellEditor: Picker }] });
      const open = () => fireEvent.doubleClick(cellAt(container, 'r1', 'b'));
      open();
      fireEvent.click(await screen.findByTestId('lookup'));
      if (action === 'cancel') fireEvent.click(screen.getByText('Cancel lookup'));
      else host.open('two');
      await waitFor(() => expect(screen.queryByTestId('lookup')).toBeNull());
      open();
      const current = await screen.findByTestId('lookup');
      await act(async () => { finish(); await lookup; });
      expect(host.changes).toEqual([]);
      expect(screen.getByTestId('lookup')).toBe(current);
      expect(current.textContent).toBe(action === 'cancel' ? 'x' : 'p');
    });

    it('right-click selects a cell outside the selection and keeps a selection that has it', async () => {
      const { container } = renderBook();
      select(container, ['r1', 'a'], ['r2', 'b']);
      fireEvent.contextMenu(cellAt(container, 'r2', 'a'), { clientX: 5, clientY: 5 });
      await waitFor(() => expect(screen.getByRole('menu')).toBeInTheDocument());
      expect(selected(container)).toHaveLength(4);
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      fireEvent.contextMenu(cellAt(container, 'r3', 'c'), { clientX: 5, clientY: 5 });
      await waitFor(() => expect(activeCell(container)).toBe('r3/c'));
      expect(selected(container)).not.toContain('r1/a');
    });

    it('stays on its record when rows are added above it from outside', async () => {
      const { container, host } = renderBook();
      select(container, ['r2', 'a'], ['r3', 'b']);
      host.setRows([{ id: 'new', a: 1 }, ...host.rows()]);
      await waitFor(() => expect(activeCell(container)).toBe('r2/a'));
      expect(selected(container)).toEqual(['r2/a', 'r2/b', 'r3/a', 'r3/b']);
    });

    it('leaving an editor without typing keeps a value that came in meanwhile', async () => {
      const { container, host } = renderBook();
      const input = await openEditor(container, 'r1', 'b');
      host.setRows(host.rows().map((r) => (r.id === 'r1' ? { ...r, b: 'newer' } : r)));
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => expect(editor(container)).toBeNull());
      expect(host.rows()[0]?.b).toBe('newer');
      expect(host.changes).toEqual([]);
    });

    it('closes an editor whose cell becomes read-only or whose column goes away', async () => {
      const { container, update } = renderBook();
      await openEditor(container, 'r1', 'b');
      update({ columns: columns.map((c) => (c.columnId === 'b' ? { ...c, editable: false } : c)) });
      await waitFor(() => expect(editor(container)).toBeNull());
      update({ columns });
      expect(editor(container)).toBeNull();
      await openEditor(container, 'r1', 'b');
      update({ columns: columns.filter((c) => c.columnId !== 'b') });
      await waitFor(() => expect(editor(container)).toBeNull());
      update({ columns });
      expect(editor(container)).toBeNull();
    });

    it('clicking away from the formula bar enters what was typed', async () => {
      const { container, host } = renderBook({ formulas: true });
      select(container, ['r1', 'b']);
      const bar = container.querySelector('[aria-label="Formula input"]') as HTMLInputElement;
      act(() => bar.focus());
      fireEvent.click(bar);
      await waitFor(() => expect(bar.readOnly).toBe(false));
      fireEvent.change(bar, { target: { value: 'typed' } });
      select(container, ['r2', 'a']);
      await waitFor(() => expect(host.rows()[0]?.b).toBe('typed'));
      expect(host.rows()[1]).toEqual(sheetOne[1]);
    });
  });

  describe('rows', () => {
    let nextId = 0;
    const createRow = (): Row => ({ id: `new${nextId++}` });

    it.each([false, true])('keeps formulas and validation on their record through row edits (reordered: %s)', async (reordered) => {
      const { container, host } = renderBook({
        defaultSortBy: '', rowDragging: true, showRowNumbers: true, formulas: true, allowStructureEdits: true, circleInvalidData: true,
        initialFormulas: [{ col: 2, row: 0, formula: '=100' }],
        dataValidations: [{ type: 'whole', columnIds: ['a'], rows: { start: 0, end: 0 }, operator: 'greaterThan', value: 50 }],
      });
      const checkOwner = () => {
        expect(text(container, 'r1', 'c')).toBe('100');
        const invalid = Array.from(container.querySelectorAll('[data-validation-invalid]'));
        expect(invalid.map(el => el.closest('tr')?.getAttribute('data-row-id'))).toEqual(['r1']);
      };
      await waitFor(() => {
        expect(container.querySelector('[data-ogrid-row-drag-handle]')).not.toBeNull();
        checkOwner();
      });
      if (reordered) {
        select(container, ['r2', 'a']);
        key(container, { key: 'ArrowUp', ctrlKey: true, shiftKey: true });
      }
      const before = reordered ? ['r2', 'r1', 'r3'] : ['r1', 'r2', 'r3'];
      const inserted = reordered ? ['r2', 'new', 'r1', 'r3'] : ['new', 'r1', 'r2', 'r3'];
      expect(shownRows(container)).toEqual(before);
      checkOwner();
      const at = host.rows().findIndex(r => r.id === 'r1');
      act(() => host.api().insertRows(at, [{ id: 'new', a: 1 }]));
      expect(shownRows(container)).toEqual(inserted);
      checkOwner();
      undo(container);
      expect(shownRows(container)).toEqual(before);
      checkOwner();
      key(container, { key: 'y', ctrlKey: true });
      expect(shownRows(container)).toEqual(inserted);
      checkOwner();
      act(() => host.api().deleteRows(['r2']));
      expect(shownRows(container)).toEqual(['new', 'r1', 'r3']);
      checkOwner();
      undo(container);
      expect(shownRows(container)).toEqual(inserted);
      checkOwner();
      key(container, { key: 'y', ctrlKey: true });
      expect(shownRows(container)).toEqual(['new', 'r1', 'r3']);
      checkOwner();
    });

    it('keeps the structural row order and undo snapshots on their own sheet', async () => {
      const { container, host } = renderBook({
        defaultSortBy: '', rowDragging: true, showRowNumbers: true, formulas: true,
        dataValidations: [{ type: 'whole', columnIds: ['a'], rows: { start: 0, end: 0 }, operator: 'greaterThan', value: 500 }],
        circleInvalidData: true,
      }, [sheetOne[0]!]);
      await waitFor(() => expect(container.querySelector('[data-ogrid-row-drag-handle]')).not.toBeNull());
      const owner = () => container.querySelector('[data-validation-invalid]')?.closest('tr')?.getAttribute('data-row-id');
      act(() => host.api().insertRows(0, [sheetOne[1]!]));
      expect(shownRows(container)).toEqual(['r2', 'r1']);
      expect(owner()).toBe('r1');
      host.open('two');
      expect(shownRows(container)).toEqual(['r1', 'r2']);
      expect(owner()).toBe('r1');
      host.open('one');
      undo(container);
      expect(shownRows(container)).toEqual(['r1']);
      key(container, { key: 'y', ctrlKey: true });
      expect(shownRows(container)).toEqual(['r2', 'r1']);
      expect(owner()).toBe('r1');
      host.open('two');
      expect(owner()).toBe('r1');
    });

    it('restores deleted rows in the current sort order after a re-sort', () => {
      const { container, host, update } = renderBook({ sort: { field: 'a', direction: 'asc' } });
      act(() => host.api().deleteRows(['r2']));
      update({ sort: { field: 'a', direction: 'desc' } });
      expect(shownRows(container)).toEqual(['r3', 'r1']);
      undo(container);
      expect(shownRows(container)).toEqual(['r3', 'r2', 'r1']);
    });

    it('inserts a row next to the clicked one in a sorted grid', async () => {
      const { container, host } = renderBook({ createRow, allowStructureEdits: true, defaultSortBy: 'a', defaultSortDirection: 'desc' });
      expect(shownRows(container)).toEqual(['r3', 'r2', 'r1']);
      select(container, ['r2', 'a']);
      fireEvent.contextMenu(cellAt(container, 'r2', 'a'), { clientX: 5, clientY: 5 });
      fireEvent.click(await screen.findByText('Insert row below'));
      await waitFor(() => expect(shownRows(container)).toHaveLength(4));
      expect(shownRows(container)[2]).toMatch(/^new/);
      const first = shownRows(container)[2];
      select(container, ['r2', 'a']);
      fireEvent.contextMenu(cellAt(container, 'r2', 'a'), { clientX: 5, clientY: 5 });
      fireEvent.click(await screen.findByText('Insert row above'));
      await waitFor(() => expect(shownRows(container)).toHaveLength(5));
      expect(shownRows(container)).toEqual(['r3', expect.stringMatching(/^new/), 'r2', first, 'r1']);
      expect(host.rows()).toHaveLength(5);
    });

    it('deleted rows leave the row selection and come back to it on undo', () => {
      const { container, host } = renderBook({ rowSelection: 'multiple' });
      act(() => host.api().setSelectedRows(['r1', 'r2']));
      act(() => host.api().deleteRows(['r2']));
      expect(host.api().getSelectedRows()).toEqual(['r1']);
      undo(container);
      expect(shownRows(container)).toEqual(['r1', 'r2', 'r3']);
      expect(host.api().getSelectedRows().sort()).toEqual(['r1', 'r2']);
    });

    it('Ctrl+Z brings back the last row that was deleted', () => {
      const { container, host } = renderBook();
      act(() => host.api().deleteRows(['r1', 'r2', 'r3']));
      expect(host.rows()).toEqual([]);
      undo(container);
      expect(host.rows()).toEqual(sheetOne);
    });

    it('sorts new data by its own formula results', async () => {
      const { container, host } = renderBook({
        formulas: true, defaultSortBy: 'c', defaultSortDirection: 'asc',
        initialFormulas: [0, 1, 2].map((row) => ({ col: 2, row, formula: `=A${row + 1}*2` })),
      });
      await waitFor(() => expect(shownRows(container)).toEqual(['r1', 'r2', 'r3']));
      host.setRows([{ id: 'n1', a: 30 }, { id: 'n2', a: 10 }, { id: 'n3', a: 20 }]);
      await waitFor(() => expect(text(container, 'n1', 'c')).toBe('60'));
      await waitFor(() => expect(shownRows(container)).toEqual(['n2', 'n3', 'n1']));
    });

    it('applying a saved column state clears what was set since', () => {
      const { host } = renderBook();
      const saved = host.api().getColumnState();
      act(() => host.api().applyColumnState({
        columnWidths: { a: 321 }, filters: { b: { type: 'text', value: 'x' } }, pinnedColumns: { a: 'left' }, columnOrder: ['c', 'b', 'a'],
      }));
      act(() => host.api().applyColumnState(JSON.parse(JSON.stringify(saved)) as typeof saved));
      expect(host.api().getColumnState()).toEqual(saved);
      expect(host.api().getColumnOrder()).toEqual(['a', 'b', 'c']);
    });
  });

  describe('the selected cells and the view', () => {
    it('gives the selected cells by row and column', () => {
      const { container, host } = renderBook({ sortModel: [{ field: 'a', direction: 'desc' }] });
      expect(host.api().getCellSelection()).toBeNull();
      select(container, ['r3', 'b']);
      expect(host.api().getCellSelection()).toEqual({ rowIds: ['r3'], columnIds: ['b'], activeCell: { rowId: 'r3', columnId: 'b' } });
      select(container, ['r2', 'c'], ['r3', 'b']);
      // Sorted, r3 is above r2.
      expect(host.api().getCellSelection()).toEqual({ rowIds: ['r3', 'r2'], columnIds: ['b', 'c'], activeCell: { rowId: 'r2', columnId: 'c' } });
    });

    it('selects cells from code, and says whether they are there', () => {
      const { container, host } = renderBook();
      act(() => { expect(host.api().setCellSelection({ rowIds: ['r3', 'r1'], columnIds: ['a', 'b'] })).toBe(true); });
      expect(selected(container)).toEqual(['r1/a', 'r1/b', 'r2/a', 'r2/b', 'r3/a', 'r3/b']);
      expect(activeCell(container)).toBe('r1/a');
      act(() => { host.api().setCellSelection({ rowIds: ['r1', 'r2'], columnIds: ['b'], activeCell: { rowId: 'r2', columnId: 'b' } }, { focus: true }); });
      expect(activeCell(container)).toBe('r2/b');
      expect(document.activeElement?.closest('td')).toBe(cellAt(container, 'r2', 'b').closest('td'));
      act(() => { expect(host.api().setCellSelection({ rowIds: ['gone'], columnIds: ['b'] })).toBe(false); });
      expect(activeCell(container)).toBe('r2/b');
      act(() => { host.api().setCellSelection(null); });
      expect(host.api().getCellSelection()).toBeNull();
    });

    it('reports the selection when it changes, and when sorting changes what is in it', async () => {
      const reports: Array<ICellSelection | null> = [];
      const { container, host } = renderBook({ onCellSelectionChange: (cells) => { reports.push(cells); } });
      expect(reports).toEqual([]);
      select(container, ['r1', 'a'], ['r2', 'a']);
      expect(reports[reports.length - 1]?.rowIds).toEqual(['r1', 'r2']);
      const { length } = reports;
      act(() => host.api().setCellValue('r1', 'b', 'other'));
      expect(reports).toHaveLength(length);
      act(() => host.api().applyColumnState({ sort: { field: 'a', direction: 'desc' } }));
      await waitFor(() => expect(reports[reports.length - 1]?.rowIds).toEqual(['r3', 'r2']));
      act(() => { host.api().setCellSelection(null); });
      expect(reports[reports.length - 1]).toBeNull();
    });

    it('each sheet has its own selected cells and scroll position', () => {
      const { container, host } = renderBook();
      select(container, ['r2', 'b'], ['r3', 'c']);
      region(container).scrollTop = 40;
      host.open('two');
      expect(activeCell(container)).toBeNull();
      expect(selected(container)).toEqual([]);
      expect(region(container).scrollTop).toBe(0);
      select(container, ['r1', 'a']);
      host.open('one');
      expect(activeCell(container)).toBe('r2/b');
      expect(selected(container)).toEqual(['r2/b', 'r2/c', 'r3/b', 'r3/c']);
      expect(region(container).scrollTop).toBe(40);
      host.open('two');
      expect(activeCell(container)).toBe('r1/a');
    });

    it.each([false, true])('a grid that takes the place of another goes on where that was (with drag code: %p)', async (rangeMove) => {
      const ref = React.createRef<IOGridApi<Row>>();
      const grid = (key: string) => <OGrid key={key} ref={ref} columns={columns} data={sheetOne} getRowId={(r: Row) => r.id} editable rangeMove={rangeMove} onCellValueChanged={() => {}} />;
      const { container, rerender } = render(grid('first'));
      await waitFor(() => expect(container.querySelector('[inert]') === null).toBe(true));
      select(container, ['r2', 'b'], ['r3', 'c']);
      key(container, { key: 'Shift' });
      region(container).scrollTop = 25;
      const view = ref.current?.getView();
      expect(view).toEqual({
        selection: { rowIds: ['r2', 'r3'], columnIds: ['b', 'c'], activeCell: { rowId: 'r2', columnId: 'b' } }, scrollTop: 25, scrollLeft: 0, hasFocus: true,
      });
      rerender(grid('second'));
      act(() => { if (view) ref.current?.setView(view); });
      await waitFor(() => expect(container.querySelector('[inert]') === null).toBe(true));
      expect(selected(container)).toEqual(['r2/b', 'r2/c', 'r3/b', 'r3/c']);
      expect(region(container).scrollTop).toBe(25);
      expect(document.activeElement?.closest('td')).toBe(cellAt(container, 'r2', 'b').closest('td'));
    });

    it('a view does not take the focus from something else', () => {
      const { container, host } = renderBook();
      const input = document.body.appendChild(document.createElement('input'));
      input.focus();
      act(() => host.api().setView({ selection: { rowIds: ['r2'], columnIds: ['a'] }, scrollTop: 0, scrollLeft: 0, hasFocus: true }));
      expect(activeCell(container)).toBe('r2/a');
      expect(document.activeElement).toBe(input);
      input.remove();
    });
  });
}
