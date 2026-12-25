// Single-sheet OGrid render. Caller picks which sheet of the workbook
// to display via sheetName; the workbook itself is parsed once by the
// caller (or by XlsxWorkbookGrid) and passed in. Sheet state (edits,
// styles, merges, undo) lives in an XlsxWorkbookDocument so it survives
// sheet switches and can be exported.

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { OGrid, type IOGridProps, type ICellValueChangedEvent, type IColumnsChangeEvent, type IColumnDef as ReactColumnDef } from '@alaarab/ogrid-react-radix';
import { dateToEditText, type ICellNote, type IColumnDef, type IOGridApi, type IRowsChangeEvent } from '@alaarab/ogrid-core';
import { isBlank, isFormulaText } from './cellValues';
import { styleToCss, themePaletteOf, type CssStyle, type ThemePalette, type XlsxCellStyle } from './cellStyles';
import { validationSourceResolver } from './dataValidation';
import type { IDataValidationRule } from '@alaarab/ogrid-core';
import { conditionalFormatsOf } from './conditionalFormats';
import { FormatToolbar } from './FormatToolbar';
import { gridLayoutProps, readSelection } from './gridAdapter';
import { formatWithNumFmt, isDateFormat } from '@alaarab/ogrid-core/number-format';
import type { WorkbookLoadOptions } from './loadWorkbook';
import { cellKey, type SheetRow, type SheetToGridDataOptions } from './sheetMapper';
import type { Workbook } from './workbook';
import { XlsxWorkbookDocument, type XlsxSheetState } from './xlsxDocument';

const MediaLayer = lazy(() => import('./XlsxMediaLayer').then((m) => ({ default: m.XlsxMediaLayer })));

export interface XlsxGridProps {
  workbook: Workbook;
  sheetName: string;
  /**
   * Shared editable state. XlsxWorkbookGrid passes one for the whole
   * workbook; pass your own to keep edits across remounts or to export
   * (`await document.toBlob()`). Must wrap `workbook`.
   */
  document?: XlsxWorkbookDocument;
  /** CSS height for the grid container. Defaults to '100%'. */
  height?: number | string;
  /** Override grid density. Defaults to 'compact' (matches Excel-like row size). */
  density?: 'compact' | 'normal' | 'comfortable';
  /** See {@link SheetToGridDataOptions.headerRow}. Defaults to 'auto'. */
  headerRow?: SheetToGridDataOptions['headerRow'];
  /**
   * Load limits for untrusted files; see {@link SheetToGridDataOptions}.
   * When a sheet exceeds them a notice above the grid says what was cut.
   */
  limits?: Omit<WorkbookLoadOptions, 'headerRow'>;
  /** Called when the load limits cut off a part of the displayed sheet. */
  onTruncated?: (notice: XlsxTruncationNotice) => void;
  /** Allow cell editing (values and formulas). Defaults to false (read-only preview). */
  editable?: boolean;
  /** Outline existing invalid cells with red ellipses. */
  circleInvalidData?: boolean;
  /** Show the formatting toolbar. Defaults to `editable`. */
  toolbar?: boolean;
  /** When set, the toolbar shows an Export button that downloads the workbook under this name. */
  exportFileName?: string;
}

export interface XlsxTruncationNotice {
  sheetName: string;
  loadedRows: number;
  loadedColumns: number;
  /** Size of the whole sheet. */
  rowCount: number;
  columnCount: number;
}

/**
 * Default row height per density (via both `virtualScroll.rowHeight` and the
 * top-level `rowHeight` prop). A sheet row with its own height renders at that
 * height scaled by this over the sheet's default row height, so a row twice
 * Excel's default is twice the grid's (see {@link useSheetRowHeights}).
 */
export const ROW_HEIGHT_BY_DENSITY: Record<NonNullable<XlsxGridProps['density']>, number> = {
  compact: 28,
  normal: 36,
  comfortable: 44,
};

const TRUNCATION_NOTICE_STYLE: React.CSSProperties = {
  padding: '12px 16px', fontSize: 13, lineHeight: '20px',
  color: 'var(--ogrid-fg, #242424)', background: 'var(--ogrid-bg-subtle, #f5f5f5)',
  borderBottom: '1px solid var(--ogrid-border, #e0e0e0)', borderLeft: '3px solid #d99a00',
};

// Filled cells cover the cell's range tint; this paints the tint back on top.
const FILL_OVERLAY_CSS =
  '[data-in-range="true"]>span[style*="--ogrid-xlsx-fill"]::after{content:"";position:absolute;inset:0;' +
  'background:var(--ogrid-range-bg,rgba(33,115,70,0.12));pointer-events:none}';

/** Excel's built-in short date (numFmt 14) is locale-dependent; show ISO like the rest of OGrid. */
const LOCALE_DATE_FORMATS = new Set(['mm-dd-yy', 'm/d/yy', 'm/d/yyyy']);

function displayFormat(numFmt: string | undefined): string | undefined {
  return numFmt && LOCALE_DATE_FORMATS.has(numFmt.toLowerCase()) ? 'yyyy-mm-dd' : numFmt;
}

function valueKind(v: unknown): 'number' | 'text' | 'boolean' | 'empty' {
  if (v === '' || v == null) return 'empty';
  if (typeof v === 'number' || v instanceof Date) return 'number';
  if (typeof v === 'boolean') return 'boolean';
  return 'text';
}

const DATE_TEXT_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?Z?)?$/;

/** `2024-01-10`, `2024-01-10 14:30` or `14:30` as a UTC Date; undefined for anything else, or a day that doesn't exist. */
function parseDateText(text: string): Date | undefined {
  // A time of day goes on day 0, which is where times in a file are too.
  const match = DATE_TEXT_RE.exec(/^\d{1,2}:\d{2}(:\d{2})?$/.test(text) ? `1899-12-31 ${text}` : text);
  if (!match) return undefined;
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0] = match.slice(1, 7).map((part) => Number(part ?? 0));
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second, Number((match[7] ?? '').padEnd(3, '0'))));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day && hour < 24 && minute < 60 && second < 60 ? date : undefined;
}

/**
 * Typed text that looks like a number becomes one, as in Excel, and a date
 * typed into a date cell becomes a Date. Cells formatted as text (`@`) keep it.
 */
function coerceTyped(v: unknown, cell: { numFmt?: string; holdsDates: boolean }): unknown {
  if (typeof v !== 'string' || cell.numFmt === '@') return v;
  const t = v.trim();
  if (cell.holdsDates) {
    const date = parseDateText(t);
    if (date) return date;
  }
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t) ? Number(t) : v;
}

/** What the document has on a sheet, or what is wrong with a damaged one. */
function openSheet(doc: XlsxWorkbookDocument, name: string): { state?: XlsxSheetState | undefined; error?: string } {
  try {
    return { state: doc.sheet(name) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** Display-layer columns: numFmt formatting + cell styles, read live from the sheet state. */
function useStyledColumns(doc: XlsxWorkbookDocument, state: XlsxSheetState | undefined, palette: ThemePalette, editable: boolean): IColumnDef<SheetRow>[] {
  return useMemo(() => {
    if (!state) return [];
    const cssCache = new WeakMap<XlsxCellStyle, Map<string, CssStyle | undefined>>();
    const cssFor = (style: XlsxCellStyle | undefined, kind: ReturnType<typeof valueKind>, color: string | undefined) => {
      if (!style) return color ? styleToCss(undefined, palette, kind, { color }) : undefined;
      let byKind = cssCache.get(style);
      if (!byKind) { byKind = new Map(); cssCache.set(style, byKind); }
      const k = `${kind}|${color ?? ''}`;
      if (!byKind.has(k)) byKind.set(k, styleToCss(style, palette, kind, color ? { color } : undefined));
      return byKind.get(k);
    };
    return state.columns.map((col) => {
      const columnId = col.columnId;
      // An empty cell can show a value of an array formula.
      const cellValueOf = (item: SheetRow) => isFormulaText(item[columnId]) || isBlank(item[columnId]) ? doc.getValue(state.name, item.__rowIdx, columnId) : item[columnId];
      return {
        ...col,
        editable,
        // The grid's own date editor and parser hold a day only. As text a date
        // keeps its time, and `onCellValueChanged` turns it back into a Date.
        ...(col.type === 'date' ? { cellEditor: 'text' as const, valueParser: ({ newValue }: { newValue: unknown }) => newValue } : {}),
        valueFormatter: (value: unknown, item: SheetRow) => {
          const style = state.styles.get(cellKey(item.__rowIdx, columnId));
          const formatted = formatWithNumFmt(value, displayFormat(style?.numFmt));
          return formatted ? formatted.text : value == null ? '' : String(value);
        },
        // Copy/paste carries the stored value, not the display text, so pasting
        // "$1,234.00" back is never needed; formula cells copy their formula.
        clipboardFormatter: (value: unknown) =>
          value instanceof Date ? dateToEditText(value) : value == null ? '' : String(value),
        cellStyle: (item: SheetRow) => {
          const style = state.styles.get(cellKey(item.__rowIdx, columnId));
          const value = cellValueOf(item);
          if (!style) return undefined as unknown as React.CSSProperties;
          const color = style.numFmt ? formatWithNumFmt(value, displayFormat(style.numFmt))?.color : undefined;
          return cssFor(style, valueKind(value), color) as React.CSSProperties;
        },
      } as IColumnDef<SheetRow>;
    });
  }, [doc, state, palette, editable]);
}

/**
 * The sheet's explicit row heights as grid pixels, and the inverse for resizes.
 * Rows keep their proportion to the sheet's default row height (15pt in
 * Excel), which maps to the density's row height.
 */
function useSheetRowHeights(state: XlsxSheetState | undefined, rowHeight: number) {
  const defaultPt = state?.source.formatting.defaultRowHeight ?? 15;
  const scale = rowHeight / defaultPt;
  const heights = state?.rowHeights;
  const rowHeights = useMemo(() => {
    const out: Record<string, number> = {};
    if (!heights) return out;
    for (const [rowId, pt] of heights) {
      if (pt !== defaultPt) out[String(rowId)] = Math.max(1, Math.round(pt * scale));
    }
    return out;
  }, [heights, defaultPt, scale]);
  const pxToPoints = useCallback((px: number) => px / scale, [scale]);
  return { rowHeights, pxToPoints };
}

export function XlsxGrid({
  workbook,
  sheetName,
  document: documentProp,
  height = '100%',
  density = 'compact',
  headerRow,
  limits,
  onTruncated,
  editable = false,
  circleInvalidData,
  toolbar,
  exportFileName,
}: XlsxGridProps) {
  const maxRows = limits?.maxRows;
  const maxCols = limits?.maxCols;
  const maxCells = limits?.maxCells;
  const ownDocument = useMemo(
    () => (documentProp ? null : new XlsxWorkbookDocument(workbook, { headerRow, maxRows, maxCols, maxCells })),
    [documentProp, workbook, headerRow, maxRows, maxCols, maxCells],
  );
  const doc = (documentProp ?? ownDocument) as XlsxWorkbookDocument;
  useSyncExternalStore(doc.subscribe, doc.getVersion, doc.getVersion);
  const { state, error } = openSheet(doc, sheetName);
  const onTruncatedRef = useRef(onTruncated);
  onTruncatedRef.current = onTruncated;
  const sourceForNotice = state?.source;
  useEffect(() => {
    if (!sourceForNotice?.truncated) return;
    onTruncatedRef.current?.({
      sheetName, loadedRows: sourceForNotice.rows.length, loadedColumns: sourceForNotice.columns.length, ...sourceForNotice.truncated,
    });
  }, [sourceForNotice, sheetName]);
  const palette = useMemo(() => themePaletteOf(workbook), [workbook]);
  const columns = useStyledColumns(doc, state, palette, editable);
  const sheetSource = state?.source;
  const conditionalFormats = useMemo(
    () => sheetSource && conditionalFormatsOf(doc.worksheet(sheetName), {
      firstRowNumber: sheetSource.firstRowNumber,
      columnCount: sheetSource.columns.length,
      rowCount: sheetSource.rows.length,
    }, palette),
    [doc, sheetName, sheetSource, palette],
  );
  const worksheet = state && doc.worksheet(sheetName);
  const formulas = state && doc.formulaEngine(sheetName);
  const { engine, accessor, version = 0 } = formulas ?? {};
  const formulaEngine = useMemo(() => engine && accessor && { engine, accessor, sheet: sheetName, version }, [engine, accessor, sheetName, version]);
  const validationResolver = useMemo(() => formulaEngine && validationSourceResolver(formulaEngine), [formulaEngine]);
  // Otherwise the first edit has to wait until the sheets are read that formulas depend on.
  useEffect(() => {
    if (!editable || !engine) return;
    const controller = new AbortController();
    doc.prepareFormulas(controller.signal).catch(() => {});
    return () => controller.abort();
  }, [doc, engine, editable]);
  const onDataValidationsChange = useCallback((rules: IDataValidationRule<SheetRow>[]) => doc.setDataValidations(sheetName, rules), [doc, sheetName]);
  const namedRanges = useMemo(() => worksheet?.workbook.definedNames.rangesOn(worksheet) ?? {}, [worksheet]);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<IOGridApi<SheetRow>>(null);
  const hasMedia = !!worksheet && (worksheet.getImages().length > 0 || worksheet.getCharts().length > 0);
  const hiddenRows = useMemo(() => {
    const first = sheetSource?.firstRowNumber ?? 1;
    return state?.rows.filter((row) => worksheet?.findRow(row.__rowIdx + first)?.hidden).map((row) => row.__rowIdx) ?? [];
  }, [state, worksheet, sheetSource]);
  const rowHeight = ROW_HEIGHT_BY_DENSITY[density];
  const { rowHeights, pxToPoints } = useSheetRowHeights(state, rowHeight);

  const onCellValueChanged = useCallback((e: ICellValueChangedEvent<SheetRow>) => {
    const rowId = e.item.__rowIdx;
    const sheet = doc.sheet(sheetName);
    const numFmt = sheet?.styles.get(cellKey(rowId, e.columnId))?.numFmt;
    const holdsDates = e.item[e.columnId] instanceof Date || isDateFormat(numFmt)
      || sheet?.columns.find((col) => col.columnId === e.columnId)?.type === 'date';
    doc.setCellValues(sheetName, [{ rowId, columnId: e.columnId, value: coerceTyped(e.newValue, { numFmt, holdsDates }) }]);
    // A line break typed into a cell (Alt+Enter) turns on Wrap Text, as in Excel.
    // Same task as the value change, so one undo step reverts both.
    if (typeof e.newValue === 'string' && e.newValue.includes('\n')
      && !doc.sheet(sheetName)?.styles.get(cellKey(rowId, e.columnId))?.alignment?.wrapText) {
      doc.applyStyle(sheetName, { rowIds: [rowId], columnIds: [e.columnId] }, { kind: 'wrapText', value: true });
    }
  }, [doc, sheetName]);
  const onRowResized = useCallback(
    (rowId: unknown, px: number) => doc.setRowHeight(sheetName, rowId as number, pxToPoints(px)),
    [doc, sheetName, pxToPoints],
  );
  const onUndo = useCallback(() => doc.undo(sheetName), [doc, sheetName]);
  const onRedo = useCallback(() => doc.redo(sheetName), [doc, sheetName]);
  // Freeze commands record the pane in the document so export writes ws.views.
  // Read the live state so a command that changes both axes keeps the other.
  const onFrozenRowsChange = useCallback((rows: number) => {
    doc.setFreeze(sheetName, rows, doc.sheet(sheetName)?.frozen.columns ?? 0);
  }, [doc, sheetName]);
  const onFrozenColumnsChange = useCallback((columns: number) => {
    doc.setFreeze(sheetName, doc.sheet(sheetName)?.frozen.rows ?? 0, columns);
  }, [doc, sheetName]);
  const onCellNotesChange = useCallback((notes: ICellNote[]) => doc.setNotes(sheetName, notes), [doc, sheetName]);
  const blankRowId = useRef(-1);
  const createRow = useCallback((): SheetRow => ({ __rowIdx: blankRowId.current-- }), []);
  const onRowsChange = useCallback((event: IRowsChangeEvent<SheetRow>) => {
    if (event.type === 'insert') doc.insertRows(sheetName, event.indexes[0] ?? 0, event.rows.length);
    else doc.deleteRows(sheetName, event.indexes);
  }, [doc, sheetName]);
  const onColumnsChange = useCallback((event: IColumnsChangeEvent<SheetRow>) => {
    if (event.type === 'insert') doc.insertColumns(sheetName, event.index, event.changes?.length ?? 1);
    else doc.deleteColumns(sheetName, event.changes?.map((change) => change.index) ?? event.index);
  }, [doc, sheetName]);
  const onColumnResized = useCallback((columnId: string, width: number) => doc.setColumnWidth(sheetName, columnId, width), [doc, sheetName]);
  const getSelection = useCallback(
    () => readSelection(wrapperRef.current, (attr) => {
      const n = Number(attr);
      return Number.isInteger(n) ? n : undefined;
    }),
    [],
  );

  if (error !== undefined) {
    return <div role="alert" style={{ margin: 'auto', padding: 40, textAlign: 'center', color: 'var(--red, #dc2626)' }}>Could not read this sheet: {error}</div>;
  }
  if (!state) {
    return <div style={{ padding: 16, opacity: 0.7 }}>Sheet not found: {sheetName}</div>;
  }

  const { rows, source } = state;
  const { truncated } = source;
  const showToolbar = toolbar ?? editable;

  // Cast: the mapped columns use @alaarab/ogrid-core's IColumnDef where
  // cellEditor is `unknown`, while OGrid wants @alaarab/ogrid-react's
  // narrower variant.
  //
  // Formulas: the rows have them as "=..." text, and the document calculates
  // them, for all sheets together. The document also has the history (onUndo),
  // and every formula edit arrives at onCellValueChanged as text to store.
  //
  // Virtual scrolling: a spreadsheet sheet can be tens or hundreds of
  // thousands of rows long, so the grid runs fully virtualized.
  // `enabled: true` turns on row virtualization; `paginate: false` makes
  // it span the whole sheet instead of a 25-row page, giving continuous
  // scroll over the entire dataset. `rowHeight` is the default row
  // height; rows with a sheet height (`rowHeights`) differ from it. Past ~931k
  // rows the core scaled-spacer engages automatically to beat the browser
  // element-height cap. statusBar gives an Excel-style row-count footer.
  const gridProps: IOGridProps<SheetRow> = {
    columns: columns as ReactColumnDef<SheetRow>[],
    data: rows,
    getRowId: (row: SheetRow) => row.__rowIdx,
    hiddenRowIds: hiddenRows,
    cellReferences: true,
    formulas: true,
    formulaEngine, sheetName, namedRanges,
    ...(doc.options.formulaFunctions ? { formulaFunctions: doc.options.formulaFunctions } : {}),
    firstRowNumber: source.firstRowNumber,
    dataValidations: state.dataValidations,
    validationSourceResolver: validationResolver,
    allowValidationEditing: editable,
    circleInvalidData,
    ...(editable ? { onDataValidationsChange } : {}),
    editable,
    allowStructureEdits: editable,
    rangeMove: editable,
    cellDrop: editable,
    ...(editable ? { onCellValueChanged, onRowsChange, onColumnsChange, createRow } : {}),
    onUndo,
    onRedo,
    canUndo: doc.canUndo(sheetName),
    canRedo: doc.canRedo(sheetName),
    onColumnResized,
    // Excel notes: shown read-only, editable (undoable, exported) with the grid.
    cellNotes: state.notes,
    ...(editable ? { onCellNotesChange } : {}),
    // Excel conditional formats, read from the sheet; export writes the originals back untouched.
    ...(conditionalFormats?.length ? { conditionalFormats } : {}),
    // Sheet row heights render (variable-height virtual scrolling); dragging a
    // row number's bottom edge resizes a row and is saved on export.
    rowResize: true,
    rowHeights,
    onRowResized,
    // Merged cells and frozen panes: the document's current freeze is shown;
    // editable grids can change it from the cell context menu (the freeze is
    // saved on export).
    ...gridLayoutProps({ mergedCells: state.merges, frozenRows: state.frozen.rows }),
    frozenColumns: state.frozen.columns,
    ...(editable ? { allowFreeze: true, onFrozenRowsChange, onFrozenColumnsChange } : {}),
    // Show the sheet in its real row order. OGrid otherwise defaults its
    // sort to the first column; an empty `defaultSortBy` opts out so a
    // spreadsheet preview reads top-to-bottom as authored. Columns stay
    // click-to-sort.
    defaultSortBy: '',
    virtualScroll: { enabled: true, paginate: false, rowHeight, columns: columns.length > 100 },
    rowHeight,
    density,
    statusBar: true,
    columnChooser: false as const,
  };

  return (
    <div ref={wrapperRef} style={{ position: 'relative', width: '100%', height, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <style>{FILL_OVERLAY_CSS}</style>
      {showToolbar && (
        <FormatToolbar
          document={doc}
          sheetName={sheetName}
          getSelection={getSelection}
          exportFileName={exportFileName}
        />
      )}
      {truncated && (
        <div role="status" style={TRUNCATION_NOTICE_STYLE}>
          Showing {rows.length.toLocaleString()} of {truncated.rowCount.toLocaleString()} rows and{' '}
          {columns.length.toLocaleString()} of {truncated.columnCount.toLocaleString()} columns (sheet too large to load in full).
        </div>
      )}
      {/* A grid keeps the widths columns were dragged to, which belong to other columns once some came or went. */}
      <OGrid<SheetRow> key={gridKeyFor(state)} {...gridProps} ref={apiRef} />
      {hasMedia && <Suspense fallback={null}><MediaLayer worksheet={worksheet} rootRef={wrapperRef} apiRef={apiRef} headerPromoted={source.firstRowNumber === 2} rowHeight={rowHeight} rowHeights={rowHeights} /></Suspense>}
    </div>
  );
}

const gridKeys = new WeakMap<object, number>();
let gridKeyCounter = 0;
function gridKeyFor(data: object): number {
  let key = gridKeys.get(data);
  if (key === undefined) {
    key = ++gridKeyCounter;
    gridKeys.set(data, key);
  }
  return key;
}
