/**
 * OGrid Live Testing Bridge
 *
 * An HTTP server (default port 7890) that running OGrid instances connect to.
 * The MCP server holds a BridgeStore in-process and queries it directly when
 * tools like list_grids / get_grid_state / send_grid_command are invoked.
 *
 * Protocol (used by bridge-client.ts in the browser):
 *   POST   /grids/connect                -  register / heartbeat
 *   PUT    /grids/:id/state              -  push current grid state
 *   GET    /grids/:id/commands           -  poll for pending commands
 *   POST   /grids/:id/commands/:cmdId/result   -  post command result
 * The first three take `?page=<id>`, which tells pages apart that connect with the same grid id.
 *
 * Internal (used by MCP tools via BridgeStore directly):
 *   bridgeStore.listGrids()
 *   bridgeStore.getState(gridId)
 *   bridgeStore.enqueueCommand(gridId, cmd)
 *   bridgeStore.waitForResult(cmdId, timeoutMs)
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface GridColumnInfo {
  columnId: string;
  headerName?: string;
  type?: string;
}

export interface GridStateSnapshot {
  gridId: string;
  connectedAt: number;
  lastSeen: number;
  rowCount: number;
  totalCount: number;
  page: number;
  pageSize: number;
  pageCount: number;
  data: unknown[];
  /** Stable ids in the same order as the displayed data, when supplied by the grid. */
  rowIds?: Array<string | number>;
  columns: GridColumnInfo[];
  sortModel: Array<{ columnId: string; direction: 'asc' | 'desc' }>;
  filterModel: Record<string, unknown>;
  selectedRowIndices: number[];
  /** Selected row ids, as returned by IOGridApi.getSelectedRows(). */
  selectedRowIds: Array<string | number>;
}

export type GridCommandType =
  | 'update_cell'
  | 'set_filter'
  | 'clear_filters'
  | 'set_sort'
  | 'go_to_page';

export interface GridCommand {
  id: string;
  type: GridCommandType;
  payload: Record<string, unknown>;
  createdAt: number;
  /** Epoch milliseconds, once a caller starts waiting for this command. */
  expiresAt?: number;
  status: 'pending' | 'completed' | 'error';
  result?: unknown;
  error?: string;
}

// ---------------------------------------------------------------------------
// BridgeStore  -  in-process state, shared between HTTP handler and MCP tools
// ---------------------------------------------------------------------------

/** Grids not heard from for this long are forgotten (with their queues). */
const GRID_TTL_MS = 10 * 60_000;
/** Commands and results older than this are dropped. */
const COMMAND_TTL_MS = 5 * 60_000;
/** Another page with the same grid id takes over once the connected one has been quiet for this long. */
const PAGE_TTL_MS = 10_000;

export class BridgeStore {
  private readonly grids = new Map<string, GridStateSnapshot>();
  private readonly commandQueues = new Map<string, GridCommand[]>();
  private readonly commandResults = new Map<string, GridCommand>();
  /** The page that serves each grid id. */
  private readonly pages = new Map<string, { page: string; lastSeen: number }>();
  private cmdSeq = 0;

  /** Drop stale grids, commands and results so a long-running bridge doesn't grow without bound. */
  prune(now = Date.now()): void {
    for (const [id, grid] of this.grids) {
      if (now - grid.lastSeen > GRID_TTL_MS) {
        this.grids.delete(id);
        this.commandQueues.delete(id);
        this.pages.delete(id);
      }
    }
    for (const [id, queue] of this.commandQueues) {
      const live = queue.filter((c) => now - c.createdAt <= COMMAND_TTL_MS);
      if (live.length !== queue.length) this.commandQueues.set(id, live);
    }
    for (const [id, cmd] of this.commandResults) {
      if (now - cmd.createdAt > COMMAND_TTL_MS) this.commandResults.delete(id);
    }
  }

  // ---- Called by HTTP handler ----

  /**
   * Whether `page` may push state and take commands for a grid id. One page has
   * each id: the last one to connect, so a reload or a new tab gets it at once.
   * Without this, two tabs with the same grid would each take half of the commands.
   */
  claimGrid(gridId: string, page: string, connecting = false, now = Date.now()): boolean {
    const current = this.pages.get(gridId);
    if (current && current.page !== page && !connecting && now - current.lastSeen <= PAGE_TTL_MS) return false;
    if (current && current.page !== page) {
      // The queue and snapshot belong to this ownership period. Neither
      // unsent commands nor late results can cross a takeover, even A → B → A.
      const pending = this.commandQueues.get(gridId) ?? [];
      this.commandQueues.delete(gridId);
      this.grids.delete(gridId);
      for (const cmd of pending) {
        this.commandResults.set(cmd.id, { ...cmd, status: 'error', error: 'Grid ownership changed' });
      }
    }
    this.pages.set(gridId, { page, lastSeen: now });
    return true;
  }

  upsertGrid(gridId: string, partial: Partial<GridStateSnapshot>): void {
    const existing = this.grids.get(gridId);
    const now = Date.now();
    this.grids.set(gridId, {
      rowCount: 0,
      totalCount: 0,
      page: 1,
      pageSize: 50,
      pageCount: 1,
      data: [],
      columns: [],
      sortModel: [],
      filterModel: {},
      selectedRowIndices: [],
      selectedRowIds: [],
      ...existing,
      ...partial,
      // gridId, connectedAt and lastSeen must always reflect this call  -  set
      // last so a heartbeat (empty partial) or a partial can't override them.
      connectedAt: existing?.connectedAt ?? now,
      lastSeen: now,
      gridId,
    });
    if (!this.commandQueues.has(gridId)) {
      this.commandQueues.set(gridId, []);
    }
  }

  popPendingCommands(gridId: string): GridCommand[] {
    const queue = this.commandQueues.get(gridId) ?? [];
    const now = Date.now();
    const pending = queue.filter((c) => c.status === 'pending' && (c.expiresAt === undefined || now < c.expiresAt));
    // Mark them as in-flight (still pending until result arrives, but don't re-send)
    // Return only once
    const unsent = pending.filter((c) => !(c as GridCommand & { sent?: boolean }).sent);
    for (const cmd of unsent) {
      (cmd as GridCommand & { sent?: boolean }).sent = true;
    }
    return unsent;
  }

  /** Record a command's result. Only the grid the command was sent to can resolve it. */
  resolveCommand(gridId: string, cmdId: string, result: unknown, error?: string): void {
    const queue = this.commandQueues.get(gridId);
    const cmd = queue?.find((c) => c.id === cmdId);
    if (!queue || !cmd) return;
    cmd.status = error ? 'error' : 'completed';
    cmd.result = result;
    cmd.error = error;
    this.commandResults.set(cmdId, { ...cmd });
    // The queue only needs pending commands; the result lives in commandResults.
    queue.splice(queue.indexOf(cmd), 1);
  }

  /** Drop a command that timed out, so it isn't delivered (or resolved) after the caller gave up. */
  private cancelCommand(cmdId: string): void {
    for (const queue of this.commandQueues.values()) {
      const i = queue.findIndex((c) => c.id === cmdId);
      if (i !== -1) {
        queue.splice(i, 1);
        return;
      }
    }
  }

  // ---- Called by MCP tools ----

  listGrids(): GridStateSnapshot[] {
    // Filter to grids seen in last 30 seconds
    const cutoff = Date.now() - 30_000;
    return [...this.grids.values()].filter((g) => g.lastSeen > cutoff);
  }

  getState(gridId: string): GridStateSnapshot | undefined {
    return this.grids.get(gridId);
  }

  enqueueCommand(
    gridId: string,
    type: GridCommandType,
    payload: Record<string, unknown>,
  ): GridCommand | null {
    const state = this.grids.get(gridId);
    if (!state) return null;
    if (type === 'update_cell' && state.rowIds && typeof payload.rowIndex === 'number') {
      const sampled = state.rowIds[payload.rowIndex];
      if (sampled === undefined) return null;
      payload = { ...payload, expectedRowId: payload.expectedRowId ?? sampled };
    }
    const cmd: GridCommand = {
      id: `cmd-${++this.cmdSeq}-${Date.now()}`,
      type,
      payload,
      createdAt: Date.now(),
      status: 'pending',
    };
    const queue = this.commandQueues.get(gridId) ?? [];
    queue.push(cmd);
    this.commandQueues.set(gridId, queue);
    return cmd;
  }

  waitForResult(cmdId: string, timeoutMs = 5000): Promise<GridCommand> {
    return new Promise((resolve, reject) => {
      const deadline = Date.now() + timeoutMs;
      // Set this before the next HTTP poll can hand the batch to the page.
      for (const queue of this.commandQueues.values()) {
        const command = queue.find(c => c.id === cmdId);
        if (command) { command.expiresAt = deadline; break; }
      }
      const poll = () => {
        const cmd = this.commandResults.get(cmdId);
        if (cmd) {
          this.commandResults.delete(cmdId);
          resolve(cmd);
          return;
        }
        if (Date.now() >= deadline) {
          this.cancelCommand(cmdId);
          reject(new Error(`Command ${cmdId} timed out after ${timeoutMs}ms`));
          return;
        }
        setTimeout(poll, 100);
      };
      poll();
    });
  }
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------

/** Grid snapshots include row data, so allow a generous but finite body. */
export const MAX_BODY_BYTES = 10 * 1024 * 1024;

class PayloadTooLargeError extends Error {}

const TAKEN = 'another page is connected with this grid id. Close it, or give each grid its own gridId';

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        // Don't destroy the socket here: the response shares it, and the 413
        // must still go out. Stop buffering, discard the rest, and let the
        // handler reply with Connection: close.
        req.off('data', onData);
        req.resume();
        reject(new PayloadTooLargeError(`Body exceeds ${MAX_BODY_BYTES} bytes`));
        return;
      }
      chunks.push(c);
    };
    req.on('data', onData);
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8') || 'null'));
      } catch {
        resolve(null);
      }
    });
    req.on('error', reject);
  });
}

// The bridge binds to 127.0.0.1 and only talks to a local dev app. Reflect the
// request Origin only when it's a localhost origin instead of using a wildcard,
// so an arbitrary website a developer visits can't read/write grid state on the
// loopback bridge.
const LOCALHOST_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const LOCALHOST_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
function corsOrigin(req: IncomingMessage): string {
  const origin = req.headers.origin;
  return origin && LOCALHOST_ORIGIN.test(origin) ? origin : '';
}

/**
 * Why a request must be refused, or null if it may proceed.
 *
 * CORS alone doesn't protect the bridge: "simple" requests (GET, or POST with
 * a text/plain body) reach the server without a preflight, and their side
 * effects happen even though the page can't read the response. So:
 *  - any Origin that isn't localhost is refused outright;
 *  - the Host must be loopback (blocks DNS rebinding, where a public name
 *    resolves to 127.0.0.1);
 *  - a request another site makes without an Origin (an image or no-cors GET,
 *    which could take a grid's queued commands) is refused by Sec-Fetch-Site;
 *  - writes must be application/json, which forces a browser preflight.
 */
export function rejectReason(req: IncomingMessage): string | null {
  const host = req.headers.host ?? '';
  if (!LOCALHOST_HOST.test(host)) return 'Host must be localhost';
  const origin = req.headers.origin;
  if (origin && !LOCALHOST_ORIGIN.test(origin)) return 'Origin not allowed';
  if (!origin && req.headers['sec-fetch-site'] === 'cross-site') return 'Cross-site request not allowed';
  if (req.method === 'POST' || req.method === 'PUT') {
    const type = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/json') return 'Content-Type must be application/json';
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Keep only the well-typed snapshot fields from an untrusted request body, so
 * a malformed push can't break list_grids / get_grid_state. gridId,
 * connectedAt and lastSeen are owned by the store and never taken from it.
 */
export function sanitizeSnapshot(body: Record<string, unknown>): Partial<GridStateSnapshot> {
  const out: Partial<GridStateSnapshot> = {};
  for (const key of ['rowCount', 'totalCount', 'page', 'pageSize', 'pageCount'] as const) {
    const value = body[key];
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  }
  if (Array.isArray(body.data)) {
    out.data = body.data;
    const ids = body.rowIds;
    out.rowIds = Array.isArray(ids) && ids.length === body.data.length
      && ids.every((id) => typeof id === 'string' || typeof id === 'number') ? ids : undefined;
  }
  if (Array.isArray(body.columns)) {
    out.columns = body.columns.filter(
      (c): c is GridColumnInfo => isRecord(c) && typeof c.columnId === 'string',
    );
  }
  if (Array.isArray(body.sortModel)) {
    out.sortModel = body.sortModel.filter(
      (s): s is GridStateSnapshot['sortModel'][number] =>
        isRecord(s) && typeof s.columnId === 'string' && (s.direction === 'asc' || s.direction === 'desc'),
    );
  }
  if (isRecord(body.filterModel)) out.filterModel = body.filterModel;
  if (Array.isArray(body.selectedRowIndices)) {
    out.selectedRowIndices = body.selectedRowIndices.filter((i): i is number => typeof i === 'number');
  }
  if (Array.isArray(body.selectedRowIds)) {
    out.selectedRowIds = body.selectedRowIds.filter(
      (id): id is string | number => typeof id === 'string' || typeof id === 'number',
    );
  }
  return out;
}

function send(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  const headers: Record<string, string | number> = {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(json),
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
  const allow = corsOrigin(req);
  if (allow) headers['Access-Control-Allow-Origin'] = allow;
  res.writeHead(status, headers);
  res.end(json);
}

export function startBridgeServer(
  store: BridgeStore,
  port = 7890,
): Promise<() => Promise<void>> {
  return new Promise((resolve, reject) => {
    const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      // CORS pre-flight — reflect localhost origins only (see send()).
      if (req.method === 'OPTIONS') {
        const headers: Record<string, string> = {
          'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          Vary: 'Origin',
        };
        const allow = corsOrigin(req);
        if (allow) headers['Access-Control-Allow-Origin'] = allow;
        res.writeHead(204, headers);
        res.end();
        return;
      }

      const refused = rejectReason(req);
      if (refused) {
        send(req, res, 403, { error: refused });
        return;
      }
      let parts: string[];
      let page: string;
      try {
        // Path segments arrive percent-encoded (the client encodes gridId), so
        // decode them to match the raw gridId sent to /grids/connect.
        const url = new URL(req.url ?? '/', `http://localhost:${port}`);
        parts = url.pathname.replace(/^\//, '').split('/').map(decodeURIComponent);
        page = url.searchParams.get('page') ?? '';
      } catch {
        send(req, res, 400, { error: 'Malformed request URL' });
        return;
      }

      try {
        store.prune();

        // GET /health
        if (req.method === 'GET' && parts[0] === 'health') {
          send(req, res,200, { ok: true, grids: store.listGrids().length });
          return;
        }

        // POST /grids/connect  { gridId, ...initialState }
        if (req.method === 'POST' && parts[0] === 'grids' && parts[1] === 'connect') {
          const body = await readBody(req);
          const gridId = isRecord(body) ? String(body.gridId ?? '') : '';
          if (!isRecord(body) || !gridId) { send(req, res,400, { error: 'gridId required' }); return; }
          store.claimGrid(gridId, page, true);
          store.upsertGrid(gridId, sanitizeSnapshot(body));
          send(req, res,200, { ok: true });
          return;
        }

        // PUT /grids/:id/state  { ...stateUpdate }
        if (req.method === 'PUT' && parts[0] === 'grids' && parts[1] != null && parts[2] === 'state') {
          const gridId = parts[1];
          const body = await readBody(req);
          if (!isRecord(body)) { send(req, res,400, { error: 'JSON object body required' }); return; }
          if (!store.claimGrid(gridId, page)) { send(req, res,409, { error: TAKEN }); return; }
          store.upsertGrid(gridId, sanitizeSnapshot(body));
          send(req, res,200, { ok: true });
          return;
        }

        // GET /grids/:id/commands
        if (req.method === 'GET' && parts[0] === 'grids' && parts[1] != null && parts[2] === 'commands') {
          const gridId = parts[1];
          if (!store.claimGrid(gridId, page)) { send(req, res,409, { error: TAKEN }); return; }
          // Heartbeat  -  update lastSeen
          const state = store.getState(gridId);
          if (state) store.upsertGrid(gridId, {});
          const cmds = store.popPendingCommands(gridId);
          send(req, res,200, cmds);
          return;
        }

        // POST /grids/:id/commands/:cmdId/result  { result?, error? }
        if (
          req.method === 'POST' &&
          parts[0] === 'grids' &&
          parts[1] != null &&
          parts[2] === 'commands' &&
          parts[3] != null &&
          parts[4] === 'result'
        ) {
          const body = await readBody(req);
          const result = isRecord(body) ? body.result : undefined;
          const error = isRecord(body) && body.error != null ? String(body.error) : undefined;
          store.resolveCommand(parts[1], parts[3], result, error);
          send(req, res,200, { ok: true });
          return;
        }

        send(req, res,404, { error: 'Not found' });
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          res.setHeader('Connection', 'close');
          send(req, res, 413, { error: err.message });
          return;
        }
        send(req, res,500, { error: String(err) });
      }
    };

    // Never let a rejected handler escape as an unhandled rejection: that
    // would take down the whole MCP process, stdio session included.
    const httpServer = createServer((req, res) => {
      handle(req, res).catch((err: unknown) => {
        if (res.headersSent) res.destroy();
        else send(req, res, 500, { error: String(err) });
      });
    });

    httpServer.on('error', reject);
    httpServer.listen(port, '127.0.0.1', () => {
      console.error(`[ogrid-mcp] Bridge server listening on http://localhost:${port}`);
      resolve(
        () =>
          new Promise<void>((res) => {
            httpServer.close(() => res());
          }),
      );
    });
  });
}
