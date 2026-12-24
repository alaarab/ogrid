import { processClientSideData } from '@alaarab/ogrid-core';
import type {
  IDataSource,
  IPageResult,
  IFetchParams,
  IColumnDef,
  IColumnGroupDef,
  RowSelectionMode,
  ISideBarDef,
} from '@alaarab/ogrid-core';
import { DEMO_PROJECT_COUNT } from './demoConfig';
import { makeDemoColumns, makeDemoProjects } from './demoData';
import type { Project } from './demoData';
import type { ExampleFeatureFlags } from './queryFlags';

const SERVER_DELAY_MS = 25;
const FORMULA_BUDGET_COLUMN_INDEX = 6;

export interface ProjectExampleScenario {
  columns: Array<IColumnDef<Project> | IColumnGroupDef<Project>>;
  data: Project[];
  dataSource?: IDataSource<Project>;
  defaultPageSize: number;
  formulas: boolean;
  cellReferences: boolean;
  initialFormulas?: Array<{ col: number; row: number; formula: string }>;
  rowSelection: RowSelectionMode;
  serverSide: boolean;
  sideBar: boolean | ISideBarDef;
  fullScreen: boolean;
  responsiveColumns: boolean;
  density: 'compact' | 'normal' | 'comfortable';
  /** Set by `?virtual`: virtual-scroll every row in one viewport. */
  virtualScroll?: { enabled: boolean; columns?: boolean; rowHeight: number; paginate: boolean };
}

/** Rows in the `?virtual` example. */
const VIRTUAL_PROJECT_COUNT = 5000;

/** A virtual grid needs a bounded height to scroll within. */
export const VIRTUAL_GRID_HOST_STYLE = { height: 520, display: 'flex', flexDirection: 'column' } as const;

function createAbortError(): Error {
  try {
    return new DOMException('The operation was aborted.', 'AbortError');
  } catch {
    const error = new Error('The operation was aborted.');
    error.name = 'AbortError';
    return error;
  }
}

function waitForServerTick(signal?: AbortSignal, ms = SERVER_DELAY_MS): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      globalThis.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(createAbortError());
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * `?pinned` pins the first column left and the last column right; `?columnGroups`
 * wraps the columns in two group headers. Both exist so the e2e suite can check
 * borders around sticky columns and group header rows. `?numberFilter` gives
 * Budget a number filter (=, <, >, between, ...).
 */
function arrangeColumns(
  columns: IColumnDef<Project>[],
  flags: ExampleFeatureFlags,
): Array<IColumnDef<Project> | IColumnGroupDef<Project>> {
  const filtered = flags.numberFilter
    ? columns.map((col): IColumnDef<Project> => (col.columnId === 'budget' ? { ...col, filterable: { type: 'number' } } : col))
    : columns;
  const leaves = flags.pinned
    ? filtered.map((col, i): IColumnDef<Project> => {
      if (i === 0) return { ...col, pinned: 'left' };
      if (i === columns.length - 1) return { ...col, pinned: 'right' };
      return col;
    })
    : filtered;
  if (!flags.columnGroups) return leaves;
  return [
    { headerName: 'Project', children: leaves.slice(0, 4) },
    { headerName: 'Details', children: leaves.slice(4) },
  ];
}

function getStringFilterOptions(items: Project[], field: string): string[] {
  const values = items
    .map((item) => item[field as keyof Project])
    .filter((value): value is string => typeof value === 'string' && value.length > 0);

  return Array.from(new Set(values)).sort((a, b) => a.localeCompare(b));
}

function createProjectDataSource(
  items: Project[],
  columns: IColumnDef<Project>[],
): IDataSource<Project> {
  return {
    async fetchPage(params: IFetchParams): Promise<IPageResult<Project>> {
      await waitForServerTick(params.signal);

      const processed = processClientSideData(
        items,
        columns,
        params.filters,
        params.sort?.field,
        params.sort?.direction,
      );
      const start = (params.page - 1) * params.pageSize;

      return {
        items: processed.slice(start, start + params.pageSize),
        totalCount: processed.length,
      };
    },
    async fetchFilterOptions(field: string): Promise<string[]> {
      await waitForServerTick(undefined, 10);
      return getStringFilterOptions(items, field);
    },
  };
}

export function createProjectExampleScenario(
  flags: ExampleFeatureFlags,
): ProjectExampleScenario {
  const formulas = !flags.serverSide;
  const cellReferences = !flags.serverSide;
  const data = makeDemoProjects(flags.virtualScroll ? VIRTUAL_PROJECT_COUNT : DEMO_PROJECT_COUNT);
  const columns = makeDemoColumns<Project>({ formulaMode: formulas });
  const initialFormulas = formulas
    ? [
      { col: FORMULA_BUDGET_COLUMN_INDEX, row: 0, formula: '=20+20' },
      { col: FORMULA_BUDGET_COLUMN_INDEX, row: 1, formula: '=21+21' },
      { col: FORMULA_BUDGET_COLUMN_INDEX, row: 2, formula: '=AVERAGE(G1:G2)' },
    ]
    : undefined;

  return {
    columns: arrangeColumns(columns, flags),
    data,
    dataSource: flags.serverSide ? createProjectDataSource(data, columns) : undefined,
    defaultPageSize: 100,
    formulas,
    cellReferences,
    initialFormulas,
    rowSelection: flags.rowSelection ? 'multiple' : 'none',
    serverSide: flags.serverSide,
    sideBar: { position: 'right', defaultPanel: 'filters' },
    fullScreen: true,
    responsiveColumns: !flags.virtualColumns,
    density: 'normal',
    virtualScroll: flags.virtualScroll || flags.virtualColumns
      ? { enabled: flags.virtualScroll, columns: flags.virtualColumns, rowHeight: 36, paginate: !flags.virtualScroll }
      : undefined,
  };
}
