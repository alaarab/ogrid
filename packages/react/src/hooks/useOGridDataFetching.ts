import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { processClientSideData } from '../utils';
import {
  computeHiddenGaps,
  conditionFilterNeedsColumnValues,
  processClientSideDataAsync,
  shouldUseWorkerSort,
  isWindowedDataSource,
  WindowedRowCache,
} from '@alaarab/ogrid-core';
import { useLatestRef } from './useLatestRef';
import { useDataSourceVersion } from './useDataSourceVersion';
import { applySnapshot, createResortTracker, createSnapshot, trackResort } from './rowOrderSnapshot';
import type { InsertPlace, ResortInputs, ResortTracker, RowOrderSnapshot } from './rowOrderSnapshot';
import type { IFilters, IDataSource, WindowedDataState, RowId } from '../types';
import type { IColumnDef as ICoreColumnDef, WindowedRow, PageSize, IHiddenGaps } from '@alaarab/ogrid-core';
import { normalizeSortModel, sortModelKey } from '@alaarab/ogrid-core';
import type { ISortModelItem } from '@alaarab/ogrid-core';

/** One page of rows; `'all'` yields the entire (filtered, sorted) dataset. */
function pageWindow<T>(rows: T[], page: number, pageSize: PageSize): T[] {
  if (pageSize === 'all') return rows;
  const start = (page - 1) * pageSize;
  return rows.slice(start, start + pageSize);
}

/** Rows left after hiding, and where the hidden ones sat (null when nothing was hidden). */
interface HiddenApplied<T> {
  rows: T[];
  gaps: IHiddenGaps<RowId> | null;
}

function sameGaps(a: IHiddenGaps<RowId> | null, b: IHiddenGaps<RowId> | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.lastShown !== b.lastShown || a.before.size !== b.before.size) return false;
  const sameIds = (ids: RowId[], other?: RowId[]) => ids.length === other?.length && ids.every((id, i) => id === other[i]);
  if (!sameIds(a.after, b.after)) return false;
  for (const [key, ids] of a.before) if (!sameIds(ids, b.before.get(key))) return false;
  return true;
}

/** Drops hidden rows from an ordered row list, recording the gaps they leave. */
function applyHiddenRows<T>(
  rows: T[],
  hidden: ReadonlySet<RowId> | null | undefined,
  getRowId: ((row: T) => unknown) | undefined,
): HiddenApplied<T> {
  if (!hidden || hidden.size === 0 || !getRowId) return { rows, gaps: null };
  const ids = rows.map((row) => getRowId(row) as RowId);
  let anyHidden = false;
  const shown: T[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (hidden.has(ids[i] as RowId)) anyHidden = true;
    else shown.push(rows[i] as T);
  }
  if (!anyHidden) return { rows, gaps: null };
  return { rows: shown, gaps: computeHiddenGaps(ids, (id) => hidden.has(id)) };
}

// WindowedDataState is defined alongside IOGridDataGridProps in ../types (the
// grid consumes it as a prop). Re-exported here so existing imports from this
// module keep resolving.
export type { WindowedDataState } from '../types';

export interface UseOGridDataFetchingParams<T> {
  isServerSide: boolean;
  dataSource?: IDataSource<T>;
  /**
   * When set, the data source counts as replaced (refetch, new windowed cache)
   * only when this key changes, so an inline `dataSource` object never
   * refetches on re-render. When omitted, a source whose own properties are
   * all identical to the previous render's is the same source.
   */
  dataSourceKey?: string | number;
  displayData: T[];
  /**
   * Row identity. When `displayData` changes, rows are re-sorted/re-filtered
   * unless it looks like an edit, whose order is preserved: some row objects
   * are unchanged (immutable updates touch only the edited rows) or
   * `editVersionRef` moved since the last data change. With `getRowId` the
   * snapshot is kept by id, so inserts and deletes keep the order too: rows
   * still present stay in place, removed rows drop out, and new rows that pass
   * the current filters are appended at the end in source order. Without it,
   * the snapshot is positional and any length change re-sorts.
   */
  getRowId?: (row: T) => unknown;
  /**
   * Bumped by the caller whenever the grid emits an edit. When the host then
   * replaces every row object (immutable bulk edit, single-row data) with ids
   * unchanged, it's still treated as an edit and keeps its order.
   */
  editVersionRef?: { readonly current: number };
  /**
   * Bumped by structure edits (rows inserted or deleted through the grid).
   * On the next data change, rows new to the kept order go next to their
   * neighbor in the data instead of at the end, so inserted rows show in place.
   */
  structureVersionRef?: { readonly current: number };
  /** The row that those rows were inserted next to, when it was picked in the grid. */
  insertPlaceRef?: { readonly current: InsertPlace | null };
  columns: ICoreColumnDef<T>[];
  stableFilters: IFilters;
  sort: { field: string; direction: 'asc' | 'desc' };
  /**
   * Every sort level, primary first. When omitted, `sort` is the only level.
   * Client-side sorting applies every level; data sources receive it as `sortModel`.
   */
  sortModel?: readonly ISortModelItem[];
  /**
   * Increments when the user explicitly changes the sort (not on data edits).
   * Used to apply sort as a snapshot: re-sort only on explicit sort actions,
   * not on every cell edit - matching Excel behavior.
   */
  sortVersion: number;
  page: number;
  pageSize: PageSize;
  /**
   * Whether client-side results are paginated (default: true).
   *
   * When `false`, the client-side path skips the page slice: `displayItems` is
   * the full sorted/filtered dataset and `displayTotalCount` is its full count.
   * This is the full-dataset virtualization mode — the grid virtual-scrolls the
   * entire dataset instead of one page. Ignored in server-side mode, where the
   * `dataSource` always controls windowing.
   */
  paginate?: boolean;
  onError?: (err: unknown) => void;
  onFirstDataRendered?: () => void;
  /** Worker sort mode: true=always, 'auto'=when data > 5000 rows, false=sync. */
  workerSort?: boolean | 'auto';
  /**
   * Hidden rows (needs `getRowId`). They are dropped after filtering and
   * sorting, before paging, so counts and pages exclude them. Server-side they
   * are dropped from each fetched page. Windowed sources ignore this.
   */
  hiddenRowIds?: ReadonlySet<RowId> | null;
  /**
   * Quick filter (search box) text. Client-side, a row passes when every term
   * appears in one of `quickFilterColumns`; data sources receive it trimmed as
   * `quickFilter`.
   */
  quickFilter?: string;
  /** Columns the quick filter searches client-side (the visible ones). Default: `columns`. */
  quickFilterColumns?: ICoreColumnDef<T>[];
  /** Extra per-row text the quick filter searches client-side. */
  getQuickFilterText?: (row: T) => string | null | undefined;
}

export interface UseOGridDataFetchingState<T> {
  /** Changes only on backend switches, including a return to a previous key. */
  sourceGeneration?: number;
  /**
   * Client-side only: every filtered + sorted row, before the page slice.
   * Empty in server-side mode (the full set isn't loaded).
   */
  allFilteredItems: T[];
  displayItems: T[];
  displayTotalCount: number;
  serverLoading: boolean;
  /** The visible rows belong to a different server request and are read-only. */
  staleServerRows?: boolean;
  /** True while worker-sort mode is waiting for its first result (no rows to show yet). */
  workerPending: boolean;
  refreshData: () => void;
  /**
   * Windowed (lazy) data-source accessors. Populated only when `dataSource`
   * implements the windowed contract (`getRowCount` + `getRows`); otherwise
   * `windowed` is `null`. The virtualized render path reads `getRow(index)`
   * for each visible row and calls `requestWindow(start, end)` as the viewport
   * moves. In windowed mode `displayItems` stays empty and `displayTotalCount`
   * mirrors `windowed.rowCount`.
   */
  windowed: WindowedDataState<T> | null;
  /** Where hidden rows sit among the ordered rows (`null` when none are hidden). */
  hiddenRowGaps: IHiddenGaps<RowId> | null;
}

/**
 * Manages data fetching (server-side) and client-side filtering/sorting/pagination.
 * Fires onFirstDataRendered once when items first appear.
 *
 * Sort behavior: sorting is applied as a snapshot when the user explicitly sorts
 * (sortVersion increments). Subsequent data edits preserve row order rather than
 * re-sorting - matching Excel behavior where edited rows stay in place.
 */
const EMPTY_ROWS: readonly unknown[] = Object.freeze([]);

export function useOGridDataFetching<T>(params: UseOGridDataFetchingParams<T>): UseOGridDataFetchingState<T> {
  const {
    isServerSide, dataSource, dataSourceKey, displayData, getRowId, columns, stableFilters,
    sort, sortModel: sortModelParam, sortVersion, page, pageSize, paginate = true, onError, onFirstDataRendered, workerSort,
    editVersionRef, structureVersionRef, insertPlaceRef, hiddenRowIds, quickFilterColumns, getQuickFilterText,
  } = params;
  // Trimmed; blank means no quick filter. Data sources get it as `quickFilter`.
  const quickFilter = params.quickFilter?.trim() || undefined;
  const quickFilterActive = quickFilter !== undefined;
  const clientDataOptions = useMemo(
    () => (quickFilterActive ? { quickFilter, quickFilterColumns, getQuickFilterText } : undefined),
    [quickFilterActive, quickFilter, quickFilterColumns, getQuickFilterText],
  );
  // The re-sort trigger compares filters by identity: fold the quick filter in.
  const resortFilters = useMemo(
    () => (clientDataOptions ? [stableFilters, clientDataOptions] : stableFilters),
    [stableFilters, clientDataOptions],
  );
  // Effects and memos depend on the sort's content (`sortKey`), not object identity.
  const sortKey = sortModelKey(sortModelParam ?? normalizeSortModel(sort.field, sort.direction));
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on sort content (sortKey)
  const sortLevels = useMemo(
    () => normalizeSortModel(sortModelParam ?? normalizeSortModel(sort.field, sort.direction)),
    [sortKey],
  );
  // Single-level sorts keep passing field/direction (identical to the pre-multi-sort calls).
  const sortArg: string | readonly ISortModelItem[] = sortLevels.length > 1 ? sortLevels : (sortLevels[0]?.field ?? '');
  const sortDirArg = sortLevels.length > 1 ? undefined : sortLevels[0]?.direction ?? sort.direction;
  // Without a sort, rows follow the host's data order through every change.
  const unsorted = sortArg === '';
  const editVersion = editVersionRef?.current ?? 0;
  const structureVersion = structureVersionRef?.current ?? 0;
  const structureSeenRef = useRef(structureVersion);

  const isClientSide = !isServerSide;
  // Held in a ref: callers may pass an inline getRowId, which must not
  // retrigger the worker effect on every render.
  const getRowIdRef = useLatestRef(getRowId);

  // Determine if worker sort should be used
  // The worker has no formatters, so a quick filter runs on the main thread.
  const useWorker = !quickFilterActive && shouldUseWorkerSort(workerSort, displayData.length, {
    columns,
    filters: stableFilters,
    sortBy: sort.field,
    sortModel: sortLevels,
  });

  // --- Stable sorted order (snapshot) ---
  // The sorted + filtered order is kept as a snapshot (see rowOrderSnapshot.ts):
  // row ids when `getRowId` is provided, positions into `displayData` otherwise.
  // When data changes because of edits (sortVersion unchanged), the snapshot is
  // re-applied to the new row objects - preserving order without re-sorting;
  // by id, inserts and deletes keep that order as well. When sort/filters/columns
  // change (sortVersion increments or filters/columns change), the snapshot is
  // rebuilt from a full re-sort. Rows only move when the user explicitly sorts.
  const snapshotRef = useRef<RowOrderSnapshot<T> | null>(null);
  const resortTrackerRef = useRef<ResortTracker<T>>(createResortTracker<T>());
  // The same for rows that the worker sorts; the order goes along when that is switched on or off.
  const asyncSnapshotRef = useRef<RowOrderSnapshot<T> | null>(null);
  const asyncResortTrackerRef = useRef<ResortTracker<T>>(createResortTracker<T>());
  if (!useWorker && asyncSnapshotRef.current) {
    snapshotRef.current = asyncSnapshotRef.current;
    resortTrackerRef.current = asyncResortTrackerRef.current;
    asyncSnapshotRef.current = null;
  }
  const resortInputs: ResortInputs = [sortVersion, resortFilters, columns, sortKey, sort.direction];
  // A structure edit the host has applied (new data since the edit): full re-sort.
  const structureChanged =
    structureSeenRef.current !== structureVersion && resortTrackerRef.current.data !== displayData;
  if (structureChanged) structureSeenRef.current = structureVersion;
  // Full re-sort due (see trackResort): the snapshot is dropped and rebuilt in the memo below.
  if (trackResort(resortTrackerRef.current, resortInputs, displayData, editVersion, snapshotRef.current, getRowIdRef.current)) {
    snapshotRef.current = null;
  }
  // Read by the memo below, which recomputes on the data change that carries the edit.
  const placeAddedInSourceOrderRef = useRef(false);
  placeAddedInSourceOrderRef.current = structureChanged;

  const needsWholeColumn = Object.values(stableFilters).some(filter =>
    filter?.type === 'condition' && conditionFilterNeedsColumnValues(filter.value));

  // Current filters only (no sort): applied to rows inserted since the snapshot
  // was taken, so a new row that doesn't match stays hidden.
  const filterRows = useCallback(
    (rows: T[]) => processClientSideData(rows, columns, stableFilters, undefined, undefined, clientDataOptions),
    [columns, stableFilters, clientDataOptions],
  );

  // --- Client-side filtering & sorting (sync path) ---
  // biome-ignore lint/correctness/useExhaustiveDependencies: sortVersion is a deliberate invalidation trigger — it is consumed via trackResort/snapshotRef above, so the memo must recompute when it bumps even though it is not read inside
  const clientItemsAndTotal = useMemo(() => {
    if (!isClientSide || useWorker) return null;

    // Data changed (edit, insert, delete) but the sort order is preserved:
    // re-apply the snapshot to the current row objects. `null` means the
    // snapshot was invalidated above or can't be applied (duplicate ids, a
    // replaced dataset) and a full re-sort is due.
    const snapshot = snapshotRef.current;
    const applied = snapshot
      ? applySnapshot(snapshot, displayData, getRowIdRef.current, filterRows, unsorted ? 'source' : placeAddedInSourceOrderRef.current ? 'insert' : 'keep', insertPlaceRef?.current, needsWholeColumn)
      : null;
    let orderedRows: T[];
    if (applied) {
      snapshotRef.current = applied.snapshot;
      orderedRows = applied.rows;
    } else {
      // Full re-sort against the current displayData; the snapshot remembers
      // the resulting order so later edits can look up the updated rows.
      orderedRows = processClientSideData(displayData, columns, stableFilters, sortArg, sortDirArg, clientDataOptions);
      snapshotRef.current = createSnapshot(displayData, orderedRows, getRowIdRef.current);
    }

    // Hidden rows leave the ordered set before paging (the snapshot keeps them).
    const { rows: shownRows, gaps } = applyHiddenRows(orderedRows, hiddenRowIds, getRowIdRef.current);
    const total = shownRows.length;
    // Full-dataset virtualization (paginate=false): return every row so the
    // grid virtual-scrolls the whole dataset instead of a single page.
    if (!paginate) {
      return { items: shownRows, totalCount: total, all: shownRows, gaps };
    }
    return { items: pageWindow(shownRows, page, pageSize), totalCount: total, all: shownRows, gaps };
    // Note: sortVersion is implicitly tracked via trackResort / snapshotRef.current === null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isClientSide, useWorker, displayData, columns, stableFilters, clientDataOptions, sortVersion, sortKey, page, pageSize, paginate, filterRows, getRowIdRef, hiddenRowIds, needsWholeColumn]);

  // Stabilize callback refs so inline dataSource/onError don't cause infinite re-fetches.
  const dataSourceRef = useLatestRef(dataSource);
  // Changes when the dataSource is replaced (or dataSourceKey changes), so
  // swapping backends refetches and rebuilds the windowed cache. An inline
  // object with the same methods is not a swap (see useDataSourceVersion).
  const dataSourceVersion = useDataSourceVersion(dataSource, dataSourceKey);
  const onErrorRef = useLatestRef(onError);

  // --- Client-side filtering & sorting (async worker path) ---
  const [asyncItems, setAsyncItems] = useState<{ items: T[]; totalCount: number; all: T[]; gaps: IHiddenGaps<RowId> | null } | null>(null);
  const asyncIdRef = useRef(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: getRowIdRef.current and editVersionRef.current are latest-value refs read on purpose; depending on them would re-run the worker effect for inline getRowId functions and on every edit
  useEffect(() => {
    if (!isClientSide || !useWorker) {
      setAsyncItems(null);
      return;
    }

    // The rows were sorted without the worker until now: go on from there.
    if (!asyncSnapshotRef.current && snapshotRef.current) {
      asyncSnapshotRef.current = snapshotRef.current;
      asyncResortTrackerRef.current = resortTrackerRef.current;
      snapshotRef.current = null;
      resortTrackerRef.current = createResortTracker<T>();
    }

    const asyncInputs: ResortInputs = [sortVersion, stableFilters, columns, sortKey, sort.direction];
    if (trackResort(asyncResortTrackerRef.current, asyncInputs, displayData, editVersionRef?.current ?? 0, asyncSnapshotRef.current, getRowIdRef.current)) {
      asyncSnapshotRef.current = null;
    }

    const id = ++asyncIdRef.current;

    const commitRows = (orderedRows: T[]) => {
      const { rows, gaps } = applyHiddenRows(orderedRows, hiddenRowIds, getRowIdRef.current);
      const items = paginate ? pageWindow(rows, page, pageSize) : rows;
      // The same rows again: `columns` or `data` made inline are new in every
      // render, and new state here would render the host, without end.
      setAsyncItems((prev) => prev && sameGaps(gaps, prev.gaps) && prev.all.length === rows.length && prev.items.length === items.length
        && rows.every((row, i) => row === prev.all[i]) && items.every((row, i) => row === prev.items[i])
        ? prev : { items, totalCount: rows.length, all: rows, gaps });
    };

    // Preserve order: re-apply the snapshot to the current row objects (sync,
    // O(n) by id or position - no worker round trip needed). `null` means a
    // full re-sort is due (invalidated above, duplicate ids, replaced dataset).
    const snapshot = asyncSnapshotRef.current;
    const applied = snapshot ? applySnapshot(snapshot, displayData, getRowIdRef.current, filterRows, unsorted ? 'source' : placeAddedInSourceOrderRef.current ? 'insert' : 'keep', insertPlaceRef?.current, needsWholeColumn) : null;
    if (applied) {
      asyncSnapshotRef.current = applied.snapshot;
      commitRows(applied.rows);
    } else {
      const commitSorted = (rows: T[]) => {
        asyncSnapshotRef.current = createSnapshot(displayData, rows, getRowIdRef.current);
        commitRows(rows);
      };

      // Full re-sort via worker.
      processClientSideDataAsync(
        displayData,
        columns as Parameters<typeof processClientSideDataAsync>[1],
        stableFilters,
        sortArg,
        sortDirArg,
      ).then((rows) => {
        if (id !== asyncIdRef.current) return; // stale
        commitSorted(rows as T[]);
      }).catch((err) => {
        if (id !== asyncIdRef.current) return; // stale
        // Worker failed at runtime: report and fall back to synchronous
        // processing so the grid still updates instead of keeping stale rows.
        onErrorRef.current?.(err);
        commitSorted(processClientSideData(displayData, columns, stableFilters, sortArg, sortDirArg));
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isClientSide, useWorker, displayData, columns, stableFilters, sortVersion, sortKey, page, pageSize, paginate, onErrorRef, filterRows, hiddenRowIds, needsWholeColumn]);

  // --- Server-side data fetching ---
  const request = useMemo(() => ({
    page, pageSize: pageSize === 'all' ? Number.MAX_SAFE_INTEGER : pageSize,
    sort: sort.field ? { field: sort.field, direction: sort.direction } : undefined,
    sortModel: sortLevels.slice(),
    filters: stableFilters,
    ...(quickFilter ? { quickFilter } : {}),
  }), [page, pageSize, sort.field, sort.direction, sortLevels, stableFilters, quickFilter]);
  const [serverPage, setServerPage] = useState<{ request: typeof request; items: T[]; totalCount: number } | null>(null);
  const serverItems = serverPage?.items ?? EMPTY_ROWS as T[];
  const serverTotalCount = serverPage?.totalCount ?? 0;
  const [serverLoading, setServerLoading] = useState(true);
  const fetchIdRef = useRef(0);
  const [refreshCounter, setRefreshCounter] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshCounter and dataSourceVersion are deliberate re-fetch triggers (bumped by the imperative refresh API); it is not read inside the effect
  useEffect(() => {
    const ds = dataSourceRef.current;
    // A windowed data source (getRowCount + getRows) is driven by the
    // windowed-cache path below, not this page-based fetch effect. A source
    // with no `fetchPage` at all also skips this effect. In either case the
    // page-based path stays idle and clears its loading flag.
    const fetchPage = ds && !isWindowedDataSource(ds) && typeof ds.fetchPage === 'function'
      ? ds.fetchPage.bind(ds)
      : null;
    if (!isServerSide || !fetchPage) {
      setServerLoading(false);
      return;
    }
    const id = ++fetchIdRef.current;
    const controller = new AbortController();
    setServerLoading(true);
    // Inside a promise, a `fetchPage` that throws before returning one is reported like a rejection.
    new Promise<Awaited<ReturnType<typeof fetchPage>>>((resolve) => resolve(fetchPage({ ...request, signal: controller.signal })))
      .then((res) => {
        if (id !== fetchIdRef.current || controller.signal.aborted) return;
        setServerPage({ request, items: res.items, totalCount: res.totalCount });
      })
      .catch((err) => {
        if (id !== fetchIdRef.current || controller.signal.aborted) return;
        onErrorRef.current?.(err);
        setServerPage(null);
      })
      .finally(() => {
        if (id === fetchIdRef.current && !controller.signal.aborted) setServerLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [isServerSide, request, refreshCounter, dataSourceVersion, dataSourceRef, onErrorRef]);

  // --- Windowed (lazy) data source ---
  // When the data source implements the windowed contract (getRowCount +
  // getRows), the grid fetches only the visible row window on demand instead
  // of whole pages. A WindowedRowCache holds fetched rows, dedupes in-flight
  // fetches, and serves loading placeholders; `windowedTick` forces a re-render
  // when the cache changes so the virtualized render path re-reads its rows.
  const isWindowed = isServerSide && isWindowedDataSource(dataSource);
  const [windowedTick, setWindowedTick] = useState(0);
  const [windowedRowCount, setWindowedRowCount] = useState(0);
  const [windowedCountPending, setWindowedCountPending] = useState(true);
  const windowedCacheRef = useRef<WindowedRowCache<T> | null>(null);

  // A new backend can reuse row ids. Drop the previous rows before the
  // selection and editing hooks can see them with the new callbacks.
  const [source, setSource] = useState({ version: dataSourceVersion, generation: 0 });
  if (source.version !== dataSourceVersion) {
    setSource({ version: dataSourceVersion, generation: source.generation + 1 });
    setServerPage(null);
    setServerLoading(true);
    setWindowedRowCount(0);
    setWindowedCountPending(true);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: isWindowed and dataSourceVersion are deliberate triggers so the cache is re-created when the data-source mode or identity changes (see note below); the effect reads the source via dataSourceRef instead
  useEffect(() => {
    const ds = dataSourceRef.current;
    if (!isServerSide || !isWindowedDataSource(ds)) {
      windowedCacheRef.current?.dispose();
      windowedCacheRef.current = null;
      return;
    }
    // A stable key keeps the cache, but each new request uses the host's
    // current callbacks (including methods that depend on their receiver).
    const source = () => {
      const current = dataSourceRef.current;
      return isWindowedDataSource(current) ? current : ds;
    };
    const cache = new WindowedRowCache<T>({
      dataSource: {
        getRows: params => source().getRows(params),
        getRowCount: params => source().getRowCount(params),
      },
      onChange: () => {
        // The count is unknown between an invalidate and the new total: keep
        // the previous one so the grid doesn't collapse (and lose its scroll
        // position) while the recount is in flight.
        const count = cache.getRowCount();
        if (count !== undefined) setWindowedRowCount(count);
        setWindowedCountPending(count === undefined && cache.isRowCountPending());
        setWindowedTick((t) => t + 1);
      },
      onError: (error) => {
        if (onErrorRef.current) onErrorRef.current(error);
        else if (typeof process !== 'undefined' && process.env?.NODE_ENV !== 'production') console.error('[ogrid] windowed data source failed', error);
      },
    });
    windowedCacheRef.current = cache;
    return () => {
      cache.dispose();
      if (windowedCacheRef.current === cache) windowedCacheRef.current = null;
    };
    // Re-create the cache only when the data source identity or mode changes.
  }, [isServerSide, isWindowed, dataSourceVersion, dataSourceRef, onErrorRef]);

  // Re-fetch the row count whenever sort or filters change, on refresh, and
  // for a freshly created cache (dataSource swap), then re-request the window
  // the grid last asked for: setContext drops every cached row, and the
  // grid's own requestWindow effect only re-runs when the visible range moves.
  //
  // Depend on a content key, not `stableFilters` identity. Not every caller
  // guarantees a referentially stable filters object across renders; keying the
  // effect on identity would re-run it every render, and each run calls
  // `cache.setContext` -> `invalidate` -> `onChange` -> `setWindowedTick`,
  // producing an infinite render loop. A content string only changes when the
  // filters actually change.
  const windowedFiltersKey = JSON.stringify(stableFilters);
  const lastWindowRef = useRef<{ start: number; end: number } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: stableFilters is intentionally tracked via its content key windowedFiltersKey (see note above) to avoid an identity-driven render loop; isWindowed, refreshCounter and dataSourceVersion are deliberate re-run triggers (this effect runs after the cache-creation effect above, so a swapped source gets the current context)
  useEffect(() => {
    const cache = windowedCacheRef.current;
    if (!cache) return;
    cache.setContext({
      sort: sort.field ? { field: sort.field, direction: sort.direction } : undefined,
      sortModel: sortLevels.slice(),
      filters: stableFilters,
      quickFilter,
    });
    const last = lastWindowRef.current;
    if (last) cache.ensureRange(last.start, last.end);
    // stableFilters is read but intentionally excluded from deps in favour of
    // windowedFiltersKey (its content-stable string form).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isWindowed, sort.field, sort.direction, sortKey, windowedFiltersKey, quickFilter, refreshCounter, dataSourceVersion]);

  const requestWindow = useCallback((start: number, end: number) => {
    lastWindowRef.current = { start, end };
    windowedCacheRef.current?.ensureRange(start, end);
  }, []);
  const getWindowedRow = useCallback(
    (index: number): WindowedRow<T> =>
      windowedCacheRef.current?.getRow(index) ?? { status: 'loading' },
    []
  );
  const retryWindowedRow = useCallback((index: number) => {
    windowedCacheRef.current?.retry(index);
  }, []);
  const pinWindowedRow = useCallback((index: number | null) => {
    windowedCacheRef.current?.pinRow(index);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: windowedTick is a deliberate invalidation trigger so consumers re-read cached rows after a fetch resolves; it is not read inside the memo
  const windowed = useMemo<WindowedDataState<T> | null>(() => {
    if (!isWindowed) return null;
    // Sparse, index-addressed snapshot of the loaded rows (holes where rows
    // are still loading). Keyboard navigation, clipboard, editing and row
    // selection read rows by absolute index, so they work over this window.
    const loadedRows: T[] = [];
    loadedRows.length = windowedRowCount;
    const loadedRowIndexes: number[] = [];
    windowedCacheRef.current?.forEachLoadedRow((row, index) => {
      if (index < windowedRowCount) {
        loadedRows[index] = row;
        loadedRowIndexes.push(index);
      }
    });
    return {
      rowCount: windowedRowCount,
      getRow: getWindowedRow,
      requestWindow,
      retryRow: retryWindowedRow,
      pinRow: pinWindowedRow,
      loadedRows,
      loadedRowIndexes: loadedRowIndexes.sort((a, b) => a - b),
    };
    // windowedTick is a dependency so consumers re-read rows after a fetch resolves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isWindowed, windowedRowCount, windowedTick, getWindowedRow, requestWindow, retryWindowedRow, pinWindowedRow]);

  // Server-side: hidden rows drop out of the fetched page (the source's total stays as reported).
  const serverShown = useMemo(
    () => applyHiddenRows(serverItems, isWindowed ? null : hiddenRowIds, getRowIdRef.current),
    [serverItems, isWindowed, hiddenRowIds, getRowIdRef],
  );
  const lastResultRef = useRef<typeof asyncItems>(null);
  // The last rows stay until the worker has the new ones.
  const clientResult = clientItemsAndTotal ?? asyncItems ?? (useWorker ? lastResultRef.current : null);
  lastResultRef.current = clientResult;
  const displayItems = isClientSide && clientResult ? clientResult.items : serverShown.rows;
  const hiddenRowGaps = isClientSide ? (clientResult?.gaps ?? null) : serverShown.gaps;
  const allFilteredItems = isClientSide && clientResult ? clientResult.all : EMPTY_ROWS as T[];
  const displayTotalCount = isWindowed
    ? windowedRowCount
    : isClientSide && clientResult
      ? clientResult.totalCount
      : serverTotalCount;

  // Fire onFirstDataRendered once when the grid first has data
  const onFirstDataRenderedRef = useLatestRef(onFirstDataRendered);
  const firstDataRenderedRef = useRef(false);
  // A windowed source is as long as its row count from the start: wait for a row.
  const hasRows = windowed ? !!windowed.loadedRows?.some(() => true) : displayItems.length > 0;
  useEffect(() => {
    if (!firstDataRenderedRef.current && hasRows) {
      firstDataRenderedRef.current = true;
      onFirstDataRenderedRef.current?.();
    }
  }, [hasRows, onFirstDataRenderedRef]);

  const refreshData = useCallback(() => setRefreshCounter((prev) => prev + 1), []);

  return {
    sourceGeneration: source.generation,
    staleServerRows: isServerSide && !isWindowed && serverPage !== null && serverPage.request !== request,
    displayItems,
    allFilteredItems,
    displayTotalCount,
    // Without a row count there is nothing to show the rows of a windowed source in.
    serverLoading: isWindowed ? windowedCountPending && windowedRowCount === 0 : serverLoading,
    workerPending: isClientSide && useWorker && clientResult === null,
    refreshData,
    windowed,
    hiddenRowGaps,
  };
}
