import { connectGridToBridge, type ConnectGridOptions } from '../bridge-client';

type FetchCall = { url: string; init?: RequestInit };

const realFetch = globalThis.fetch;
/** The request's path without the query, which tells pages apart. */
const pathOf = (url: unknown) => new URL(String(url)).pathname;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('connectGridToBridge polling', () => {
  it('abandons a stalled result and skips expired commands before polling again', async () => {
    const pages: number[] = [];
    let polls = 0;
    const command = (page: number, expiresAt?: number) => ({ id: String(page), type: 'go_to_page', payload: { page }, expiresAt });
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (pathOf(url).endsWith('/commands')) {
        polls++;
        if (polls === 1) return json([command(1, Date.now() + 50), command(2, Date.now() + 15)]);
        return json(polls === 2 ? [command(3)] : []);
      }
      if (pathOf(url).endsWith('/1/result')) {
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('timeout'))));
      }
      return json({});
    }) as typeof fetch;
    const bridge = connectGridToBridge({ gridId: 'g', pollIntervalMs: 5, api: { goToPage: page => pages.push(page) } });
    try {
      await wait(200);
      expect(pages).toEqual([1, 3]);
    } finally { bridge.disconnect(); }
  });

  it('never runs overlapping polls when the bridge is slow', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    globalThis.fetch = (async (url: string) => {
      if (pathOf(url).endsWith('/commands')) {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await wait(60);
        inFlight--;
        return json([]);
      }
      return json({ ok: true });
    }) as typeof fetch;

    const bridge = connectGridToBridge({ gridId: 'g', getData: () => [], getColumns: () => [], pollIntervalMs: 5 });
    await wait(250);
    bridge.disconnect();
    expect(maxInFlight).toBe(1);
  });

  it('does not run commands that arrive after disconnect, and aborts in-flight requests', async () => {
    const calls: FetchCall[] = [];
    let releasePoll: (() => void) | undefined;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url: pathOf(url), init });
      if (pathOf(url).endsWith('/commands')) {
        await new Promise<void>((r) => {
          releasePoll = r;
        });
        return json([{ id: 'c1', type: 'update_cell', payload: { rowIndex: 0, columnId: 'a', value: 1 } }]);
      }
      return json({ ok: true });
    }) as typeof fetch;

    const updates: unknown[] = [];
    const bridge = connectGridToBridge({
      gridId: 'g',
      getData: () => [],
      getColumns: () => [],
      pollIntervalMs: 5,
      onCellUpdate: (...args) => updates.push(args),
    });
    await wait(30);
    expect(releasePoll).toBeDefined();
    const poll = calls.find((c) => c.url.endsWith('/commands'));
    bridge.disconnect();
    expect(poll?.init?.signal?.aborted).toBe(true);
    releasePoll?.();
    await wait(30);
    expect(updates).toEqual([]);
  });
});

describe('connectGridToBridge with an IOGridApi', () => {
  async function run(api: object, command: { type: string; payload: Record<string, unknown> }) {
    const posted: Array<{ url: string; body: unknown }> = [];
    let served = false;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const u = pathOf(url);
      if (init?.body) posted.push({ url: u, body: JSON.parse(String(init.body)) });
      if (u.endsWith('/commands')) {
        if (served) return json([]);
        served = true;
        return json([{ id: 'c1', ...command }]);
      }
      return json({ ok: true });
    }) as typeof fetch;
    const bridge = connectGridToBridge({ gridId: 'g', getData: () => [], getColumns: () => [], api, pollIntervalMs: 5 });
    await wait(60);
    bridge.disconnect();
    return posted;
  }

  it('applies set_filter through setFilterModel, keeping other filters', async () => {
    const models: unknown[] = [];
    const api = {
      getColumnState: () => ({ visibleColumns: [], filters: { status: { type: 'text', value: 'open' } } }),
      setFilterModel: (f: unknown) => models.push(f),
    };
    const posted = await run(api, { type: 'set_filter', payload: { columnId: 'dept', value: ['Eng', 'Ops'] } });
    expect(models[0]).toEqual({ status: { type: 'text', value: 'open' }, dept: { type: 'multiSelect', value: ['Eng', 'Ops'] } });
    expect(posted.find((p) => p.url.endsWith('/c1/result'))?.body).toEqual({ result: { ok: true } });
  });

  it('applies set_sort through applyColumnState', async () => {
    const states: unknown[] = [];
    const api = { applyColumnState: (s: unknown) => states.push(s) };
    await run(api, { type: 'set_sort', payload: { sortModel: [{ columnId: 'name', direction: 'desc' }] } });
    expect(states[0]).toEqual({ sortModel: [{ field: 'name', direction: 'desc' }] });
  });

  it('applies every level of set_sort, and reports every level of the grid', async () => {
    const states: unknown[] = [];
    const api = {
      applyColumnState: (s: unknown) => states.push(s),
      getColumnState: () => ({
        visibleColumns: ['dept', 'name'],
        sort: { field: 'dept', direction: 'asc' },
        sortModel: [{ field: 'dept', direction: 'asc' }, { field: 'name', direction: 'desc' }],
      }),
    };
    const levels = [{ columnId: 'dept', direction: 'asc' }, { columnId: 'name', direction: 'desc' }];
    const posted = await run(api, { type: 'set_sort', payload: { sortModel: levels } });
    expect(states[0]).toEqual({ sortModel: [{ field: 'dept', direction: 'asc' }, { field: 'name', direction: 'desc' }] });
    expect((posted.find((p) => p.url.endsWith('/state'))!.body as { sortModel: unknown }).sortModel).toEqual(levels);
  });

  it('refuses a filter or sort on a column the grid does not have', async () => {
    const changes: unknown[] = [];
    const api = {
      getColumnState: () => ({ visibleColumns: ['name'], columnVisibility: { hidden: ['dept'], shown: [] } }),
      setFilterModel: (f: unknown) => changes.push(f),
      applyColumnState: (s: unknown) => changes.push(s),
    };
    const errorOf = (posted: Awaited<ReturnType<typeof run>>) =>
      (posted.find((p) => p.url.endsWith('/c1/result'))!.body as { error?: string }).error;
    expect(errorOf(await run(api, { type: 'set_filter', payload: { columnId: 'nope', value: 'x' } }))).toBe('The grid has no column "nope". Its columns: name, dept');
    expect(errorOf(await run(api, { type: 'set_sort', payload: { sortModel: [{ columnId: 'nope', direction: 'asc' }] } }))).toContain('no column "nope"');
    expect(changes).toEqual([]);
    // A hidden column is still a column of the grid.
    expect(errorOf(await run(api, { type: 'set_filter', payload: { columnId: 'dept', value: 'x' } }))).toBeUndefined();
    expect(changes).toHaveLength(1);
  });

  it('pushes the selected row ids with each state update', async () => {
    const api = { getSelectedRows: () => ['r1', 'r2'] };
    const posted = await run(api, { type: 'clear_filters', payload: {} });
    const state = posted.find((p) => p.url.endsWith('/state'))?.body as { selectedRowIds?: unknown };
    expect(state?.selectedRowIds).toEqual(['r1', 'r2']);
  });

  it('reports a malformed payload instead of passing it to the app', async () => {
    const pages: unknown[] = [];
    const posted = await run({ goToPage: (p: unknown) => pages.push(p) }, { type: 'go_to_page', payload: { page: '2' } });
    expect(pages).toEqual([]);
    const result = posted.find((p) => p.url.endsWith('/c1/result'))?.body as { error?: string };
    expect(result?.error).toContain('go_to_page needs');
  });

  it('reads rows, columns, sort and filters from the api when the app passes only the api', async () => {
    const posted: Array<{ url: string; body: unknown }> = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (init?.body) posted.push({ url: pathOf(url), body: JSON.parse(String(init.body)) });
      return json(pathOf(url).endsWith('/commands') ? [] : { ok: true });
    }) as typeof fetch;
    const api = {
      getDisplayedRows: () => [{ id: 1, name: 'Ada' }],
      getColumnState: () => ({
        visibleColumns: ['id', 'name'],
        sort: { field: 'name', direction: 'desc' as const },
        filters: { name: { type: 'text', value: 'A' } },
      }),
    };
    const bridge = connectGridToBridge({ gridId: 'g', api, pollIntervalMs: 5 });
    await wait(40);
    bridge.disconnect();
    const state = posted.find((p) => p.url.endsWith('/connect'))?.body;
    expect(state).toMatchObject({
      rowCount: 1,
      data: [{ id: 1, name: 'Ada' }],
      columns: [{ columnId: 'id' }, { columnId: 'name' }],
      sortModel: [{ columnId: 'name', direction: 'desc' }],
      filterModel: { name: { type: 'text', value: 'A' } },
    });
  });

  it('still reports a command that disconnected the grid while it ran', async () => {
    let result: { signal?: AbortSignal | null } | undefined;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const u = pathOf(url);
      if (u.endsWith('/result')) { await wait(10); result = { signal: init?.signal }; }
      return json(u.endsWith('/commands') && !result ? [{ id: 'c1', type: 'update_cell', payload: { rowIndex: 0, columnId: 'a', value: 1 } }] : { ok: true });
    }) as typeof fetch;
    // An app that reconnects whenever its data changes.
    const bridge = connectGridToBridge({ gridId: 'g', getData: () => [{ a: 0 }], getColumns: () => [{ columnId: 'a' }], pollIntervalMs: 5, onCellUpdate: () => bridge.disconnect() });
    await wait(60);
    expect(result).toBeDefined();
    expect(result?.signal?.aborted ?? false).toBe(false);
  });
});

describe('connectGridToBridge update_cell', () => {
  interface Row { id: string; name: string; salary: number }

  /** A grid that shows its source rows sorted by name, as an IOGridApi reports it. */
  function sortedGrid() {
    const source: Row[] = [{ id: 'z', name: 'Zoe', salary: 1 }, { id: 'a', name: 'Adam', salary: 2 }];
    const api = {
      getDisplayedRows: () => [...source].sort((x, y) => x.name.localeCompare(y.name)),
      getColumnState: () => ({ visibleColumns: ['name', 'salary'] }),
      getCellValue: (rowId: string | number, columnId: string) => source.find((r) => r.id === rowId)?.[columnId as keyof Row],
      setCellValue: (rowId: string | number, columnId: string, value: unknown) => {
        // Like a numeric column: text that isn't a number is dropped.
        if (columnId === 'salary' && Number.isNaN(Number(value))) return;
        const row = source.find((r) => r.id === rowId);
        if (row) Object.assign(row, { [columnId]: columnId === 'salary' ? Number(value) : value });
      },
    };
    return { source, api };
  }

  async function update(options: Partial<ConnectGridOptions<Row>>, payload: Record<string, unknown>) {
    let served = false;
    let report: { result?: Record<string, unknown>; error?: string } | undefined;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const path = pathOf(url);
      if (path.endsWith('/result')) report = JSON.parse(String(init?.body));
      if (!path.endsWith('/commands') || served) return json(path.endsWith('/commands') ? [] : { ok: true });
      served = true;
      return json([{ id: 'c1', type: 'update_cell', payload }]);
    }) as typeof fetch;
    const bridge = connectGridToBridge({ gridId: 'g', pollIntervalMs: 5, ...options });
    await wait(120);
    bridge.disconnect();
    return report;
  }

  it('writes to the row that is displayed at rowIndex, not to the one at that index in the data', async () => {
    const { source, api } = sortedGrid();
    const report = await update({ api, getRowId: (row) => row.id }, { rowIndex: 0, columnId: 'salary', value: '999' });
    expect(source).toEqual([{ id: 'z', name: 'Zoe', salary: 1 }, { id: 'a', name: 'Adam', salary: 999 }]);
    expect(report).toEqual({ result: { ok: true, rowIndex: 0, rowId: 'a', columnId: 'salary', value: 999 } });
  });

  it('hands the displayed row to onCellUpdate', async () => {
    const { api } = sortedGrid();
    const updates: unknown[] = [];
    await update({ api, onCellUpdate: (...args) => updates.push(args) }, { rowIndex: 0, columnId: 'salary', value: 5 });
    expect(updates).toEqual([[0, 'salary', 5, { id: 'a', name: 'Adam', salary: 2 }]]);
  });

  it('refuses a row or column the grid does not have', async () => {
    const { source, api } = sortedGrid();
    const before = structuredClone(source);
    const getRowId = (row: Row) => row.id;
    expect((await update({ api, getRowId }, { rowIndex: 500, columnId: 'salary', value: 5 }))?.error).toBe('The grid has no row 500. It displays 2 row(s), counted from 0');
    expect((await update({ api, getRowId }, { rowIndex: 0, columnId: 'nope', value: 5 }))?.error).toContain('no column "nope"');
    expect(source).toEqual(before);
  });

  it('says so when the column did not take the value', async () => {
    const { api } = sortedGrid();
    const report = await update({ api, getRowId: (row) => row.id }, { rowIndex: 0, columnId: 'salary', value: 'abc' });
    expect(report?.result?.value).toBe(2);
    expect(report?.result?.note).toContain('still holds its old value');
  });

  it('says what is missing when it cannot write', async () => {
    const { api } = sortedGrid();
    expect((await update({ api }, { rowIndex: 0, columnId: 'salary', value: 5 }))?.error).toContain('needs getRowId');
  });
});

describe('connectGridToBridge problems', () => {
  const realWarn = console.warn;
  let warnings: string[] = [];

  beforeEach(() => {
    warnings = [];
    console.warn = (...args: unknown[]) => warnings.push(args.join(' '));
  });

  afterEach(() => {
    console.warn = realWarn;
  });

  async function firstState(getData: () => unknown[], respond: () => Response = () => json({ ok: true })) {
    let body: string | undefined;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (pathOf(url).endsWith('/connect')) body = String(init?.body);
      return pathOf(url).endsWith('/commands') ? json([]) : respond();
    }) as typeof fetch;
    const bridge = connectGridToBridge({ gridId: 'g', getData, pollIntervalMs: 5 });
    await wait(40);
    bridge.disconnect();
    return body;
  }

  it('sends BigInt values as text', async () => {
    const body = await firstState(() => [{ id: 1, big: BigInt('9007199254740993') }]);
    expect(JSON.parse(body ?? '').data).toEqual([{ id: 1, big: '9007199254740993' }]);
    expect(warnings).toEqual([]);
  });

  it('leaves out rows that make the state too large, and warns once', async () => {
    const body = await firstState(() => Array.from({ length: 100 }, (_, id) => ({ id, text: 'x'.repeat(200_000) })));
    const state = JSON.parse(body ?? '');
    expect(state.rowCount).toBe(100);
    expect(state.data).toHaveLength(12);
    expect(warnings).toEqual(['[ogrid-mcp] Grid "g": its rows are too large to send, so the editor sees 12 of 100.']);
  });

  it('warns when the state cannot be sent or is refused, and stays quiet when no bridge runs', async () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(await firstState(() => [circular])).toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("its state can't be sent to the MCP bridge");

    warnings = [];
    await firstState(() => [], () => new Response(JSON.stringify({ error: 'another page is connected' }), { status: 409 }));
    expect(warnings).toEqual(['[ogrid-mcp] Grid "g": the MCP bridge refused it: another page is connected']);

    warnings = [];
    await firstState(() => [], () => { throw new TypeError('Failed to fetch'); });
    expect(warnings).toEqual([]);
  });
});
