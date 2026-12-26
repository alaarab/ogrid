/**
 * OGrid MCP Bridge Client
 *
 * Include this in your dev app to connect a running OGrid instance to the
 * MCP bridge server, enabling MCP-connected editors to read
 * grid state and send test commands in real time.
 *
 * Usage (React):
 *   import { connectGridToBridge } from '@alaarab/ogrid-mcp/bridge-client';
 *
 *   useEffect(() => {
 *     const bridge = connectGridToBridge({
 *       gridId: 'my-grid',
 *       api: gridApiRef.current,           // IOGridApi: rows, columns, sort, filters, selection, edits
 *       getRowId: (row) => row.id,         // the grid's getRowId, for update_cell
 *       // getData / getColumns / getSort / getFilters override what the api reports
 *     });
 *     return () => bridge.disconnect();
 *   }, []);
 *
 * This module contains NO Node.js-specific imports  -  safe to bundle in browsers.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface BridgeColumnInfo {
  columnId: string;
  headerName?: string;
  type?: string;
  /** Key of the column's filter, when it isn't `columnId` (`filterable.filterField`). */
  filterField?: string;
}

export interface BridgeCommand {
  /** Absent on older bridges. */
  expiresAt?: number;
  id: string;
  type: 'update_cell' | 'set_filter' | 'clear_filters' | 'set_sort' | 'go_to_page';
  payload: Record<string, unknown>;
}

/**
 * Grid API used by the bridge. An `IOGridApi` (the `<OGrid>` ref) fits as-is:
 * edits go through `setCellValue`, filters through `setFilterModel`, sort
 * through `applyColumnState`, and selection is read from `getSelectedRows`.
 * `IOGridApi` has no page setter, so
 * pass `goToPage` yourself for go_to_page. `updateSort` / `updateFilter`, when
 * given, take precedence over the `IOGridApi` methods.
 */
export interface BridgeGridApi<T = unknown> {
  updateSort?: (model: Array<{ columnId: string; direction: 'asc' | 'desc' }>) => void;
  updateFilter?: (columnId: string, value: unknown) => void;
  clearFilters?: () => void;
  goToPage?: (page: number) => void;
  getSelectedRows?: () => unknown[];
  // IOGridApi members (method syntax, so IOGridApi<T> stays assignable).
  setFilterModel?(filters: Record<string, unknown>): void;
  getColumnState?(): {
    visibleColumns?: string[];
    columnVisibility?: { hidden: string[]; shown: string[] };
    sort?: SortLevel;
    sortModel?: SortLevel[];
    filters?: Record<string, unknown>;
  };
  getDisplayedRows?(): T[];
  applyColumnState?(state: { sortModel?: SortLevel[] }): void;
  getColumnOrder?(): string[];
  getCellValue?(rowId: string | number, columnId: string): unknown;
  setCellValue?(rowId: string | number, columnId: string, value: unknown): void;
}

interface SortLevel {
  field: string;
  direction: 'asc' | 'desc';
}

export interface ConnectGridOptions<T = unknown> {
  /** Unique identifier for this grid instance (shown in list_grids). */
  gridId: string;
  /** Returns the currently displayed rows. Called on every state push. Defaults to `api.getDisplayedRows()`. */
  getData?: () => T[];
  /** Returns the current column definitions. Defaults to the visible column ids from `api.getColumnState()`. */
  getColumns?: () => BridgeColumnInfo[];
  /** Current pagination state. */
  getPagination?: () => { page: number; pageSize: number; totalCount: number; pageCount: number };
  /** Returns the current sort model. Called on every state push. Defaults to the sort levels in `api.getColumnState()`. */
  getSort?: () => Array<{ columnId: string; direction: 'asc' | 'desc' }>;
  /** Returns the current filter model. Called on every state push. Defaults to `api.getColumnState().filters`. */
  getFilters?: () => Record<string, unknown>;
  /** IOGridApi reference for filter/sort/page commands. */
  api?: BridgeGridApi<T>;
  /**
   * The grid's `getRowId`. With it, update_cell writes through `api.setCellValue`,
   * as if the user had typed the value.
   */
  getRowId?: (row: T) => string | number;
  /**
   * Handles update_cell instead of `api.setCellValue`. `rowIndex` counts the
   * displayed rows (sorted, filtered, on the current page), not the app's own
   * array: use `row`, the record displayed there, to find what to change. It is
   * undefined when neither `getData` nor `api` tells which rows are displayed.
   */
  onCellUpdate?: (rowIndex: number, columnId: string, value: unknown, row: T | undefined) => void;
  /** Bridge server URL (default: http://localhost:7890). */
  bridgeUrl?: string;
  /** How often to push state and poll commands (ms, default: 500). */
  pollIntervalMs?: number;
}

export interface BridgeConnection {
  /** Stop polling and disconnect. */
  disconnect: () => void;
  /** Manually push current state immediately. */
  push: () => Promise<void>;
}

// ---------------------------------------------------------------------------
// Client implementation
// ---------------------------------------------------------------------------

/** Longest state body to send, in characters. The bridge refuses bodies over 10 MB. */
const MAX_STATE_CHARS = 3_000_000;

/** Bound the request including any response body read. Results keep their
 * own deadline even if the edit itself disconnected the grid. */
async function request<T>(send: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal, expiresAt?: number): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const remaining = expiresAt === undefined ? 5000 : Math.max(0, Math.min(5000, expiresAt - Date.now()));
  const timer = setTimeout(abort, remaining);
  parent?.addEventListener('abort', abort, { once: true });
  try {
    return await send(controller.signal);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', abort);
  }
}

/** Tells this page apart from another one that uses the same gridId. */
const PAGE_ID = Math.random().toString(36).slice(2);

/** JSON with BigInts as strings; plain JSON.stringify throws on them. */
function toJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => (typeof v === 'bigint' ? String(v) : v));
}

export function connectGridToBridge<T = unknown>(options: ConnectGridOptions<T>): BridgeConnection {
  const {
    gridId,
    getData,
    getColumns,
    getPagination,
    getSort,
    getFilters,
    api,
    getRowId,
    onCellUpdate,
    bridgeUrl = 'http://localhost:7890',
    pollIntervalMs = 500,
  } = options;

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Aborts polls and state pushes on disconnect, so nothing lands after unmount.
  const controller = new AbortController();
  const { signal } = controller;

  /** The last problem reported on the console, so a poll every 500 ms doesn't repeat it. */
  let lastWarning = '';
  function warn(message: string): void {
    if (message === lastWarning) return;
    lastWarning = message;
    console.warn(`[ogrid-mcp] Grid "${gridId}": ${message}`);
  }

  /** The rows the user sees, or undefined when neither the app nor the api tells. */
  function displayedRows(): T[] | undefined {
    return getData?.() ?? api?.getDisplayedRows?.();
  }

  /** Ids of the grid's columns, hidden ones included, or undefined when they aren't known. */
  function knownColumnIds(): Set<string> | undefined {
    const state = api?.getColumnState?.();
    const ids = new Set([
      ...(getColumns?.() ?? []).map((c) => c.columnId),
      ...(state?.visibleColumns ?? []),
      ...(state?.columnVisibility?.hidden ?? []),
      ...(api?.getColumnOrder?.() ?? []),
    ].filter(Boolean));
    return ids.size > 0 ? ids : undefined;
  }

  function unknownColumn(columnId: string): string | undefined {
    const known = knownColumnIds();
    return known && !known.has(columnId)
      ? `The grid has no column "${columnId}". Its columns: ${[...known].join(', ')}`
      : undefined;
  }

  /** Serialize current grid state for the bridge. */
  function buildState() {
    // With only an IOGridApi, read everything the app did not supply from it.
    const columnState = api?.getColumnState?.();
    const data = displayedRows() ?? [];
    const columns = getColumns?.() ?? (columnState?.visibleColumns ?? []).map((columnId) => ({ columnId }));
    const pagination = getPagination?.() ?? {
      page: 1,
      pageSize: data.length,
      totalCount: data.length,
      pageCount: 1,
    };
    // An unsorted grid reports a sort with an empty field.
    const sortLevels = columnState?.sortModel ?? (columnState?.sort?.field ? [columnState.sort] : []);
    const sortModel = getSort?.() ?? sortLevels.map(({ field, direction }) => ({ columnId: field, direction }));
    const filterModel = getFilters?.() ?? columnState?.filters ?? {};
    const selectedRowIds = api?.getSelectedRows?.() ?? [];
    const rows = data.slice(0, 200);

    return {
      gridId,
      rowCount: data.length,
      data: rows,
      rowIds: getRowId ? rows.map((row) => getRowId(row)) : undefined,
      columns,
      sortModel,
      filterModel,
      selectedRowIds,
      ...pagination,
    };
  }

  /** State as JSON, with rows left out until the body is small enough. */
  function serializeState(): string {
    const state = buildState();
    let json = toJson(state);
    let rows = state.data;
    const all = rows.length;
    while (json.length > MAX_STATE_CHARS && rows.length > 0) {
      rows = rows.slice(0, Math.floor(rows.length / 2));
      state.data = rows;
      state.rowIds = state.rowIds?.slice(0, rows.length);
      json = toJson(state);
    }
    if (rows.length < all) warn(`its rows are too large to send, so the editor sees ${rows.length} of ${all}.`);
    return json;
  }

  /** Send the current state. Says on the console why the grid isn't visible to the editor. */
  async function sendState(method: 'POST' | 'PUT', path: string): Promise<void> {
    let body: string;
    try {
      body = serializeState();
    } catch (e) {
      warn(`its state can't be sent to the MCP bridge: ${String(e)}`);
      return;
    }
    try {
      await request(async signal => {
        const res = await fetch(`${bridgeUrl}${path}?page=${PAGE_ID}`, {
          method, headers: { 'Content-Type': 'application/json' }, body, signal,
        });
        if (!res.ok) await warnRefused(res);
      }, signal);
    } catch {
      // Bridge not running  -  silently ignore
    }
  }

  async function warnRefused(res: Response): Promise<void> {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    warn(`the MCP bridge refused it: ${body?.error ?? `HTTP ${res.status}`}`);
  }

  /** Register / heartbeat with the bridge. */
  function connect(): Promise<void> {
    return sendState('POST', '/grids/connect');
  }

  /** Push current state to bridge. */
  async function push(): Promise<void> {
    if (stopped) return;
    await sendState('PUT', `/grids/${encodeURIComponent(gridId)}/state`);
  }

  /** Run update_cell. Returns the result to report; throws when nothing was written. */
  async function updateCell(rowIndex: number, columnId: string, value: unknown, expectedRowId?: unknown): Promise<Record<string, unknown>> {
    const rows = displayedRows();
    if (rows && rowIndex >= rows.length) {
      throw new Error(`The grid has no row ${rowIndex}. It displays ${rows.length} row(s), counted from 0`);
    }
    const missing = unknownColumn(columnId);
    if (missing) throw new Error(missing);
    const row = rows?.[rowIndex];
    const rowId = row === undefined ? undefined : getRowId?.(row);
    if (expectedRowId !== undefined && rowId !== expectedRowId) {
      throw new Error(`The record at row ${rowIndex} changed. Read the grid again.`);
    }
    if (onCellUpdate) {
      onCellUpdate(rowIndex, columnId, value, row);
      return { ok: true, rowIndex, columnId, value };
    }
    if (!api?.setCellValue || !getRowId) {
      throw new Error('update_cell needs getRowId next to the grid api, or an onCellUpdate handler');
    }
    if (rowId === undefined) throw new Error(`The grid has no loaded row ${rowIndex}`);
    const before = api.getCellValue?.(rowId, columnId);
    api.setCellValue(rowId, columnId, value);
    const result = { ok: true, rowIndex, rowId, columnId, value };
    if (!api.getCellValue) return result;
    // Report what the cell holds once React has rendered, not what was asked for.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const after = api.getCellValue(rowId, columnId);
    const unchanged = Object.is(before, after) && String(after) !== String(value);
    return {
      ...result,
      value: after,
      ...(unchanged
        ? { note: 'The cell still holds its old value: the column did not accept the new one, or the app has not applied it (yet).' }
        : {}),
    };
  }

  /** Handle a single command received from the bridge. */
  async function handleCommand(cmd: BridgeCommand): Promise<void> {
    if (stopped || (cmd.expiresAt !== undefined && Date.now() >= cmd.expiresAt)) return;
    let result: unknown = null;
    let error: string | undefined;
    const payload = cmd.payload ?? {};

    try {
      switch (cmd.type) {
        case 'update_cell': {
          const rowIndex = payload.rowIndex;
          const columnId = payload.columnId;
          const value = payload.value;
          if (typeof rowIndex !== 'number' || !Number.isInteger(rowIndex) || rowIndex < 0 || typeof columnId !== 'string') {
            error = 'update_cell needs { rowIndex: integer >= 0, columnId: string, value }';
          } else {
            result = await updateCell(rowIndex, columnId, value, payload.expectedRowId);
          }
          break;
        }
        case 'set_filter': {
          const columnId = payload.columnId;
          const value = payload.value;
          const isList = Array.isArray(value) && value.every((v) => typeof v === 'string');
          if (typeof columnId !== 'string' || (typeof value !== 'string' && !isList)) {
            error = 'set_filter needs { columnId: string, value: string | string[] }';
            break;
          }
          error = unknownColumn(columnId);
          if (error) break;
          if (api?.updateFilter) {
            api.updateFilter(columnId, value);
            result = { ok: true };
          } else if (api?.setFilterModel) {
            const field = getColumns?.().find((c) => c.columnId === columnId)?.filterField ?? columnId;
            const { [field]: _replaced, ...filters } = api.getColumnState?.().filters ?? {};
            if (value.length > 0) filters[field] = isList ? { type: 'multiSelect', value } : { type: 'text', value };
            api.setFilterModel(filters);
            result = { ok: true };
          } else {
            error = 'No api.updateFilter or api.setFilterModel available';
          }
          break;
        }
        case 'clear_filters': {
          if (api?.clearFilters) {
            api.clearFilters();
            result = { ok: true };
          } else {
            error = 'No api.clearFilters available';
          }
          break;
        }
        case 'set_sort': {
          const sortModel = payload.sortModel;
          const valid =
            Array.isArray(sortModel) &&
            sortModel.every(
              (s) =>
                s !== null &&
                typeof s === 'object' &&
                typeof (s as { columnId?: unknown }).columnId === 'string' &&
                ((s as { direction?: unknown }).direction === 'asc' ||
                  (s as { direction?: unknown }).direction === 'desc'),
            );
          if (!valid) {
            error = 'set_sort needs { sortModel: [{ columnId: string, direction: "asc" | "desc" }] }';
            break;
          }
          const model = sortModel as Array<{ columnId: string; direction: 'asc' | 'desc' }>;
          error = model.map((level) => unknownColumn(level.columnId)).find(Boolean);
          if (error) break;
          if (api?.updateSort) {
            api.updateSort(model);
            result = { ok: true };
          } else if (api?.applyColumnState) {
            api.applyColumnState({ sortModel: model.map(({ columnId, direction }) => ({ field: columnId, direction })) });
            result = { ok: true };
          } else {
            error = 'No api.updateSort or api.applyColumnState available';
          }
          break;
        }
        case 'go_to_page': {
          const page = payload.page;
          if (typeof page !== 'number' || !Number.isInteger(page) || page < 1) {
            error = 'go_to_page needs { page: integer >= 1 }';
          } else if (api?.goToPage) {
            api.goToPage(page);
            result = { ok: true };
          } else {
            error = 'No api.goToPage available (IOGridApi has no page setter; pass goToPage)';
          }
          break;
        }
        default:
          error = `Unknown command type: ${cmd.type}`;
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }

    // Report result back
    try {
      await request(signal => fetch(
        `${bridgeUrl}/grids/${encodeURIComponent(gridId)}/commands/${encodeURIComponent(cmd.id)}/result`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // Not aborted on disconnect: the command has run, and the caller is waiting to hear so.
          body: toJson({ result, error }), signal,
        },
      ), undefined, cmd.expiresAt);
    } catch {
      // ignore
    }
  }

  /** Poll for commands and push state. */
  async function tick(): Promise<void> {
    if (stopped) return;
    // Poll commands
    try {
      const cmds = await request(async signal => {
        const res = await fetch(`${bridgeUrl}/grids/${encodeURIComponent(gridId)}/commands?page=${PAGE_ID}`, { signal });
        return res.ok ? await res.json() as BridgeCommand[] : [];
      }, signal);
      for (const cmd of cmds) await handleCommand(cmd);
    } catch {
      // Bridge not available  -  keep trying
    }
    // Push state
    await push();
  }

  /** Schedule the next tick only after the previous one finished, so ticks never overlap. */
  function schedule(): void {
    if (stopped) return;
    timer = setTimeout(() => {
      void tick().then(schedule);
    }, pollIntervalMs);
  }

  // Start
  void connect();
  schedule();

  return {
    disconnect() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      controller.abort();
    },
    push,
  };
}
