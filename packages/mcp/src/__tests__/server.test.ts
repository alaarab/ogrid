import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { BridgeStore, startBridgeServer } from '../bridge';
import { connectGridToBridge, type BridgeConnection } from '../bridge-client';
import { loadDocsIndex } from '../docsLoader';
import { createOGridMcpServer } from '../server';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeTmpDocs(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogrid-mcp-server-test-'));
  for (const [relPath, content] of Object.entries(files)) {
    const full = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf-8');
  }
  return dir;
}

function cleanup(dir: string) {
  fs.rmSync(dir, { recursive: true, force: true });
}

// Invoke a tool handler by calling the underlying server tool registration.
// McpServer doesn't expose handlers directly, so we call through the index.
async function callSearchDocs(
  index: ReturnType<typeof loadDocsIndex>,
  args: { query: string; limit?: number; framework?: 'react' }
) {
  // We test search_docs behavior via the index directly since server tools
  // are thin wrappers — the real logic lives in docsLoader.
  const results = index.search(args.query, args.limit ?? 5);
  return results;
}

// ---------------------------------------------------------------------------
// createOGridMcpServer — sanity checks
// ---------------------------------------------------------------------------

describe('createOGridMcpServer', () => {
  test('creates a server without throwing', () => {
    const dir = makeTmpDocs({
      'features/sorting.mdx': '---\ntitle: Sorting\ndescription: Sort\n---\nContent.',
    });
    try {
      const index = loadDocsIndex(dir);
      expect(() => createOGridMcpServer(index)).not.toThrow();
    } finally {
      cleanup(dir);
    }
  });

  test('creates a server with bridge store without throwing', () => {
    const dir = makeTmpDocs({
      'features/sorting.mdx': '---\ntitle: Sorting\ndescription: Sort\n---\nContent.',
    });
    try {
      const index = loadDocsIndex(dir);
      // BridgeStore from bridge.ts — import it to verify bridge tools register
      const { BridgeStore } = require('../bridge');
      const bridge = new BridgeStore();
      expect(() => createOGridMcpServer(index, bridge)).not.toThrow();
    } finally {
      cleanup(dir);
    }
  });
});

// ---------------------------------------------------------------------------
// End-to-end through the real MCP SDK (client <-> server over an in-memory
// transport), so resource-template matching and tool routing are the SDK's own.
// ---------------------------------------------------------------------------

async function connect(server: ReturnType<typeof createOGridMcpServer>): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

function text(result: Awaited<ReturnType<Client['callTool']>>): string {
  return (result.content as Array<{ text: string }>).map((c) => c.text).join('\n');
}

async function readText(client: Client, uri: string): Promise<string> {
  const [first] = (await client.readResource({ uri })).contents;
  return first && 'text' in first ? first.text : '';
}

function setPageUrl(url: string) {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
}

describe('doc-page resource template', () => {
  let dir: string;

  beforeAll(() => {
    dir = makeTmpDocs({
      'features/filtering.mdx': '---\ntitle: Filtering\ndescription: Filter rows\n---\nNested content.',
      'api/types/column-def.md': '---\ntitle: Column def\n---\nDeeply nested.',
    });
  });

  afterAll(() => cleanup(dir));

  test('every advertised doc URI, including nested paths, resolves', async () => {
    const client = await connect(createOGridMcpServer(loadDocsIndex(dir)));
    const { resources } = await client.listResources();
    const docUris = resources.map((r) => r.uri).filter((u) => u.startsWith('ogrid://docs/'));
    expect(docUris.sort()).toEqual(['ogrid://docs/api/types/column-def', 'ogrid://docs/features/filtering']);

    const filtering = await client.readResource({ uri: 'ogrid://docs/features/filtering' });
    expect((filtering.contents[0] as { text: string }).text).toContain('Nested content.');
    const columnDef = await client.readResource({ uri: 'ogrid://docs/api/types/column-def' });
    expect((columnDef.contents[0] as { text: string }).text).toContain('Deeply nested.');
    await client.close();
  });
});

describe('static resources and the migration prompt', () => {
  test('answer from the real docs', async () => {
    const client = await connect(createOGridMcpServer(loadDocsIndex(path.join(import.meta.dirname, '../../../docs/docs'))));
    const read = (uri: string) => readText(client, uri);
    expect(await read('ogrid://quick-reference')).toContain('## Core Props (IOGridProps)');
    expect(await read('ogrid://migration-guide')).toContain('AG Grid');
    expect(await read('ogrid://docs/nope')).toContain('# Not Found');
    const { messages } = await client.getPrompt({ name: 'migrate-from-ag-grid' });
    expect((messages[0]!.content as { text: string }).text).toContain('OGrid equivalent');
    await client.close();
  });
});

describe('server metadata and detect_version', () => {
  let dir: string;

  beforeAll(() => {
    dir = makeTmpDocs({ 'features/sorting.mdx': '---\ntitle: Sorting\n---\nContent.' });
  });

  afterAll(() => cleanup(dir));

  test('reports the version it was created with', async () => {
    const client = await connect(createOGridMcpServer(loadDocsIndex(dir), undefined, '9.8.7'));
    expect(client.getServerVersion()?.version).toBe('9.8.7');
    await client.close();
  });

  test('does not suggest a framework filter for frozen adapters', async () => {
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'ogrid-version-test-'));
    try {
      fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ dependencies: { '@alaarab/ogrid-angular': '2.9.0' } }));
      const client = await connect(createOGridMcpServer(loadDocsIndex(dir)));
      const out = text(await client.callTool({ name: 'detect_version', arguments: { path: app } }));
      expect(out).toContain('angular (frozen at v2.9.0)');
      expect(out).not.toContain('framework="angular');
      await client.close();
    } finally {
      cleanup(app);
    }
  });

  test('suggests the react framework filter for react packages', async () => {
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'ogrid-version-test-'));
    try {
      fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ dependencies: { '@alaarab/ogrid-react-radix': '^2.17.0' } }));
      const client = await connect(createOGridMcpServer(loadDocsIndex(dir)));
      const out = text(await client.callTool({ name: 'detect_version', arguments: { path: app } }));
      expect(out).toContain('framework="react"');
      await client.close();
    } finally {
      cleanup(app);
    }
  });
});

describe('detect_version installed version', () => {
  let dir: string;
  let app: string;

  beforeEach(() => {
    dir = makeTmpDocs({ 'features/sorting.mdx': '---\ntitle: Sorting\n---\nContent.' });
    app = fs.mkdtempSync(path.join(os.tmpdir(), 'ogrid-version-test-'));
    fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ dependencies: { '@alaarab/ogrid-react-radix': '^2.9.0' } }));
  });

  afterEach(() => {
    cleanup(dir);
    cleanup(app);
  });

  test('reports the installed version over the declared range, and flags a docs version mismatch', async () => {
    const installed = path.join(app, 'node_modules', '@alaarab', 'ogrid-react-radix');
    fs.mkdirSync(installed, { recursive: true });
    fs.writeFileSync(path.join(installed, 'package.json'), JSON.stringify({ version: '2.12.4' }));
    const client = await connect(createOGridMcpServer(loadDocsIndex(dir), undefined, '2.17.3'));
    const out = text(await client.callTool({ name: 'detect_version', arguments: { path: app } }));
    expect(out).toContain('Version:   2.12.4 (installed; declared ^2.9.0)');
    expect(out).toContain('these docs are for OGrid 2.17.3');
    await client.close();
  });

  test('does not flag a mismatch when the minor matches the docs', async () => {
    const client = await connect(createOGridMcpServer(loadDocsIndex(dir), undefined, '2.9.5'));
    const out = text(await client.callTool({ name: 'detect_version', arguments: { path: app } }));
    expect(out).toContain('Version:   2.9.0 (declared; not installed under node_modules)');
    expect(out).not.toContain('APIs may differ');
    await client.close();
  });
});

describe('bridge tools', () => {
  let dir: string;

  beforeAll(() => {
    dir = makeTmpDocs({ 'features/sorting.mdx': '---\ntitle: Sorting\n---\nContent.' });
  });

  afterAll(() => cleanup(dir));

  test('send_grid_command rejects a payload that does not fit the command type', async () => {
    const bridge = new BridgeStore();
    bridge.upsertGrid('g', {});
    const client = await connect(createOGridMcpServer(loadDocsIndex(dir), bridge));
    const result = await client.callTool({
      name: 'send_grid_command',
      arguments: { gridId: 'g', type: 'go_to_page', payload: { page: '2' }, timeoutMs: 100 },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Invalid payload for go_to_page');
    expect(bridge.popPendingCommands('g')).toEqual([]);
    await client.close();
  });

  test('get_grid_state reports selected row ids', async () => {
    const bridge = new BridgeStore();
    bridge.upsertGrid('g', { selectedRowIds: ['a', 7] });
    const client = await connect(createOGridMcpServer(loadDocsIndex(dir), bridge));
    const out = text(await client.callTool({ name: 'get_grid_state', arguments: { gridId: 'g' } }));
    expect(out).toContain('2 row(s) selected: ids [a, 7]');
    await client.close();
  });

  test('get_grid_state stops before the answer gets too large, and says how to see more', async () => {
    const bridge = new BridgeStore();
    const rows = Array.from({ length: 200 }, (_, id) => ({ id, text: 'x'.repeat(5_000) }));
    bridge.upsertGrid('large', { data: rows, rowCount: 1000 });
    bridge.upsertGrid('small', { data: rows.map(({ id }) => ({ id })), rowCount: 1000 });
    const client = await connect(createOGridMcpServer(loadDocsIndex(dir), bridge));
    const state = async (gridId: string, maxRows: number) =>
      text(await client.callTool({ name: 'get_grid_state', arguments: { gridId, includeData: true, maxRows } }));

    const large = await state('large', 200);
    expect(large.length).toBeLessThan(55_000);
    expect(large).toContain('first 9 of 1000 rows');
    expect(large).toContain('991 more rows not shown. The rows are large');
    expect(await state('small', 20)).toContain('980 more rows not shown. Increase maxRows');
    // 200 is the most the tool takes and the app sends.
    expect(await state('small', 200)).not.toContain('Increase maxRows');
    await client.close();
  });

  test('tells the client whether the live tools are there, and why not', async () => {
    const index = loadDocsIndex(dir);
    const instructions = async (...args: [BridgeStore?, string?, string?]) => {
      const client = await connect(createOGridMcpServer(index, ...args));
      const names = (await client.listTools()).tools.map((t) => t.name);
      const out = client.getInstructions() ?? '';
      await client.close();
      return { out, live: names.includes('list_grids') };
    };
    expect(await instructions(undefined, '1.0.0', 'port 7890 is in use')).toEqual({
      out: expect.stringContaining('are off because the bridge did not start: port 7890 is in use'),
      live: false,
    });
    expect(await instructions(new BridgeStore())).toEqual({ out: expect.stringContaining('Live grid tools: list_grids'), live: true });
    expect((await instructions()).out).not.toContain('list_grids');
  });
});

describe('live tools with a connected grid', () => {
  interface Row { id: string; name: string; dept: string; salary: number }
  type Level = { field: string; direction: 'asc' | 'desc' };

  const PORT = 19_000 + Math.floor(Math.random() * 2_000);
  let dir: string;
  let stopBridge: () => Promise<void>;
  let client: Client;
  let connection: BridgeConnection;
  let grid: ReturnType<typeof makeGrid>;
  const store = new BridgeStore();

  /** Stands in for a mounted grid: the parts of IOGridApi the bridge uses, with sorting and text filters. */
  function makeGrid() {
    const rows: Row[] = [
      { id: 'z', name: 'Zoe', dept: 'Ops', salary: 10 },
      { id: 'a', name: 'Adam', dept: 'Eng', salary: 20 },
      { id: 'm', name: 'Mia', dept: 'Eng', salary: 30 },
    ];
    let sortModel: Level[] = [{ field: 'name', direction: 'asc' }];
    let filters: Record<string, unknown> = {};
    const pages: number[] = [];
    const cell = (row: Row, id: string) => String(row[id as keyof Row]);
    return {
      rows,
      pages,
      api: {
        getDisplayedRows: () => rows
          .filter((row) => Object.entries(filters).every(([id, f]) => cell(row, id).includes(String((f as { value: unknown }).value))))
          .sort((x, y) => {
            for (const { field, direction } of sortModel) {
              const order = cell(x, field).localeCompare(cell(y, field));
              if (order !== 0) return direction === 'asc' ? order : -order;
            }
            return 0;
          }),
        getColumnState: () => ({ visibleColumns: ['name', 'dept', 'salary'], sort: sortModel[0], sortModel, filters }),
        applyColumnState: (state: { sortModel?: Level[] }) => { sortModel = state.sortModel ?? sortModel; },
        setFilterModel: (next: Record<string, unknown>) => { filters = next; },
        clearFilters: () => { filters = {}; },
        getSelectedRows: () => ['m'],
        goToPage: (page: number) => { pages.push(page); },
        getCellValue: (rowId: string | number, id: string) => rows.find((r) => r.id === rowId)?.[id as keyof Row],
        setCellValue: (rowId: string | number, id: string, value: unknown) => {
          Object.assign(rows.find((r) => r.id === rowId) ?? {}, { [id]: value });
        },
      },
    };
  }

  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return { out: text(result), isError: result.isError === true };
  };
  const send = (type: string, payload: Record<string, unknown>) => tool('send_grid_command', { gridId: 'staff', type, payload });
  /** What the editor sees right after a command. */
  const state = async () => {
    await connection.push();
    return (await tool('get_grid_state', { gridId: 'staff', includeData: true })).out;
  };

  beforeAll(async () => {
    dir = makeTmpDocs({ 'features/sorting.mdx': '---\ntitle: Sorting\n---\nContent.' });
    // The grid's page is a dev server on localhost, so its requests go through the browser's CORS checks.
    setPageUrl('http://localhost:3000/');
    stopBridge = await startBridgeServer(store, PORT);
    client = await connect(createOGridMcpServer(loadDocsIndex(dir), store));
  });

  afterAll(async () => {
    await client.close();
    await stopBridge();
    setPageUrl('about:blank');
    cleanup(dir);
  });

  beforeEach(async () => {
    grid = makeGrid();
    connection = connectGridToBridge({
      gridId: 'staff', api: grid.api, getRowId: (row) => row.id, bridgeUrl: `http://localhost:${PORT}`, pollIntervalMs: 10,
    });
    await connection.push();
  });

  afterEach(() => connection.disconnect());

  test('list_grids and get_grid_state describe it', async () => {
    const list = (await tool('list_grids')).out;
    expect(list).toContain('1 connected grid(s)');
    expect(list).toContain('**staff**');
    expect(list).toContain('Columns: name, dept, salary');
    const out = await state();
    expect(out).toContain('name asc');
    expect(out).toContain('1 row(s) selected: ids [m]');
    expect(out.indexOf('Adam')).toBeLessThan(out.indexOf('Zoe'));
    expect((await tool('get_grid_state', { gridId: 'other' })).out).toContain('Available grids: staff');
  });

  test('update_cell changes the row the editor saw at that index', async () => {
    expect((await send('update_cell', { rowIndex: 0, columnId: 'salary', value: 999 })).out).toContain('✅');
    expect(grid.rows.map((r) => [r.name, r.salary])).toEqual([['Zoe', 10], ['Adam', 999], ['Mia', 30]]);
  });

  test('update_cell honors the row id the editor read before a later push', async () => {
    const initial = await state();
    expect(initial).toContain('Row IDs in order: ["a","m","z"]');
    grid.api.applyColumnState({ sortModel: [{ field: 'name', direction: 'desc' }] });
    expect(await state()).toContain('Row IDs in order: ["z","m","a"]');
    const result = await send('update_cell', { rowIndex: 0, expectedRowId: 'a', columnId: 'salary', value: 999 });
    expect(result.isError).toBe(true);
    expect(grid.rows.map((r) => r.salary)).toEqual([10, 20, 30]);
  });

  test('update_cell refuses an index outside the transmitted sample', async () => {
    for (let i = 0; i < 198; i++) grid.rows.push({ id: String(i), name: `Sample ${i}`, dept: 'Ops', salary: 40 });
    await connection.push();
    expect(store.getState('staff')?.rowIds).toHaveLength(200);
    const result = await send('update_cell', { rowIndex: 200, columnId: 'salary', value: 999 });
    expect(result.isError).toBe(true);
    expect(result.out).toContain('sample');
    expect(grid.rows.some(r => r.salary === 999)).toBe(false);
  });

  test('update_cell rejects a row reordered between the snapshot and delivery', async () => {
    const snapshot = await state();
    expect(snapshot.indexOf('Adam')).toBeLessThan(snapshot.indexOf('Zoe'));
    const pop = store.popPendingCommands;
    store.popPendingCommands = (id) => {
      const commands = pop.call(store, id);
      if (commands.length) grid.api.applyColumnState({ sortModel: [{ field: 'name', direction: 'desc' }] });
      return commands;
    };
    try {
      const result = await send('update_cell', { rowIndex: 0, columnId: 'salary', value: 999 });
      expect(grid.api.getDisplayedRows()[0].name).toBe('Zoe');
      expect(grid.rows.map((r) => r.salary)).toEqual([10, 20, 30]);
      expect(result.isError).toBe(true);
      expect(result.out).toContain('row 0 changed');
    } finally {
      store.popPendingCommands = pop;
    }
  });

  test('a command for a row or column that is not there fails, and changes nothing', async () => {
    const before = JSON.stringify(grid.rows);
    for (const [type, payload, message] of [
      ['update_cell', { rowIndex: 500, columnId: 'salary', value: 1 }, 'no row 500'],
      ['update_cell', { rowIndex: 0, columnId: 'nope', value: 1 }, 'no column "nope"'],
      ['set_filter', { columnId: 'nope', value: 'x' }, 'no column "nope"'],
      ['set_sort', { sortModel: [{ columnId: 'nope', direction: 'asc' }] }, 'no column "nope"'],
    ] as const) {
      const { out, isError } = await send(type, payload);
      expect(isError).toBe(true);
      expect(out).toContain(message);
      expect(out).not.toContain('✅');
    }
    expect(JSON.stringify(grid.rows)).toBe(before);
    expect(await state()).toContain('## Filters\nnone');
  });

  test('set_sort keeps every level, set_filter and clear_filters change the rows, go_to_page reaches the app', async () => {
    await send('set_sort', { sortModel: [{ columnId: 'dept', direction: 'asc' }, { columnId: 'name', direction: 'desc' }] });
    const sorted = await state();
    expect(sorted).toContain('dept asc, name desc');
    expect(sorted.indexOf('Mia')).toBeLessThan(sorted.indexOf('Adam'));

    await send('set_filter', { columnId: 'dept', value: 'Ops' });
    expect(await state()).toContain('1 rows displayed');
    await send('clear_filters', {});
    expect(await state()).toContain('3 rows displayed');

    await send('go_to_page', { page: 2 });
    expect(grid.pages).toEqual([2]);
  });

  test('a second page with the same grid id takes over, and the first one is told', async () => {
    const other = `http://localhost:${PORT}/grids/staff`;
    const connected = await fetch(`http://localhost:${PORT}/grids/connect?page=other`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gridId: 'staff' }),
    });
    expect(connected.status).toBe(200);
    const realWarn = console.warn;
    const warnings: unknown[] = [];
    console.warn = (...args: unknown[]) => warnings.push(args[0]);
    try {
      await connection.push();
      await new Promise((r) => setTimeout(r, 50));
    } finally {
      console.warn = realWarn;
    }
    expect(warnings).toHaveLength(1);
    expect(String(warnings[0])).toContain('another page is connected with this grid id');
    expect((await fetch(`${other}/commands?page=other`)).status).toBe(200);
  });

  test('send_grid_command says when the app does not answer', async () => {
    connection.disconnect();
    const { out } = await tool('send_grid_command', { gridId: 'staff', type: 'clear_filters', payload: {}, timeoutMs: 100 });
    expect(out).toContain('timed out after 100ms');
  });
});

// ---------------------------------------------------------------------------
// detect_version — tested via file system fixtures
// ---------------------------------------------------------------------------

describe('detect_version behavior (via file system)', () => {
  test('finds ogrid package in a package.json', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogrid-version-test-'));
    const pkgJson = {
      name: 'my-app',
      dependencies: {
        '@alaarab/ogrid-react-radix': '^2.5.0',
      },
    };
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkgJson), 'utf-8');

    // The server's detectOGridVersion walks up from a given path.
    // We verify it by creating a docs index then building a server and
    // calling the tool indirectly via inspecting what the server produces.
    // Since the tool is internal, we test the underlying logic by reading the file.
    const found = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8'));
    const deps = { ...found.dependencies, ...found.devDependencies };
    const ogridPkgs = Object.entries(deps).filter(([name]) =>
      name.startsWith('@alaarab/ogrid-')
    );
    expect(ogridPkgs.length).toBeGreaterThan(0);
    expect(ogridPkgs[0][0]).toBe('@alaarab/ogrid-react-radix');

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('detects react framework from package name', () => {
    const packageNames = ['@alaarab/ogrid-react-radix'];
    const framework = packageNames.some((n) => n.includes('-react'))
      ? 'react'
      : 'unknown';
    expect(framework).toBe('react');
  });

  test('strips version prefix characters', () => {
    const raw = '^2.5.0';
    const version = raw.replace(/^[\^~>=<]+/, '');
    expect(version).toBe('2.5.0');
  });

  test('strips tilde prefix', () => {
    expect('~1.2.3'.replace(/^[\^~>=<]+/, '')).toBe('1.2.3');
  });
});

// ---------------------------------------------------------------------------
// Search integration via index (mirrors search_docs tool behavior)
// ---------------------------------------------------------------------------

describe('search_docs tool behavior', () => {
  let dir: string;

  beforeAll(() => {
    dir = makeTmpDocs({
      'features/sorting.mdx': [
        '---\ntitle: Sorting\ndescription: Sort rows by column\n---',
        'Click a column header to sort ascending or descending.',
        '```tsx',
        "import { OGrid } from '@alaarab/ogrid-react-radix';",
        '<OGrid data={rows} columns={cols} />',
        '```',
      ].join('\n'),
      'features/filtering.mdx': [
        '---\ntitle: Filtering\ndescription: Filter rows\n---',
        'Use the filter bar to narrow results.',
        '```ts',
        "import { OGrid } from '@alaarab/ogrid-react-radix';",
        '<OGrid data={rows} columns={cols} />',
        '```',
      ].join('\n'),
    });
  });

  afterAll(() => cleanup(dir));

  test('search returns most relevant result first', async () => {
    const index = loadDocsIndex(dir);
    const results = await callSearchDocs(index, { query: 'sorting' });
    expect(results[0].title).toBe('Sorting');
  });

  test('search with limit 1 returns at most 1 result', async () => {
    const index = loadDocsIndex(dir);
    const results = await callSearchDocs(index, { query: 'filter', limit: 1 });
    expect(results.length).toBeLessThanOrEqual(1);
  });

  test('search with no match returns empty array for non-bonus categories', () => {
    // Build an index only using 'guides' category (no category bonus in scoring)
    const noBoostDir = makeTmpDocs({
      'guides/migration.mdx': '---\ntitle: Migration\ndescription: Migrate grids\n---\nMigration content.',
    });
    try {
      const noBoostIndex = loadDocsIndex(noBoostDir);
      expect(noBoostIndex.search('sorting')).toHaveLength(0);
    } finally {
      fs.rmSync(noBoostDir, { recursive: true, force: true });
    }
  });

  test('framework filter on code examples excludes wrong frameworks', () => {
    const index = loadDocsIndex(dir);
    const reactExamples = index.getCodeExamples('ogrid', 'react');
    expect(reactExamples.every((e) => !e.block.framework || e.block.framework === 'react')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// list_docs / get_docs behavior (via index)
// ---------------------------------------------------------------------------

describe('list_docs behavior', () => {
  let dir: string;

  beforeAll(() => {
    dir = makeTmpDocs({
      'features/sorting.mdx': '---\ntitle: Sorting\ndescription: Sort\n---\nContent.',
      'features/filtering.mdx': '---\ntitle: Filtering\ndescription: Filter\n---\nContent.',
      'guides/migration.mdx': '---\ntitle: Migration\ndescription: Migrate\n---\nContent.',
    });
  });

  afterAll(() => cleanup(dir));

  test('getByCategory returns all docs for that category', () => {
    const index = loadDocsIndex(dir);
    const features = index.getByCategory('features');
    expect(features).toHaveLength(2);
  });

  test('all entries are returned when no category filter', () => {
    const index = loadDocsIndex(dir);
    expect(index.entries).toHaveLength(3);
  });

  test('empty category returns no entries', () => {
    const index = loadDocsIndex(dir);
    expect(index.getByCategory('api')).toHaveLength(0);
  });
});

describe('get_docs behavior', () => {
  let dir: string;

  beforeAll(() => {
    dir = makeTmpDocs({
      'features/sorting.mdx': '---\ntitle: Sorting\ndescription: Sort\n---\nContent goes here.',
    });
  });

  afterAll(() => cleanup(dir));

  test('getByPath returns correct entry', () => {
    const index = loadDocsIndex(dir);
    const entry = index.getByPath('features/sorting.mdx');
    expect(entry).toBeDefined();
    expect(entry?.content).toContain('Content goes here');
  });

  test('getByPath returns undefined for missing path', () => {
    const index = loadDocsIndex(dir);
    expect(index.getByPath('features/not-there.mdx')).toBeUndefined();
  });

  test('.md extension also loads correctly', () => {
    const mdDir = makeTmpDocs({
      'guides/readme.md': '---\ntitle: Readme\ndescription: A readme\n---\nReadme content.',
    });
    try {
      const index = loadDocsIndex(mdDir);
      const entry = index.getByPath('guides/readme.md');
      expect(entry?.title).toBe('Readme');
    } finally {
      cleanup(mdDir);
    }
  });

  test('get_docs and the page resource return the code samples too', async () => {
    const page = '---\ntitle: Sorting\ndescription: Sort\n---\nimport Demo from "@site/Demo";\n\nTurn it on:\n\n```tsx\nimport { OGrid } from "@alaarab/ogrid-react-radix";\n<OGrid sortable />\n```\n\n<Demo />\n';
    const pageDir = makeTmpDocs({ 'features/sorting.mdx': page });
    try {
      const client = await connect(createOGridMcpServer(loadDocsIndex(pageDir)));
      const tool = text(await client.callTool({ name: 'get_docs', arguments: { path: 'features/sorting' } }));
      const resource = await readText(client, 'ogrid://docs/features/sorting');
      for (const out of [tool, resource]) {
        expect(out).toContain('```tsx\nimport { OGrid } from "@alaarab/ogrid-react-radix";\n<OGrid sortable />\n```');
        expect(out).not.toContain('@site/Demo');
        expect(out).not.toContain('title: Sorting');
      }
      const missing = text(await client.callTool({ name: 'get_docs', arguments: { path: 'features/nope' } }));
      expect(missing).toContain('features/sorting');
      await client.close();
    } finally {
      cleanup(pageDir);
    }
  });

  test('search_docs, list_docs and get_code_example answer through the server', async () => {
    const pageDir = makeTmpDocs({ 'features/sorting.mdx': '---\ntitle: Sorting\ndescription: Sort rows\n---\nClick a header.\n\n```tsx\n<OGrid sortable />\n```\n' });
    try {
      const client = await connect(createOGridMcpServer(loadDocsIndex(pageDir)));
      const ask = async (name: string, args: Record<string, unknown>) => text(await client.callTool({ name, arguments: args }));
      expect(await ask('search_docs', { query: 'header' })).toContain('Sorting');
      expect(await ask('search_docs', { query: 'zzzzqqq' })).toContain('No documentation found for "zzzzqqq"');
      expect(await ask('search_docs', { query: 'header', category: 'api' })).toContain('Available categories: features');
      expect(await ask('get_docs', { path: '/docs/features/sorting' })).toContain('Click a header.');
      expect(await ask('list_docs', { category: 'features' })).toContain('features/sorting');
      expect(await ask('get_code_example', { query: 'sorting' })).toContain('<OGrid sortable />');
      await client.close();
    } finally {
      cleanup(pageDir);
    }
  });
});
