import type { IDataValidationRule, IDataValidationContext, OnValidationFail } from '@alaarab/ogrid-core';
import type { FormulaEngine } from '@alaarab/ogrid-core/formula';
import type { FilterOption, ICellConditionalFormat, IConditionalFormatRule } from '@alaarab/ogrid-core';
import type { ReactNode } from 'react';
import type { IColumnDef, IColumnGroupDef, ICellValueChangedEvent } from './columnTypes';
import type { IColumnDefinition } from './columnTypes';
import type { GridMenuItems, IHeaderMenuContext, IColumnMenuContext } from './gridMenuTypes';
import type { IFormulaFunction, IFormulaLimits, IRecalcResult, IGridDataAccessor, IAuditEntry, IAuditTrail, IResponsiveColumnsConfig, WindowedRow, PageSize, IFormulaRowMap, ISheetReferenceRange, IHiddenGaps, IRowOrderChange } from '@alaarab/ogrid-core';

// Re-export all shared types and functions from core (no React-specific changes)
export type {
  RowId,
  UserLike,
  UserLikeInput,
  FilterValue,
  MultiSelectFilterMode,
  IFilters,
  ISortModelItem,
  SortModel,
  IFetchParams,
  IPageResult,
  IRowWindowParams,
  IRowWindowResult,
  IRowQueryContext,
  IWindowedDataSource,
  IDataSource,
  IGridColumnState,
  IColumnVisibilityState,
  RowSelectionMode,
  IRowSelectionChangeEvent,
  StatusBarPanel,
  IStatusBarProps,
  IActiveCell,
  ISelectionRange,
  IMergedCell,
  ICellNote,
  SideBarPanelId,
  ISideBarDef,
  ISheetDef,
  IVirtualScrollConfig,
  IColumnReorderConfig,
  ICellSelection,
  IGridView,
  IOGridApi,
  IRowsChangeEvent,
  IRowOrderChange,
} from '@alaarab/ogrid-core';

export { toUserLike, isInSelectionRange, normalizeSelectionRange, isWindowedDataSource } from '@alaarab/ogrid-core';

// Import types needed by React-specific interfaces below
import type {
  RowId,
  UserLike,
  IFilters,
  ISortModelItem,
  FilterValue,
  RowSelectionMode,
  IRowSelectionChangeEvent,
  IStatusBarProps,
  IDataSource,
  ISideBarDef,
  ISheetDef,
  IVirtualScrollConfig,
  IMergedCell,
  ICellNote,
  IRowsChangeEvent,
  IColumnVisibilityState,
  ICellSelection,
  IGridView,
  IOGridApi,
} from '@alaarab/ogrid-core';

// --- Structure edits ---

/**
 * Event payload when a column is inserted or deleted (the `insertColumn` /
 * `deleteColumn` API, the context or column header menu, or undo/redo).
 */
export interface IColumnsChangeEvent<T> {
  /** Whether the column was inserted or deleted. */
  type: 'insert' | 'delete';
  /** The inserted or deleted column (the first change in a bulk action). */
  column: IColumnDef<T>;
  /** All columns in a bulk action, in operation order. One event covers the entire action. */
  changes?: Array<{ column: IColumnDef<T>; index: number }>;
  /**
   * Flat (leaf) index of the column: where it now sits for an insert, where it
   * sat before a delete. Formula column letters follow this index.
   */
  index: number;
  /** The complete `columns` value after the change. Pass it to your state setter. */
  columns: (IColumnDef<T> | IColumnGroupDef<T>)[];
}

/**
 * Structure-edit actions the table's menus call (OGrid builds these when
 * `allowStructureEdits` is on). Rows are addressed by record, columns by id.
 */
export interface IGridStructureActions<T> {
  /** True when rows can be inserted from the menu (client-side data and a `createRow` prop). */
  canInsertRows: boolean;
  /** True when rows can be deleted (client-side data). */
  canDeleteRows: boolean;
  /** True when columns can be inserted and deleted (an `onColumnsChange` handler). */
  canEditColumns: boolean;
  /** Insert `count` new rows before (`above`) or after (`below`) `item` in the data. */
  insertRowsNear: (item: T, position: 'above' | 'below', count: number) => void;
  /** Delete these rows. */
  deleteRows: (rowIds: RowId[]) => void;
  /** Insert `count` blank columns left or right of `columnId`. */
  insertColumnsNear: (columnId: string, side: 'left' | 'right', count: number) => void;
  /** Delete these columns (one undo step). */
  deleteColumns: (columnIds: string[]) => void;
}

/**
 * Hide/unhide actions the table's menus and gap markers call (OGrid builds
 * these when `allowHiding` is on).
 */
/** Menu wiring OGrid hands its table: the header corner menu, column menu extras and fullscreen. */
export interface IGridMenusConfig {
  /** Show the header corner menu button. */
  corner: boolean;
  cornerItems?: GridMenuItems<IHeaderMenuContext>;
  columnItems?: GridMenuItems<IColumnMenuContext>;
  /** Column visibility for the Columns checklist; null hides it. */
  columnChooser: {
    columns: IColumnDefinition[];
    visibleColumns: Set<string>;
    onVisibilityChange: (columnId: string, visible: boolean) => void;
    onSetVisibleColumns?: (columns: Set<string>) => void;
  } | null;
  /** Fullscreen state for the menu items and the shortcut; null hides them. */
  fullScreen: { isFullScreen: boolean; setFullScreen: (next: boolean) => void } | null;
  /** Restores default column visibility and order (the table clears widths itself). */
  resetColumns: () => void;
  /** Normalized shortcut, or null when off. */
  fullScreenShortcut: string | null;
}

export interface IGridHidingActions {
  /** Hide these columns (at least one column always stays visible). */
  hideColumns: (columnIds: string[]) => void;
  /** Show these columns again. */
  unhideColumns: (columnIds: string[]) => void;
  /** Hide these rows. Absent when rows can't be hidden (a windowed data source). */
  hideRows?: (rowIds: RowId[]) => void;
  /** Show these rows again. */
  unhideRows?: (rowIds: RowId[]) => void;
  /** Hidden rows around the displayed rows, keyed by the displayed row's id. */
  hiddenRowGaps?: IHiddenGaps<RowId>;
}

/**
 * Freeze-panes state and actions the cell context menu calls (OGrid builds
 * these when `allowFreeze` is on). `setFreeze(rows, columns)` applies both
 * counts at once, like Excel's Freeze Panes commands.
 */
export interface IGridFreezeActions {
  /** Currently frozen displayed rows. */
  frozenRows: number;
  /** Currently frozen leading visible columns (pinned left). */
  frozenColumns: number;
  /** Freeze `rows` rows and `columns` columns (`0, 0` unfreezes). */
  setFreeze: (rows: number, columns: number) => void;
}

/** A formula engine that the host runs, see `formulaEngine`. */
export interface IHostFormulaEngine {
  engine: FormulaEngine;
  /** The sheet that the grid shows, in an engine that holds the formulas of several. */
  sheet?: string;
  /** The data of the sheet, for conditional formats and validation with formulas. */
  accessor: IGridDataAccessor;
  /** Change it when results changed, so that the grid shows them. */
  version: number;
}

/** Cells that got another place, by column in `columns` and row in `data`. */
export interface ICellsMovedEvent {
  cells: Array<{ from: { col: number; row: number }; to: { col: number; row: number } }>;
}

/** How much is missing for cells that are being pasted past the end of the grid. */
export interface IPasteOverflowEvent { rows: number; columns: number }

/** Cells that got what others have, by column in `columns` and row in `data`. */
export interface ICellsCopiedEvent {
  cells: Array<{ from: { col: number; row: number }; to: { col: number; row: number } }>;
  /** The sheet they were copied from, when that isn't the one they are on. */
  sheet?: string;
}

/** @internal The grid's edit path and undo history, handed to OGrid's imperative API. */
export interface IGridEditBridge<T> {
  /**
   * Commit `value` to a cell as an edit (value parser, onCellValueChanged,
   * undo, formulas). `sheetRow` is the record's formula row, or -1 when unknown.
   * Returns false when the column is unknown or the value parser rejects it.
   */
  setCellValue: (item: T, columnId: string, value: unknown, sheetRow: number) => boolean;
  /** Add a step to the grid's undo history. No-op when the host owns undo (`onUndo`). */
  recordUndoable: (action: { undo: () => void; redo: () => void }) => void;
}

// --- OGrid / useOGrid ---

/**
 * The event handed to `onCellDrop`: an HTML5 drop onto a cell. `text` is the
 * plain-text flavor of the drag, `files` any files it carried, and `event` the
 * native drop event (read other `dataTransfer` flavors from it).
 */
export interface ICellDropEvent<T> {
  rowId: RowId;
  columnId: string;
  dataTransfer: DataTransfer | null;
  files: File[];
  text: string;
  event: DragEvent;
  /** The row the drop landed on. */
  item: T;
  /** Display index the drop landed on. */
  rowIndex: number;
}

/** Base props shared by both client-side and server-side OGrid modes. */
export interface IDataValidationProps<T> {
  dataValidations?: IDataValidationRule<T>[];
  onDataValidationsChange?: (rules: IDataValidationRule<T>[]) => void;
  allowValidationEditing?: boolean;
  /** Outline existing invalid cells with red ellipses. */
  circleInvalidData?: boolean;
  onValidationFail?: OnValidationFail<T>;
  /** Optional external source resolver, primarily for workbook integration. */
  validationSourceResolver?: IDataValidationContext<T>['resolveSource'];
}

interface IOGridBaseProps<T> extends IDataValidationProps<T> {
  columns: (IColumnDef<T> | IColumnGroupDef<T>)[];
  getRowId: (item: T) => RowId;

  page?: number;
  pageSize?: PageSize;
  sort?: { field: string; direction: 'asc' | 'desc' };
  filters?: IFilters;
  visibleColumns?: Set<string>;
  isLoading?: boolean;

  onPageChange?: (page: number) => void;
  onPageSizeChange?: (size: PageSize) => void;
  /** Called with the primary sort level whenever the sort changes (`{ field: '' }` when cleared). */
  onSortChange?: (sort: { field: string; direction: 'asc' | 'desc' }) => void;
  /**
   * Controlled multi-level sort, primary first. Takes precedence over `sort`.
   * Shift+click on a header (or "Add to sort" in the column menu) adds levels.
   */
  sortModel?: ISortModelItem[];
  /** Called with every sort level whenever the sort changes (alongside `onSortChange`). */
  onSortModelChange?: (sortModel: ISortModelItem[]) => void;
  onFiltersChange?: (filters: IFilters) => void;
  onVisibleColumnsChange?: (cols: Set<string>) => void;
  columnVisibility?: IColumnVisibilityState;
  defaultColumnVisibility?: IColumnVisibilityState;
  onColumnVisibilityChange?: (state: IColumnVisibilityState) => void;
  columnOrder?: string[];
  onColumnOrderChange?: (order: string[]) => void;
  /** Called when a column is resized by the user. */
  onColumnResized?: (columnId: string, width: number) => void;
  /** Called when a column is pinned or unpinned. */
  onColumnPinned?: (columnId: string, pinned: 'left' | 'right' | null) => void;
  editable?: boolean;
  /** Enable spreadsheet-like cell selection (active cell, range, fill handle, clipboard, context menu). Default: true. */
  cellSelection?: boolean;
  /** Called when other cells are selected, also when sorting puts other rows in their place. */
  onCellSelectionChange?: (selection: ICellSelection | null) => void;
  onCellValueChanged?: (event: ICellValueChangedEvent<T>) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;

  rowSelection?: RowSelectionMode;
  selectedRows?: Set<RowId>;
  onSelectionChange?: (event: IRowSelectionChangeEvent<T>) => void;

  /** Show Excel-style row numbers column at the start of the grid (1, 2, 3...). Default: false. */
  showRowNumbers?: boolean;

  /** Enable Excel-style cell references: column letter headers (A, B, C...), row number gutter, and a name box showing the active cell (e.g. "A1"). Implies showRowNumbers. */
  cellReferences?: boolean;
  /**
   * Number of the first row of `data`, in row numbers, references and formulas.
   * Pass 2 when row 1 of the sheet holds the column names: formulas then find
   * the names there, or what `formulaDataAccessor` has. Coordinates of cells and
   * ranges (`initialFormulas`, conditional formats, validation rules) count from
   * the first row of the sheet as well. Default: 1.
   */
  firstRowNumber?: number;

  statusBar?: boolean | IStatusBarProps;

  defaultPageSize?: PageSize;
  defaultSortBy?: string;
  defaultSortDirection?: 'asc' | 'desc';
  /** Initial multi-level sort (uncontrolled). Takes precedence over `defaultSortBy`; `[]` starts unsorted. */
  defaultSortModel?: ISortModelItem[];

  toolbar?: ReactNode;
  /** Secondary toolbar row rendered below the primary toolbar (e.g. active filter chips). */
  toolbarBelow?: ReactNode;
  emptyState?: { message?: ReactNode; render?: () => ReactNode };
  entityLabelPlural?: string;
  className?: string;
  /** Where the column chooser renders.
   *  - `true` or `'toolbar'` (default): column chooser button in the toolbar strip.
   *  - `'sidebar'`: column chooser only available via the sidebar columns panel.
   *  - `'external'`: the grid renders no chooser; the consumer renders the
   *    standalone `<ColumnChooser>` themselves (e.g. next to an "N total" line)
   *    and lifts visibility via `visibleColumns` / `onVisibleColumnsChange`.
   *  - `false`: column chooser hidden entirely. */
  columnChooser?: boolean | 'toolbar' | 'sidebar' | 'external';

  layoutMode?: 'content' | 'fill';

  /** When true, horizontal scrolling is suppressed (overflow-x hidden). */
  suppressHorizontalScroll?: boolean;

  /** When true (default), header row sticks to the top of the scroll container. */
  stickyHeader?: boolean;
  /**
   * Merged cells (Excel "Merge Cells"). Each anchor cell spans `rowSpan`
   * displayed rows and `colSpan` visible columns; covered cells are not
   * rendered. Navigation, selection, copy and editing treat the block as one
   * cell (the anchor). Merges that no longer fit the view (anchor filtered out
   * or on another page, span past the end, across pinned columns or frozen
   * rows) are clipped or dropped rather than misdrawn.
   */
  mergedCells?: IMergedCell[];
  /**
   * Keep the first N displayed rows visible below the header while the body
   * scrolls vertically (Excel "Freeze Top Rows"). Works with pinned columns
   * and virtual scrolling. Default: 0.
   */
  frozenRows?: number;
  /** Initial frozen rows when `frozenRows` is not controlled. */
  defaultFrozenRows?: number;
  /** Called when the user changes the frozen row count (the Freeze menu). */
  onFrozenRowsChange?: (rows: number) => void;
  /**
   * Freeze the first N visible columns to the left while the body scrolls
   * horizontally, like Excel's Freeze First Column. Implemented with column
   * pinning (`pinned: 'left'`). Controlled when set; `defaultFrozenColumns`
   * seeds the uncontrolled case. Default: 0.
   */
  frozenColumns?: number;
  /** Initial frozen columns when `frozenColumns` is not controlled. */
  defaultFrozenColumns?: number;
  /** Called when the user changes the frozen column count (the Freeze menu). */
  onFrozenColumnsChange?: (columns: number) => void;
  /**
   * Show Freeze panes / Freeze top row / Freeze first column / Unfreeze panes
   * in the cell context menu, like Excel's View → Freeze Panes. The active
   * cell (or selection) decides what Freeze panes freezes. Default: false.
   */
  allowFreeze?: boolean;
  /**
   * Excel-style Find & Replace. Ctrl+F (Cmd+F) opens Find and Ctrl+H opens
   * Replace while the grid has focus; the browser's own find is untouched
   * when it doesn't. Searches every filtered row across pages. Replace runs
   * through each column's `valueParser` and `onCellValueChanged`, skips
   * read-only cells, and Replace all is one undo step. Default: false.
   */
  findReplace?: boolean;
  /**
   * Quick filter: one search over the whole grid. A row is kept when every
   * whitespace-separated term appears in one of its visible columns (raw value
   * or displayed text, case-insensitive), on top of the column filters.
   * Controlled when set; pair with `onQuickFilterChange`. With a `dataSource`
   * the text is passed as `quickFilter` in fetch params for the server to apply.
   */
  quickFilter?: string;
  /** Starting quick filter text when `quickFilter` is not controlled. */
  defaultQuickFilter?: string;
  /** Called with the new text when the search box (or the API) changes the quick filter. */
  onQuickFilterChange?: (text: string) => void;
  /**
   * Extra text per row for the quick filter to search besides the visible
   * columns, such as comments or fields with no column. Client-side only; a
   * `dataSource` applies `quickFilter` on the server. A new function
   * re-filters, so wrap it in `useCallback` (or define it outside the
   * component) and give it new dependencies when what it returns changes.
   */
  getQuickFilterText?: (row: T) => string | null | undefined;
  /**
   * Show a search box for the quick filter at the start of the toolbar.
   * Pass an object to set its `placeholder` or `ariaLabel`. Default: false.
   */
  quickFilterBox?: boolean | { placeholder?: string; ariaLabel?: string };
  /**
   * Excel-style conditional formatting rules (highlight rules, color scales,
   * data bars, icon sets). Statistics cover the full client-side data (the
   * current page for server-side grids). `formula` rules need `formulas`.
   */
  conditionalFormats?: IConditionalFormatRule<T>[];

  /**
   * Excel-style cell notes (controlled). Each note sits on (`rowId`,
   * `columnId`), shows a red corner marker and opens on hover or focus. Pair
   * with `onCellNotesChange` to make it editable.
   */
  cellNotes?: ICellNote[];
  /** Initial notes when `cellNotes` is not controlled. */
  defaultCellNotes?: ICellNote[];
  /** Called with the full notes array after a note is added, edited or deleted. */
  onCellNotesChange?: (notes: ICellNote[]) => void;
  /**
   * Let users add, edit and delete notes (context menu New/Edit/Delete note,
   * Shift+F2). Defaults to true when `onCellNotesChange` is set. Without
   * `cellNotes`, the grid keeps the notes itself (uncontrolled).
   */
  cellNotesEditable?: boolean;
  /** Author stamped on notes the user creates. */
  cellNoteAuthor?: string;

  /** When true, shows a fullscreen toggle button in the toolbar. Default: false. */
  fullScreen?: boolean;
  /**
   * Controlled fullscreen state. Leave undefined to let the grid keep it.
   * Works without `fullScreen` too, for an app's own toggle.
   */
  isFullScreen?: boolean;
  /** Called when the toolbar button or Escape enters or leaves fullscreen. */
  onFullScreenChange?: (isFullScreen: boolean) => void;
  /**
   * Key that toggles fullscreen while the grid has focus and no cell is being
   * edited, e.g. `'f'` or `'Shift+F'` (`Mod` is Ctrl or Cmd). A plain key is
   * skipped on an editable cell, where typing starts an edit. Active when
   * fullscreen is reachable (`fullScreen`, `headerMenu` or `isFullScreen`).
   * Default: `'f'`. `false` turns it off.
   */
  fullScreenShortcut?: string | false;
  /**
   * Settings button in the top-right corner of the header row. Its menu holds
   * Columns (a searchable show/hide checklist), Full screen and Autosize all
   * columns. With it on, the toolbar's column chooser is dropped unless
   * `columnChooser` is set, so a grid with no other toolbar content shows no
   * toolbar row. Default: false.
   */
  headerMenu?: boolean;
  /**
   * Called after the corner menu's Reset columns has restored default column
   * visibility, order and widths, e.g. to clear saved column state. Visibility
   * and order changes also go through their own callbacks; widths have none.
   */
  onColumnsReset?: () => void;
  /**
   * Items for the header corner menu. An array is added after the built-in
   * items (`columns`, `fullScreen`, `autosizeAll`, `resetColumns`); a function gets the
   * built-in items and returns the full list, so it can hide or reorder them.
   * Items with `items` open a submenu.
   */
  headerMenuItems?: GridMenuItems<IHeaderMenuContext>;
  /**
   * Items for each column's menu (the header options button and right-click).
   * Same shapes as `headerMenuItems`; the function also gets the column id.
   */
  columnMenuItems?: GridMenuItems<IColumnMenuContext>;

  /** Side bar configuration. `true` shows default panels (columns + filters). Pass ISideBarDef for options. */
  sideBar?: boolean | ISideBarDef;

  /** Page size options shown in the pagination dropdown. Include the literal `'all'` to offer an "All" entry that shows every filtered row on one page. Default: [10, 25, 50, 100]. */
  pageSizeOptions?: PageSize[];

  /** Enable column reordering via drag-and-drop on header cells. Default: false. */
  columnReorder?: boolean;

  /**
   * Drag rows by their row-number handle to reorder them (row numbers are shown
   * automatically). Disabled while a sort is active. `onRowOrderChange` receives
   * the new order; without it the grid keeps the reordered display itself
   * (uncontrolled). Ctrl/Cmd+Shift+Up/Down moves the selected rows from the
   * keyboard. Default: false.
   */
  rowDragging?: boolean;
  /** Called with the complete new row order after a row drag or keyboard reorder. */
  onRowOrderChange?: (event: IRowOrderChange<T>) => void;
  /**
   * Drag the selection border to move the selected cells (Ctrl/Cmd to copy),
   * through the same value path as cut/paste: value parsers, formula-reference
   * shifting and undo all apply. Default: false.
   */
  rangeMove?: boolean;
  /**
   * Accept HTML5 drops onto cells. With `onCellDrop`, the handler receives the
   * drop and the grid writes nothing; without it, dropped plain text is written
   * through the normal edit path. Default: false.
   */
  cellDrop?: boolean;
  /** Called when content is dropped onto a cell (see `cellDrop`). */
  onCellDrop?: (event: ICellDropEvent<T>) => void;

  /**
   * Enable responsive column hiding. Columns with `responsivePriority` are
   * auto-hidden when the container narrows below breakpoint thresholds.
   * - `true`: use default breakpoints (576/768/992/1200px)
   * - `IResponsiveColumnsConfig`: custom breakpoints
   * - `false` / omitted: disabled
   */
  responsiveColumns?: boolean | IResponsiveColumnsConfig;

  /** Virtual scrolling configuration. When provided, only visible rows are rendered for large datasets. */
  virtualScroll?: IVirtualScrollConfig;

  /** Fixed row height in pixels. Overrides default row height (36px). */
  rowHeight?: number;

  /** Cell spacing/density preset. Controls cell padding throughout the grid. Default: 'normal'. */
  density?: 'compact' | 'normal' | 'comfortable';

  /**
   * Offload sorting to a Web Worker to avoid blocking the main thread.
   * - `true`: always use worker sort
   * - `'auto'`: use worker sort when data.length > 5000
   * - `false` (default): use synchronous sort
   * Columns with custom `compare` functions fall back to synchronous sort.
   */
  workerSort?: boolean | 'auto';

  /** Fires once when the grid first renders with data (useful for restoring column state). */
  onFirstDataRendered?: () => void;

  /** Called when a data source fails, or when the formula engine can't be loaded. */
  onError?: (error: unknown) => void;

  /** Called when reading the system clipboard fails on paste (e.g. permission denied). The paste is abandoned. */
  onClipboardError?: (error: unknown) => void;

  /** Called when a cell renderer or custom editor throws an error. */
  onCellError?: (error: Error, errorInfo: React.ErrorInfo) => void;

  /** Enable Excel-like formula support. When true, cells starting with '=' are treated as formulas. Default: false. */
  formulas?: boolean;
  /** Initial formulas to load when the formula engine initializes. */
  initialFormulas?: Array<{ col: number; row: number; formula: string }>;
  /** Called when formula recalculation produces updated cell values (e.g. cascade from an edited cell). */
  onFormulaRecalc?: (result: IRecalcResult) => void;
  /** Custom formula functions to register with the formula engine (e.g. { MYFUNC: { minArgs: 1, maxArgs: 1, evaluate: ... } }). */
  formulaFunctions?: Record<string, IFormulaFunction>;
  /** Named ranges for the formula engine: name  to  cell/range ref string (e.g. { Revenue: 'A1:A10' }). */
  namedRanges?: Record<string, string>;
  /** Per-formula limits (cells read per formula, work budget). Defaults suit large grids; lower them for untrusted imported workbooks. Read when the formula engine is created. */
  formulaLimits?: IFormulaLimits;
  /** Sheet accessors for cross-sheet formula references (e.g. { Sheet2: accessor }). */
  sheets?: Record<string, IGridDataAccessor>;
  /** Full local worksheet access in formula coordinates, including cells outside the loaded grid. */
  formulaDataAccessor?: IGridDataAccessor;
  /**
   * A formula engine that you run yourself, for example one that calculates a
   * whole workbook. The grid only reads it. Needs `formulas` and `onUndo`:
   * formulas arrive in `onCellValueChanged` as text. `namedRanges` is still
   * used, for editing; the other formula props are not.
   */
  formulaEngine?: IHostFormulaEngine;
  /**
   * Called when cells were cut and pasted, or dragged elsewhere, after their
   * values were reported. Update the references to them in your formulas; the
   * grid does so by itself without this handler.
   */
  onCellsMoved?: (event: ICellsMovedEvent) => void;
  /**
   * Called when cells were copied and pasted, filled, or dragged with Ctrl,
   * after their values were reported. Copy along what else your cells have,
   * such as formatting. Not called for "paste values only", or for what comes
   * from elsewhere than this grid. With a `formulaEngine`, all grids that use
   * it count as one.
   */
  onCellsCopied?: (event: ICellsCopiedEvent) => void;
  /**
   * Called before cells are pasted that don't fit below or right of where they
   * go. Add rows or columns at the end, and return a promise if that takes
   * time: the paste goes on afterwards. Without this handler, and for what
   * still doesn't fit, the cells past the end are left out.
   */
  onPasteOverflow?: (event: IPasteOverflowEvent) => void | Promise<void>;

  /**
   * Spreadsheet-style structure editing from the UI: the cell context menu gets
   * "Insert row above/below", "Delete row", "Insert column left/right" and
   * "Delete column", and the column header menu gets the column items.
   * Changes are reported through `onRowsChange` / `onColumnsChange` and are
   * undoable. The `insertRows`/`deleteRows`/`insertColumn`/`deleteColumn` API
   * works without this flag. Default: false.
   */
  allowStructureEdits?: boolean;
  /**
   * Called when rows are inserted or deleted. `event.data` is the complete new
   * data array: `onRowsChange={(e) => setData(e.data)}`. Required to apply row
   * changes when you pass `data` (without `data`, rows set through
   * `setRowData` update in place).
   */
  onRowsChange?: (event: IRowsChangeEvent<T>) => void;
  /**
   * Called when a column is inserted or deleted. `event.columns` is the
   * complete new `columns` value: `onColumnsChange={(e) => setColumns(e.columns)}`.
   */
  onColumnsChange?: (event: IColumnsChangeEvent<T>) => void;
  /**
   * Builds a blank row for "Insert row" and `insertRows(index)` without rows.
   * It must give the row a new unique id. `index` is where the row goes in `data`.
   */
  createRow?: (index: number) => T;

  /**
   * Let users resize individual rows by dragging the bottom edge of a row
   * number (needs `showRowNumbers` or `cellReferences`). Not available with
   * virtual scrolling or a windowed data source, which need fixed row heights.
   * Default: false.
   */
  rowResize?: boolean;
  /** Row heights in pixels by row id. When set, the grid uses these (controlled) and reports drags through `onRowResized`. */
  rowHeights?: Record<string, number>;
  /** Called when the user finishes resizing a row. */
  onRowResized?: (rowId: RowId, height: number) => void;

  /**
   * Spreadsheet-style hiding from the UI: "Hide column" / "Unhide columns" in
   * the column header menu, "Hide row(s)" / "Unhide rows" (and "Hide columns"
   * for a whole-column or multi-column selection) in the cell context menu,
   * and a double-line marker where hidden columns or rows sit (click it to
   * unhide them). Hidden columns are the columns missing from `visibleColumns`;
   * hidden rows are `hiddenRowIds`. Default: false.
   */
  allowHiding?: boolean;
  /**
   * Hidden rows by id (controlled). Hidden rows are left out of the display,
   * keyboard navigation, copy, status-bar aggregations, row counts and paging,
   * and SUBTOTAL 101-111. They are hidden whether or not `allowHiding` is on.
   * Server-side, rows are hidden within each loaded page (the source's total
   * count is shown as-is); a windowed data source can't hide rows.
   */
  hiddenRowIds?: RowId[];
  /** Initially hidden rows when `hiddenRowIds` is not controlled. */
  defaultHiddenRowIds?: RowId[];
  /** Called when the user hides or unhides rows, with the complete new list. */
  onHiddenRowIdsChange?: (rowIds: RowId[]) => void;

  /** Sheet definitions for bottom tab bar. When set, renders Excel-style sheet tabs. */
  sheetDefs?: ISheetDef[];
  /** Currently active sheet id. */
  activeSheet?: string;
  /** What formulas call the sheet that the grid shows. Default: the name of the active sheet in `sheetDefs`. */
  sheetName?: string;
  /** Called when the user switches sheets. */
  onSheetChange?: (sheetId: string) => void;
  /** Called when the user clicks the add-sheet button. */
  onSheetAdd?: () => void;
  /** Rename a sheet: double-click its tab (or F2, or "Rename" in the tab menu) to edit the name inline. */
  onSheetRename?: (sheetId: string, name: string) => void;
  /** Reorder sheets by dragging tabs (or "Move left/right" in the tab menu). Receives every sheet id in the new order. */
  onSheetReorder?: (sheetIds: string[]) => void;
  /** Delete a sheet from the tab menu (right-click a tab, or Shift+F10). Not offered for the last sheet. */
  onSheetDelete?: (sheetId: string) => void;
  /** Set or clear (`undefined`) a sheet's tab color from the tab menu. */
  onSheetColorChange?: (sheetId: string, color: string | undefined) => void;

  'aria-label'?: string;
  'aria-labelledby'?: string;
  /** ID of an element that describes the grid. */
  'aria-describedby'?: string;
  /**
   * Texts read out by screen readers after sorting, editing, paging and
   * selecting rows, for example to translate them. Any left out keep their
   * English default. `false` turns the announcements off.
   */
  announcements?: IGridAnnouncements | false;
}

/** Texts for the grid's screen reader announcements. Return an empty string to skip one. */
export interface IGridAnnouncements {
  /** The sort changed; `columns` lists its levels, and is empty when sorting was removed. */
  sorted?: (columns: Array<{ name: string; direction: 'asc' | 'desc' }>) => string;
  /** A cell editor opened. `rowNumber` counts from 1 across pages. */
  editing?: (cell: { columnName: string; rowNumber: number }) => string;
  /** One cell changed. Values are as displayed; a blank cell gives an empty string. */
  valueChanged?: (change: { columnName: string; oldValue: string; newValue: string }) => string;
  /** Several cells changed at once (paste, fill). */
  cellsChanged?: (count: number) => string;
  /** The page or the page size changed. */
  pageChanged?: (rows: { from: number; to: number; total: number; page: number; pageCount: number }) => string;
  /** The selected rows changed. */
  rowsSelected?: (count: number) => string;
  /** The filters or the quick filter changed, and `count` rows are left. `isFiltered` is false once there are none anymore. */
  filtered?: (result: { count: number; isFiltered: boolean }) => string;
}

/** Client-side mode: pass a data array, or leave it out and fill the grid with `setRowData` of its API. */
export interface IOGridClientProps<T> extends IOGridBaseProps<T> {
  data?: T[];
  dataSource?: never;
  dataSourceKey?: never;
}

/** Server-side mode: pass a dataSource. */
export interface IOGridServerProps<T> extends IOGridBaseProps<T> {
  data?: never;
  dataSource: IDataSource<T>;
  /**
   * Identity of the data source. When set, the grid treats the source as
   * replaced (refetches, drops cached rows and filter options) only when this
   * key changes, so `dataSource` can be an inline object rebuilt every render.
   * The grid always calls the latest object's methods. When omitted, a new
   * plain object with identical own properties is the same source. Class
   * instances are compared by identity.
   */
  dataSourceKey?: string | number;
}

/** Props for the OGrid wrapper component (shared across Fluent, Material, Radix).
 *  Must provide either `data` (client-side) or `dataSource` (server-side), not both. */
export type IOGridProps<T> = IOGridClientProps<T> | IOGridServerProps<T>;

/** Props passed from useOGrid to the framework-specific DataGridTable. */
/**
 * Sparse, index-addressed row access for a windowed (lazy) data source.
 *
 * Produced by `useOGridDataFetching` when the `dataSource` implements the
 * windowed contract (`getRowCount` + `getRows`). The virtualized render path
 * reads `getRow(index)` for each visible row and calls `requestWindow` as the
 * viewport moves; rows arrive asynchronously and the grid re-renders. In
 * windowed mode `items` is empty — the grid never holds the whole dataset.
 */
export interface WindowedDataState<T> {
  /** Total row count for the current sort/filter state (0 until first known; set `isLoading` until then, or the grid shows its empty state). */
  rowCount: number;
  /** Read the row slot at an absolute index: a loaded row, or a loading/error placeholder. */
  getRow: (index: number) => WindowedRow<T>;
  /** Ensure rows in `[start, end)` are loaded or loading. Call as the visible window moves. */
  requestWindow: (start: number, end: number) => void;
  /** Retry a previously failed block covering `index`. */
  retryRow: (index: number) => void;
  /** Keep the edited row cached until the editor closes. */
  pinRow?: (index: number | null) => void;
  /**
   * Sparse array of length `rowCount` holding each loaded row at its absolute
   * index (holes where rows are not loaded). When present, keyboard
   * navigation, copy/paste, fill, editing and row selection work over the
   * loaded rows; without it they have no rows to act on.
   */
  loadedRows?: T[];
  /** Absolute indexes of the loaded rows in display order. */
  loadedRowIndexes?: readonly number[];
}

/** Shared with structural undo so a restored row returns to its dropped position. */
export interface SheetRowOrder {
  current: RowId[];
  dropped?: RowId[] | null;
  setDropped?: (order: RowId[] | null) => void;
}

export interface IOGridDataGridProps<T> extends IDataValidationProps<T> {
  /** @internal Sheet and displayed order for row dragging. */
  preservedRowOrder?: SheetRowOrder;
  /** @internal A previous server page is visible while its replacement loads. */
  staleServerRows?: boolean;
  /** Full sheet data and evaluator supplied by OGrid. */
  validationContext?: IDataValidationContext<T>;
  /** @internal Connects the table's scroll implementation to the grid API. */
  scrollToRowRef?: React.RefObject<((index: number, options?: { align?: 'start' | 'center' | 'end' }) => void) | null>;
  /** @internal Filled by the table with the selection and scroll part of the grid API. */
  viewSlot?: IGridViewSlot;
  onCellSelectionChange?: (selection: ICellSelection | null) => void;
  items: T[];
  /** @internal Full client dataset for managed row reorder callbacks across pages/filters. */
  rowOrderRows?: T[];
  /**
   * Windowed (lazy) row access. Set when the data source streams rows on
   * demand instead of holding them all in `items`. When present the grid
   * virtual-scrolls `windowed.rowCount` rows and reads each visible row via
   * `windowed.getRow`. Mutually exclusive with a populated `items` array.
   */
  windowed?: WindowedDataState<T> | null;
  columns: (IColumnDef<T> | IColumnGroupDef<T>)[];
  getRowId: (item: T) => RowId;
  sortBy?: string;
  sortDirection: 'asc' | 'desc';
  /** Every sort level, primary first. Headers show priority numbers when it has more than one level. */
  sortModel?: ISortModelItem[];
  /**
   * Sort request from a header click or the column menu. `direction` undefined toggles,
   * `null` clears; `options.additive` (Shift+click, "Add to sort") adds or cycles a level.
   */
  onColumnSort: (columnKey: string, direction?: 'asc' | 'desc' | null, options?: { additive?: boolean }) => void;
  visibleColumns: Set<string>;
  /** Optional column display order (column ids). When set, visible columns are ordered by this array. */
  columnOrder?: string[];
  onColumnOrderChange?: (order: string[]) => void;
  /** Called when a column is resized by the user. */
  onColumnResized?: (columnId: string, width: number) => void;
  /** Called when user requests autosize for a single column (with measured width). */
  onAutosizeColumn?: (columnId: string, width: number) => void;
  /** Called when a column is pinned or unpinned. */
  onColumnPinned?: (columnId: string, pinned: 'left' | 'right' | null) => void;
  /** Runtime pin overrides (from restored state or programmatic changes). */
  pinnedColumns?: Record<string, 'left' | 'right'>;
  /** Initial column width overrides (from restored state). */
  initialColumnWidths?: Record<string, number>;
  layoutMode?: 'content' | 'fill';
  /** When true, horizontal scrolling is suppressed (overflow-x hidden). */
  suppressHorizontalScroll?: boolean;
  /** When true (default), header row sticks to the top of the scroll container. */
  stickyHeader?: boolean;
  /**
   * Merged cells (Excel "Merge Cells"). Each anchor cell spans `rowSpan`
   * displayed rows and `colSpan` visible columns; covered cells are not
   * rendered. Navigation, selection, copy and editing treat the block as one
   * cell (the anchor). Merges that no longer fit the view (anchor filtered out
   * or on another page, span past the end, across pinned columns or frozen
   * rows) are clipped or dropped rather than misdrawn.
   */
  mergedCells?: IMergedCell[];
  /**
   * Keep the first N displayed rows visible below the header while the body
   * scrolls vertically (Excel "Freeze Top Rows"). Works with pinned columns
   * and virtual scrolling. Default: 0.
   */
  frozenRows?: number;
  /**
   * Freeze the first N visible columns to the left. Resolved by OGrid from the
   * `frozenColumns` prop into left pins on the leading displayed columns.
   */
  frozenColumns?: number;
  /** Enable the Find & Replace panel (Ctrl+F / Ctrl+H). */
  findReplace?: boolean;
  /**
   * @internal Every filtered, sorted row across pages, for Find & Replace on a
   * paginated grid. Omitted when `items` already holds every row.
   */
  findRows?: T[];
  /** @internal Moves the grid to a page so a Find match on it can be shown. */
  onFindPageChange?: (page: number) => void;
  /** Cell notes to show (red corner marker, popover on hover/focus). */
  cellNotes?: ICellNote[];
  /** Called with the full notes array after a note edit; required for editing. */
  onCellNotesChange?: (notes: ICellNote[]) => void;
  /** Show New/Edit/Delete note in the context menu and open the note editor on Shift+F2. */
  cellNotesEditable?: boolean;
  /** Author stamped on notes the user creates. */
  cellNoteAuthor?: string;
  /**
   * Conditional format of a cell (see useConditionalFormatting). OGrid builds
   * it from `conditionalFormats`; a new function repaints every row.
   */
  conditionalFormat?: (item: T, columnId: string) => ICellConditionalFormat | undefined;
  isLoading?: boolean;
  loadingMessage?: string;
  editable?: boolean;
  /** Enable spreadsheet-like cell selection. Default: true. */
  cellSelection?: boolean;
  onCellValueChanged?: (event: ICellValueChangedEvent<T>) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  rowSelection?: RowSelectionMode;
  selectedRows?: Set<RowId>;
  onSelectionChange?: (event: IRowSelectionChangeEvent<T>) => void;
  /** Show Excel-style row numbers column. */
  showRowNumbers?: boolean;
  /** Show Excel-style column letter headers (A, B, C...) above the header row. */
  showColumnLetters?: boolean;
  /** Show a name box displaying the active cell reference (e.g. "A1"). */
  showNameBox?: boolean;
  /** Callback when the active cell changes. Used by the name box to display the current cell reference. */
  onActiveCellChange?: (ref: string | null) => void;
  /** Current page number (1-based) for row number calculation. */
  currentPage?: number;
  /** Page size for row number calculation. */
  pageSize?: PageSize;
  /** Total rows across all pages (after filtering). Drives `aria-rowcount`; unknown when omitted. */
  totalCount?: number;
  statusBar?: IStatusBarProps;
  /** Unified filter model (discriminated union values). */
  filters: IFilters;
  /** Single callback for all filter changes. Pass undefined to clear. */
  onFilterChange: (key: string, value: FilterValue | undefined) => void;
  /** @internal Text of the quick filter, which OGrid applies. */
  quickFilterText?: string;
  filterOptions: Record<string, FilterOption[]>;
  loadingFilterOptions: Record<string, boolean>;
  peopleSearch?: (query: string) => Promise<UserLike[]>;
  getUserByEmail?: (email: string) => Promise<UserLike | undefined>;
  emptyState?: {
    onClearAll: () => void;
    hasActiveFilters: boolean;
    message?: ReactNode;
    render?: () => ReactNode;
  };
  /** Enable column reordering via drag-and-drop on header cells. Default: false. */
  columnReorder?: boolean;
  /** Drag rows by their row-number handle to reorder them (disabled while sorted). */
  rowDragging?: boolean;
  /** Called with the complete new row order after a row drag or keyboard reorder. */
  onRowOrderChange?: (event: IRowOrderChange<T>) => void;
  /** Drag the selection border to move the selected cells (Ctrl/Cmd to copy). */
  rangeMove?: boolean;
  /** Accept HTML5 drops onto cells; plain text is written to the cell when there is no `onCellDrop`. */
  cellDrop?: boolean;
  /** Called when content is dropped onto a cell. */
  onCellDrop?: (event: ICellDropEvent<T>) => void;
  /** Responsive column hiding config (passed from IOGridBaseProps). */
  responsiveColumns?: boolean | IResponsiveColumnsConfig;
  onFitHiddenColumnsChange?: (columnIds: Set<string>) => void;
  /** Virtual scrolling configuration. When provided, only visible rows are rendered for large datasets. */
  virtualScroll?: IVirtualScrollConfig;
  /** Fixed row height in pixels. Overrides default row height (36px). */
  rowHeight?: number;
  /** Let users resize rows by dragging the bottom edge of a row number (row numbers shown, no virtual scrolling). */
  rowResize?: boolean;
  /** Controlled row heights (px) by row id. */
  rowHeights?: Record<string, number>;
  /** Called when the user finishes resizing a row. */
  onRowResized?: (rowId: RowId, height: number) => void;
  /** Structure-edit actions for the context and column header menus. Omit to hide those menu items. */
  structureActions?: IGridStructureActions<T>;
  /** Hide/unhide actions for the menus and hidden-gap markers. Omit to hide those menu items and markers. */
  hidingActions?: IGridHidingActions;
  /** Freeze-panes state for the context menu. Omit to hide the Freeze menu items. */
  freezeActions?: IGridFreezeActions;
  /** Header corner menu, extra column menu items and the fullscreen shortcut (from OGrid). */
  gridMenus?: IGridMenusConfig;
  /** Which sheet the rows are of. Undo history, a pending cut and a dropped row order are kept per sheet. */
  sheetKey?: string;
  /** @internal Changes when the backend is replaced, independent of the sheet. */
  sourceGeneration?: number;
  /** @internal Scope for pending edits, dialogs and clipboard reads. */
  requestKey?: string;
  /** The name by which formulas refer to the sheet that the rows are of. */
  sheetName?: string;
  /** @internal Changes when rows were added, removed or moved from outside, for the selection to stay on its records. */
  rowsVersion?: unknown;
  /** @internal Filled by the grid with its edit path and undo history (OGrid's cell API uses it). */
  gridEditBridgeRef?: React.MutableRefObject<IGridEditBridge<T> | null>;
  /** Cell spacing/density preset. Controls cell padding throughout the grid. Default: 'normal'. */
  density?: 'compact' | 'normal' | 'comfortable';
  /** Called when a cell renderer or custom editor throws an error. */
  onCellError?: (error: Error, errorInfo: React.ErrorInfo) => void;
  /** Called when reading the system clipboard fails on paste. The paste is abandoned. */
  onClipboardError?: (error: unknown) => void;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  /** ID of an element that describes the grid. */
  'aria-describedby'?: string;
  /**
   * Texts read out by screen readers after sorting, editing, paging and
   * selecting rows, for example to translate them. Any left out keep their
   * English default. `false` turns the announcements off.
   */
  announcements?: IGridAnnouncements | false;
  /** Custom keydown handler. Called before grid's built-in handling. Call event.preventDefault() to suppress grid default. */
  onKeyDown?: (event: React.KeyboardEvent) => void;

  /** Enable formula support. When true, cell values starting with '=' are treated as formulas. */
  formulas?: boolean;
  /** Get the formula engine's computed value for a cell, or undefined if no formula. */
  getFormulaValue?: (col: number, row: number) => unknown;
  /** Successful spill containing the cell (sheet coordinates). */
  getSpillRange?: (col: number, row: number) => import('@alaarab/ogrid-core').ISpillRange | undefined;
  /** Check if a cell has a formula. */
  hasFormula?: (col: number, row: number) => boolean;
  /** Get the formula string for a cell. */
  getFormula?: (col: number, row: number) => string | undefined;
  /** Set a formula for a cell (called from edit commit when value starts with '='). */
  setFormula?: (col: number, row: number, formula: string | null) => void;
  /** Notify the formula engine that a non-formula cell changed. */
  onFormulaCellChanged?: (col: number, row: number) => void;
  /** Every formula, for references to follow the cells that move. */
  getAllFormulas?: () => Array<{ col: number; row: number; formula: string }>;
  /** The records of all sheet rows, also those that are not displayed. */
  getSheetItems?: () => readonly (T | undefined)[];
  /** Up to `count` rows that follow on the next pages, which a paste goes on in. Undefined for those that are not loaded. */
  getRowsBelow?: (count: number) => (T | undefined)[];
  /** Filtered rows in display order for resolving merges on other clipboard pages. */
  clipboardRows?: readonly T[];
  /** Names of ranges, in capitals: `Q1` is not a cell when it is a name. */
  formulaNames?: ReadonlySet<string>;
  /** Called when cells were cut and pasted, or dragged elsewhere. Without it the grid updates its formulas. */
  onCellsMoved?: (event: ICellsMovedEvent) => void;
  onCellsCopied?: (event: ICellsCopiedEvent) => void;
  onPasteOverflow?: IOGridProps<T>['onPasteOverflow'];
  /** What copies come from: grids with the same one share what cells have besides values. */
  copyOwner?: object;
  /** Get all cells that a cell depends on (deep, transitive). */
  getPrecedents?: (col: number, row: number) => IAuditEntry[];
  /** Get all cells that depend on a cell (deep, transitive). */
  getDependents?: (col: number, row: number) => IAuditEntry[];
  /** Get full audit trail for a cell. */
  getAuditTrail?: (col: number, row: number) => IAuditTrail | null;
  /** Monotonic counter incremented on each formula recalculation  -  used for cache invalidation. */
  formulaVersion?: number;
  /** Cell references to highlight (from active formula in formula bar). */
  formulaReferences?: import('@alaarab/ogrid-core').FormulaReference[];
  /**
   * Called when a cell is clicked during formula editing to insert a cell reference.
   * Accepts a cell reference string (e.g. "A1") and returns true if the reference was inserted.
   */
  onFormulaInsertReference?: (reference: string) => boolean;
  /**
   * Maps displayed rows to formula (sheet) rows and back. The formula callbacks
   * above, A1 references, row numbers and the name box use sheet rows; columns
   * are always indexes into the flat column defs. OGrid passes a map so formulas
   * follow their record through sort, filter and paging. Without one, sheet rows
   * are positions in `items`.
   */
  formulaRowMap?: IFormulaRowMap;
  /**
   * Filled by the grid with a writer for sheet cells that goes through the
   * grid's own edit path (value parsing, undo history, formula engine). OGrid's
   * formula bar commits through it.
   */
  formulaCellWriterRef?: React.MutableRefObject<IFormulaCellWriter | null>;
  /**
   * Filled by the grid with a navigator that selects sheet ranges. OGrid's
   * name box jumps through it.
   */
  cellNavigatorRef?: React.MutableRefObject<IGridCellNavigator | null>;
}

/** What the grid's API has of the table: the selected cells and the scroll position. */
export type IGridViewHandle = Pick<IOGridApi<unknown>, 'getCellSelection' | 'setCellSelection' | 'getView' | 'setView'>;

/** Connects the grid's API to the table that is shown now. */
export interface IGridViewSlot {
  handle: IGridViewHandle | null;
  /** The view for the next table, when one takes the place of another (the drag code loads later). */
  view: IGridView | null;
}

/** Selects a range given in sheet coordinates (the name box's jump). */
export interface IGridCellNavigator {
  /**
   * Select the displayed part of `range` (flat columns, sheet rows) and make
   * its top-left cell active. Returns false when none of it is displayed
   * (hidden columns, rows filtered out or on another page).
   */
  selectRange: (range: ISheetReferenceRange) => boolean;
  /** Move keyboard focus to the grid's active cell (the grid itself while that cell isn't rendered). */
  focusActiveCell: () => void;
}

/** Writes text into a sheet cell (flat column index, sheet row) as if typed into the cell. */
export interface IFormulaCellWriter {
  /** Whether the cell exists in the current view and can be edited. */
  canEdit: (col: number, row: number) => boolean;
  /** Commit `text` (a formula when it starts with '='). Returns false when the cell can't be edited. */
  write: (col: number, row: number, text: string) => boolean;
  /** Move keyboard focus to the grid's active cell (the grid itself while that cell isn't rendered). */
  focusActiveCell?: () => void;
}
