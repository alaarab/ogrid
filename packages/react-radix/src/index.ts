// Components
export { OGrid, type IOGridProps } from './OGrid/OGrid';
export { DataGridTable } from './DataGridTable/DataGridTable';
export { ColumnChooser, type IColumnChooserProps } from './ColumnChooser/ColumnChooser';
export { ColumnHeaderFilter, type IColumnHeaderFilterProps } from './ColumnHeaderFilter/ColumnHeaderFilter';
export { ColumnHeaderMenu, type ColumnHeaderMenuProps } from './ColumnHeaderMenu/ColumnHeaderMenu';
export { PaginationControls, type IPaginationControlsProps } from './PaginationControls/PaginationControls';
export { FindReplacePanel } from './FindReplacePanel/FindReplacePanel';
export { FormulaAssistPopup } from './FormulaAssistPopup/FormulaAssistPopup';

// Re-exports from @alaarab/ogrid-react

// Constants (re-exported from core)
export {
  CHECKBOX_COLUMN_WIDTH,
  ROW_NUMBER_COLUMN_WIDTH,
  DEFAULT_MIN_COLUMN_WIDTH,
  CELL_PADDING,
  GRID_BORDER_RADIUS,
} from '@alaarab/ogrid-react';

// Types
export type {
  ColumnFilterType,
  IColumnFilterDef,
  IFilterOption,
  FilterOption,
  IColumnMeta,
  IColumnDef,
  IColumnGroupDef,
  IColumnDefinition,
  ICellValueChangedEvent,
  ICellEditorProps,
  CellEditorParams,
  IValueParserParams,
  UserLike,
  UserLikeInput,
  FilterValue,
  MultiSelectFilterMode,
  IFilters,
  IFetchParams,
  IPageResult,
  IRowWindowParams,
  IRowWindowResult,
  IRowQueryContext,
  IWindowedDataSource,
  IDataSource,
  IGridColumnState,
  IColumnVisibilityState,
  IOGridApi,
  ICellSelection,
  IGridView,
  IRowsChangeEvent,
  IColumnsChangeEvent,
  IGridHidingActions,
  IGridFreezeActions,
  IOGridDataGridProps,
  RowSelectionMode,
  RowId,
  IRowSelectionChangeEvent,
  IGridAnnouncements,
  StatusBarPanel,
  IStatusBarProps,
  IActiveCell,
  ISelectionRange,
  IMergedCell,
  ICellNote,
  HeaderCell,
  HeaderRow,
  SideBarPanelId,
  ISideBarDef,
  IDateFilterValue,
  IVirtualScrollConfig,
  IColumnReorderConfig,
  ISheetDef,
  IHostFormulaEngine,
  ICellsCopiedEvent,
  ICellsMovedEvent,
  IPasteOverflowEvent,
} from '@alaarab/ogrid-react';
// Types that the ones above refer to
export type {
  PageSize,
  ISortModelItem,
  SortModel,
  ConditionFilterKind,
  ConditionOperator,
  IFilterCondition,
  IConditionFilterValue,
  DateFormat,
  IResponsiveColumnsConfig,
  IDataValidationContext,
  IDataValidationChange,
  IConditionalFormatRuleBase,
  IConditionalFormatCellValueRule,
  IConditionalFormatTextRule,
  IConditionalFormatDateRule,
  IConditionalFormatDuplicateRule,
  IConditionalFormatTopBottomRule,
  IConditionalFormatAverageRule,
  IConditionalFormatBlankRule,
  IConditionalFormatFormulaRule,
  IConditionalFormatPredicateRule,
  IConditionalFormatColorScaleRule,
  IConditionalFormatDataBarRule,
  IConditionalFormatIconSetRule,
} from '@alaarab/ogrid-core';
// Formulas: custom functions, limits, recalculation results and data accessors
export type {
  IFormulaFunction,
  IFormulaContext,
  IFormulaLimits,
  IEvaluator,
  IGridDataAccessor,
  IRecalcResult,
  ISpillRange,
  ICellAddress,
  ICellRange,
  CellKey,
  FormulaErrorType,
  ASTNode,
  BinaryOp,
} from '@alaarab/ogrid-core';
export type {
  FormulaEngine,
  FormulaError,
  NumberLiteral,
  StringLiteral,
  BooleanLiteral,
  ErrorNode,
  NameNode,
  ValueNode,
  SpillRefNode,
  AreasNode,
  FormulaFunctionCategory,
  CellRefNode,
  RangeNode,
  FunctionCallNode,
  BinaryOpNode,
  UnaryOpNode,
} from '@alaarab/ogrid-core/formula';
export { toUserLike, isInSelectionRange, normalizeSelectionRange, isWindowedDataSource } from '@alaarab/ogrid-react';

// Hooks
export {
  useFilterOptions,
  useOGrid,
  useHeadlessGrid,
  useInlineEdit,
  useRowEdits,
  useRangeSelection,
  useCellClipboard,
  useFindReplace,
  useGridFocus,
  useActiveCell,
  useCellEditing,
  useContextMenu,
  useCellSelection,
  useClipboard,
  useRowSelection,
  useKeyboardNavigation,
  useUndoRedo,
  loadFormulaEngine,
  useDebounce,
  useFillHandle,
  useDataGridState,
  useColumnHeaderFilterState,
  useTextFilterState,
  useMultiSelectFilterState,
  usePeopleFilterState,
  useDateFilterState,
  useColumnChooserState,
  useInlineCellEditorState,
  useColumnResize,
  useRichSelectState,
  useSelectState,
  useSideBarState,
  useTableLayout,
  useColumnReorder,
  useVirtualScroll,
  useListVirtualizer,
  useGridVirtualization,
  useLatestRef,
  usePaginationControls,
  useDataGridTableOrchestration,
  useColumnMeta,
} from '@alaarab/ogrid-react';
export type {
  UseFilterOptionsResult,
  UseFilterOptionsOptions,
  UseOGridResult,
  UseOGridPagination,
  UseOGridColumnChooser,
  UseOGridLayout,
  UseOGridFilters,
  ColumnChooserPlacement,
  UseHeadlessGridParams,
  UseHeadlessGridResult,
  SortState,
  HeadlessGridRowId,
  UseInlineEditParams,
  UseInlineEditResult,
  InlineEditEvent,
  InlineEditorProps,
  UseRangeSelectionParams,
  UseRangeSelectionResult,
  CellCoord,
  UseCellClipboardParams,
  UseCellClipboardResult,
  CellClipboardCopyEvent,
  CellClipboardPasteEvent,
  UseFindReplaceParams,
  UseFindReplaceResult,
  FindReplaceMode,
  FindReplaceResult,
  IFindOptions,
  IFindMatch,
  IFindFormulaEdit,
  UseGridFocusParams,
  UseGridFocusResult,
  GridFocusCellProps,
  UseActiveCellResult,
  UseActiveCellOptions,
  UseCellEditingResult,
  EditingCell,
  UseContextMenuResult,
  ContextMenuPosition,
  UseCellSelectionResult,
  UseCellSelectionParams,
  UseClipboardResult,
  UseClipboardParams,
  UseRowSelectionResult,
  UseRowSelectionParams,
  UseKeyboardNavigationResult,
  UseKeyboardNavigationParams,
  UseUndoRedoResult,
  UseUndoRedoParams,
  UseFillHandleResult,
  UseFillHandleParams,
  UseDataGridStateParams,
  UseDataGridStateResult,
  DataGridLayoutState,
  DataGridRowSelectionState,
  DataGridEditingState,
  DataGridCellInteractionState,
  DataGridContextMenuState,
  DataGridViewModelState,
  DataGridPinningState,
  UseColumnHeaderFilterStateParams,
  UseColumnHeaderFilterStateResult,
  UseTextFilterStateParams,
  UseTextFilterStateResult,
  UseMultiSelectFilterStateParams,
  UseMultiSelectFilterStateResult,
  UsePeopleFilterStateParams,
  UsePeopleFilterStateResult,
  UseDateFilterStateParams,
  UseDateFilterStateResult,
  UseColumnChooserStateParams,
  UseColumnChooserStateResult,
  UseInlineCellEditorStateParams,
  UseInlineCellEditorStateResult,
  InlineCellEditorType,
  UseColumnResizeParams,
  UseColumnResizeResult,
  UseRichSelectStateParams,
  UseRichSelectStateResult,
  UseSelectStateParams,
  UseSelectStateResult,
  UseSideBarStateParams,
  UseSideBarStateResult,
  UseTableLayoutParams,
  UseTableLayoutResult,
  UseColumnReorderParams,
  UseColumnReorderResult,
  UseVirtualScrollParams,
  UseVirtualScrollResult,
  UseGridVirtualizationParams,
  UseGridVirtualizationResult,
  UsePaginationControlsProps,
  UsePaginationControlsResult,
  UseDataGridTableOrchestrationParams,
  UseDataGridTableOrchestrationResult,
  UseColumnMetaParams,
  ColumnMetaResult,
} from '@alaarab/ogrid-react';

// Constants
export {
  GRID_ROOT_STYLE,
  CURSOR_CELL_STYLE,
  POPOVER_ANCHOR_STYLE,
  PREVENT_DEFAULT,
  NOOP,
  STOP_PROPAGATION,
} from '@alaarab/ogrid-react';

// Components (from @alaarab/ogrid-react)
export { OGridLayout } from '@alaarab/ogrid-react';
export type { OGridLayoutProps } from '@alaarab/ogrid-react';
export { StatusBar } from '@alaarab/ogrid-react';
export type { StatusBarProps, StatusBarClassNames } from '@alaarab/ogrid-react';
export {
  BaseInlineCellEditor,
  editorWrapperStyle,
  editorInputStyle,
  richSelectWrapperStyle,
  richSelectDropdownStyle,
  richSelectOptionStyle,
  richSelectOptionHighlightedStyle,
  richSelectNoMatchesStyle,
  selectEditorStyle,
  selectDisplayStyle,
  selectChevronStyle,
} from '@alaarab/ogrid-react';
export type { BaseInlineCellEditorProps } from '@alaarab/ogrid-react';
export { GridContextMenu } from '@alaarab/ogrid-react';
export type { GridContextMenuProps, GridContextMenuClassNames } from '@alaarab/ogrid-react';
export { MarchingAntsOverlay } from '@alaarab/ogrid-react';
export type { MarchingAntsOverlayProps } from '@alaarab/ogrid-react';
export { SideBar } from '@alaarab/ogrid-react';
export type { SideBarProps, SideBarFilterColumn } from '@alaarab/ogrid-react';
export { BaseColumnHeaderMenu } from '@alaarab/ogrid-react';
export type { BaseColumnHeaderMenuProps, ColumnHeaderMenuClassNames } from '@alaarab/ogrid-react';
export type { IGridMenuItem, GridMenuItems, IHeaderMenuContext, IColumnMenuContext } from '@alaarab/ogrid-react';
export { createOGrid } from '@alaarab/ogrid-react';
export type { CreateOGridComponents, GridRowProps, InlineCellEditorProps } from '@alaarab/ogrid-react';
export { CellErrorBoundary } from '@alaarab/ogrid-react';
export type { CellErrorBoundaryProps } from '@alaarab/ogrid-react';
export { EmptyState } from '@alaarab/ogrid-react';
export type { EmptyStateProps } from '@alaarab/ogrid-react';
export { BaseEmptyState } from '@alaarab/ogrid-react';
export type { BaseEmptyStateProps, BaseEmptyStateClassNames } from '@alaarab/ogrid-react';
export { BaseLoadingOverlay } from '@alaarab/ogrid-react';
export type { BaseLoadingOverlayProps, BaseLoadingOverlayClassNames } from '@alaarab/ogrid-react';
export { BaseDropIndicator } from '@alaarab/ogrid-react';
export type { BaseDropIndicatorProps } from '@alaarab/ogrid-react';
export {
  DateFilterContent,
  getColumnHeaderFilterStateParams,
  getDateFilterContentProps,
} from '@alaarab/ogrid-react';
export type {
  IColumnHeaderFilterProps as IColumnHeaderFilterBaseProps,
  DateFilterContentProps,
  DateFilterClassNames,
} from '@alaarab/ogrid-react';

// Utilities
export {
  escapeCsvValue,
  buildCsvHeader,
  buildCsvRows,
  exportToCsv,
  triggerCsvDownload,
  triggerBlobDownload,
  getCellValue,
  flattenColumns,
  buildHeaderRows,
  getFilterField,
  mergeFilter,
  deriveFilterOptionsFromData,
  getMultiSelectFilterFields,
  serializeFilters,
  parseFilters,
  validateFilters,
  createMultiSelectMatcher,
  getMultiSelectCellValues,
  getStatusBarParts,
  getDataGridStatusBarConfig,
  GRID_CONTEXT_MENU_ITEMS,
  COLUMN_HEADER_MENU_ITEMS,
  getContextMenuHandlers,
  getColumnHeaderMenuItems,
  getStructureMenuItems,
  getHidingMenuItems,
  computeHiddenGaps,
  resolveColumnVisibility,
  updateColumnVisibility,
  columnVisibilityFromVisibleColumns,
  normalizeColumnVisibility,
  sameColumnVisibility,
  getFitHiddenColumns,
  hiddenKeysInSpan,
  hiddenKeysAround,
  formatShortcut,
  getPaginationViewModel,
  PAGE_SIZE_OPTIONS,
  MAX_PAGE_BUTTONS,
  getHeaderFilterConfig,
  getCellRenderDescriptor,
  isRowInRange,
  resolveCellDisplayContent,
  resolveCellStyle,
  buildInlineEditorProps,
  buildPopoverEditorProps,
  getCellInteractionProps,
  parseValue,
  numberParser,
  currencyParser,
  dateParser,
  emailParser,
  booleanParser,
  computeAggregations,
  processClientSideData,
  areGridRowPropsEqual,
  findCtrlArrowTarget,
  computeTabNavigation,
  rangesEqual,
  resolveMergedCells,
  remapMergedCells,
  expandRangeToMerges,
  isCoveredCell,
  clampSelectionToBounds,
  computeAutoScrollSpeed,
  formatCellValueForTsv,
  formatSelectionAsTsv,
  parseTsvClipboard,
  UndoRedoStack,
} from '@alaarab/ogrid-react';
export type {
  CsvColumn,
  StatusBarPart,
  StatusBarPartsInput,
  GridContextMenuItem,
  GridContextMenuHandlerProps,
  PaginationViewModel,
  HeaderFilterConfigInput,
  HeaderFilterConfig,
  CellRenderDescriptorInput,
  CellRenderDescriptor,
  CellRenderMode,
  CellInteractionHandlers,
  ParseValueResult,
  AggregationResult,
  GridRowComparatorProps,
  IColumnHeaderMenuItem,
  ColumnHeaderMenuInput,
  ColumnHeaderMenuHandlers,
} from '@alaarab/ogrid-react';

// Shared component props & renderers
export { renderFilterContent } from '@alaarab/ogrid-react';
export type {
  FilterContentRenderers,
  MultiSelectRendererProps,
  TextRendererProps,
  PeopleRendererProps,
  DateRendererProps,
} from '@alaarab/ogrid-react';
export type { IColumnChooserProps as IColumnChooserBaseProps } from '@alaarab/ogrid-react';
export type { IPaginationControlsProps as IPaginationControlsBaseProps } from '@alaarab/ogrid-react';

// Cell notes
export { upsertCellNote, removeCellNote, setCellNote } from '@alaarab/ogrid-react';
// Conditional formatting
export {
  createConditionalFormatter,
  conditionalFormatCellStyle,
  conditionalFormatTextStyle,
  getConditionalFormatIcon,
  CONDITIONAL_FORMAT_STYLES,
  COLOR_SCALES,
  useConditionalFormatting,
} from '@alaarab/ogrid-react';
export type {
  IConditionalFormatRule,
  IConditionalFormatStyle,
  IConditionalFormatValueBound,
  IColorScaleStop,
  ICellConditionalFormat,
  ICellDataBar,
  ICellIcon,
  ConditionalFormatOperator,
  ConditionalFormatTextOperator,
  ConditionalFormatDatePeriod,
  ConditionalFormatIconSet,
  IConditionalFormatContext,
  IConditionalFormatter,
  UseConditionalFormattingParams,
} from '@alaarab/ogrid-react';

// Drag and drop
export { useCellDragSource, useGridDragDrop } from '@alaarab/ogrid-react';
export type {
  IRowOrderChange, ICellDropEvent, UseCellDragSourceParams, CellDragSourceProps,
  CellDragPayload, UseGridDragDropParams, UseGridDragDropResult, RowDropLine,
} from '@alaarab/ogrid-react';
export type { IDataValidationRule, IDataValidationRuleBase, IListDataValidationRule, IComparisonDataValidationRule, ICustomDataValidationRule, IDataValidationFailure, DataValidationOperator, DataValidationAlertStyle, OnValidationFail } from '@alaarab/ogrid-core';
export type { IFilterValidationResult, IInvalidFilter } from '@alaarab/ogrid-core';
