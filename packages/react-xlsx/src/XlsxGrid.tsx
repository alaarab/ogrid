// Single-sheet OGrid render. Caller picks which sheet of the workbook
// to display via sheetName; the workbook itself is parsed once by the
// caller (or by XlsxWorkbookGrid) and passed in. Sheet state (edits,
// styles, merges, undo) lives in an XlsxWorkbookDocument so it survives
// sheet switches and can be exported.

import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { OGrid, type IOGridProps, type ICellsCopiedEvent, type ICellsMovedEvent, type ICellValueChangedEvent, type IColumnsChangeEvent, type IPasteOverflowEvent, type IColumnDef as ReactColumnDef } from '@alaarab/ogrid-react-radix';
import { dateToEditText, type ICellNote, type IColumnDef, type IOGridApi, type IRowsChangeEvent, type IValueParserParams } from '@alaarab/ogrid-core';
import { isBlank, isFormulaText, withoutMark } from './cellValues';
import { styleToCss, themePaletteOf, type CssStyle, type ThemePalette, type XlsxCellStyle } from './cellStyles';
import { validationSourceResolver } from './dataValidation';
import type { IDataValidationRule } from '@alaarab/ogrid-core';
import { conditionalFormatsOf } from './conditionalFormats';
import { FormatToolbar } from './FormatToolbar';
import { gridLayoutProps, SelectionStore, viewsOf } from './gridAdapter';
import { formatWithNumFmt } from '@alaarab/ogrid-core/number-format';
import type { WorkbookLoadOptions } from './loadWorkbook';
import { cellKey, type SheetRow, type SheetToGridDataOptions } from './sheetMapper';
import { textToType, typeInto } from './typedCells';
import { ERROR_CODES, type Workbook } from './workbook';
import type { DateOrder, TypedValue } from './workbook/typedText';
import { XlsxWorkbookDocument, type XlsxSheetState } from './xlsxDocument';

const MediaLayer = /* @__PURE__ */ lazy(() => import('./XlsxMediaLayer').then((m) => ({ default: m.XlsxMediaLayer })));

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
  limits?: Omit<WorkbookLoadOptions, 'headerRow' | 'dateOrder'>;
  /** Called when the load limits cut off a part of the displayed sheet. */
  onTruncated?: (notice: XlsxTruncationNotice) => void;
  /** Allow cell editing (values and formulas). Defaults to false (read-only preview). */
  editable?: boolean;
  /**
   * How to read typed and pasted dates such as 3/4/2024: month or day first.
   * Default `mdy`. In a CSV file such dates stay text unless this is set.
   */
  dateOrder?: 'mdy' | 'dmy';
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

type ValueKind = 'number' | 'text' | 'boolean' | 'empty';
const ALIGNMENT = { number: 'right', boolean: 'center', text: 'left' } as const;
const NO_STYLE: XlsxCellStyle = {};

function valueKind(v: unknown): ValueKind {
  if (v === '' || v == null) return 'empty';
  if (typeof v === 'number' || v instanceof Date) return 'number';
  return typeof v === 'boolean' || (typeof v === 'string' && ERROR_CODES.has(v)) ? 'boolean' : 'text';
}

/** What the document has on a sheet, or what is wrong with a damaged one. */
function openSheet(doc: XlsxWorkbookDocument, name: string): { state?: XlsxSheetState | undefined; error?: string } {
  try {
    return { state: doc.sheet(name) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** A value on its way to a cell with this number format. A date needs one to look like a date. */
function copied(value: unknown, numFmt: string | undefined): { value: unknown; numFmt?: string } {
  if (!(value instanceof Date) || (numFmt && numFmt !== 'General')) return { value: value ?? '' };
  return { value, numFmt: value.getTime() % 86_400_000 ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd' };
}

/** Display-layer columns: numFmt formatting + cell styles, read live from the sheet state. */
function useStyledColumns(doc: XlsxWorkbookDocument, state: XlsxSheetState | undefined, palette: ThemePalette, editable: boolean, dateOrder: DateOrder, typedFormats: Map<string, TypedValue>): IColumnDef<SheetRow>[] {
  return useMemo(() => {
    if (!state) return [];
    const date1904 = doc.workbook.properties.date1904 === true;
    const cssCache = new WeakMap<XlsxCellStyle, Map<string, CssStyle | undefined>>();
    const cssFor = (style: XlsxCellStyle = NO_STYLE, kind: ValueKind, color: string | undefined, align: CssStyle['textAlign'], usual: CssStyle['textAlign']) => {
      let byKind = cssCache.get(style);
      if (!byKind) { byKind = new Map(); cssCache.set(style, byKind); }
      const k = `${kind}|${color ?? ''}|${usual}`;
      if (byKind.has(k)) return byKind.get(k);
      const css = styleToCss(style, palette, kind, color ? { color } : undefined);
      // The grid aligns a column by its type; numbers go to the right in any column.
      const aligned = css?.position || align === usual ? css : { ...css, flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', textAlign: align };
      byKind.set(k, aligned);
      return aligned;
    };
    return state.columns.map((col) => {
      const columnId = col.columnId;
      // An empty cell can show a value of an array formula.
      const cellValueOf = (item: SheetRow) => isFormulaText(item[columnId]) || isBlank(item[columnId]) ? doc.getValue(state.name, item.__rowIdx, columnId) : item[columnId];
      const numFmtOf = (item: SheetRow) => state.styleAt(item.__rowIdx, columnId)?.numFmt;
      const usual = col.type === 'numeric' ? 'right' : 'left';
      return {
        ...col,
        editable,
        // A sheet's column can hold anything, whatever most of its cells have.
        ...(col.type === 'boolean' ? { type: 'text' as const } : {}),
        cellEditor: 'text',
        editFormatter: (value: unknown, item: SheetRow) => textToType(value, numFmtOf(item), dateOrder),
        valueParser: ({ newValue, sourceValue, data }: IValueParserParams<SheetRow>) => {
          // A copy keeps the value it has. What was typed or came from elsewhere is text to read.
          const typed = sourceValue !== undefined ? copied(sourceValue, numFmtOf(data)) : typeof newValue === 'string' ? typeInto(newValue, numFmtOf(data), dateOrder) : { value: newValue };
          const key = cellKey(data.__rowIdx, columnId);
          if (typed.numFmt) typedFormats.set(key, typed as TypedValue);
          else typedFormats.delete(key);
          return typed.value;
        },
        valueFormatter: (content: unknown, item: SheetRow) => {
          const value = withoutMark(content);
          const formatted = formatWithNumFmt(value, displayFormat(numFmtOf(item)), date1904);
          return formatted ? formatted.text : value == null ? '' : String(value);
        },
        // Copy/paste carries the stored value, not the display text, so pasting
        // "$1,234.00" back is never needed; formula cells copy their formula.
        clipboardFormatter: (value: unknown) =>
          value instanceof Date ? dateToEditText(value) : value == null ? '' : String(value),
        cellStyle: (item: SheetRow) => {
          const style = state.styleAt(item.__rowIdx, columnId);
          const value = cellValueOf(item);
          const kind = valueKind(value);
          const color = style?.numFmt ? formatWithNumFmt(value, displayFormat(style.numFmt), date1904)?.color : undefined;
          return cssFor(style, kind, color, kind === 'empty' ? usual : ALIGNMENT[kind], usual) as React.CSSProperties;
        },
      } as IColumnDef<SheetRow>;
    });
  }, [doc, state, palette, editable, dateOrder, typedFormats]);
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
  dateOrder = 'mdy',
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
  if (editable) doc.keepRoom();
  const { state, error } = openSheet(doc, sheetName);
  // Before the browser paints, so that there is always something to go on in after the last cell.
  useLayoutEffect(() => {
    if (editable && state) doc.makeRoom(sheetName);
  });
  const onPasteOverflow = useCallback(({ rows: below, columns: beyond }: IPasteOverflowEvent) => {
    const sheet = doc.sheet(sheetName);
    if (sheet) doc.makeRoom(sheetName, { rowCount: sheet.rows.length + sheet.source.firstRowNumber - 1 + below, columnCount: sheet.columns.length + beyond });
  }, [doc, sheetName]);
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
  // The number formats that typed text brings along, on their way from the parser to the document.
  const typedFormats = useRef(new Map<string, TypedValue>()).current;
  const columns = useStyledColumns(doc, state, palette, editable, dateOrder, typedFormats);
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
    if (!engine) return;
    const controller = new AbortController();
    (editable ? doc.prepareFormulas(controller.signal) : doc.completeFormulas()).catch(() => {});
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
    const key = cellKey(rowId, e.columnId);
    const typed = typedFormats.get(key);
    typedFormats.delete(key);
    const value = e.literalText && isFormulaText(e.newValue) ? "'" + e.newValue : e.newValue;
    doc.setCellValues(sheetName, [{ rowId, columnId: e.columnId, value }]);
    if (typed && Object.is(typed.value, e.newValue)) doc.applyStyle(sheetName, { rowIds: [rowId], columnIds: [e.columnId] }, { kind: 'numFmt', value: typed.numFmt ?? null });
    // A line break typed into a cell (Alt+Enter) turns on Wrap Text, as in Excel.
    // Same task as the value change, so one undo step reverts both.
    if (typeof e.newValue === 'string' && e.newValue.includes('\n')
      && !doc.sheet(sheetName)?.styleAt(rowId, e.columnId)?.alignment?.wrapText) {
      doc.applyStyle(sheetName, { rowIds: [rowId], columnIds: [e.columnId] }, { kind: 'wrapText', value: true });
    }
  }, [doc, sheetName, typedFormats]);
  const onCellsMoved = useCallback(({ cells }: ICellsMovedEvent) => doc.moveCells(sheetName, cells), [doc, sheetName]);
  const onCellsCopied = useCallback(({ cells, sheet }: ICellsCopiedEvent) => doc.copyFormats(sheetName, cells, sheet), [doc, sheetName]);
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
  const [selection] = useState(() => new SelectionStore());
  const gridKey = state && gridKeyFor(state.layout);
  // A grid that takes the place of another one goes on where that was.
  useLayoutEffect(() => {
    const view = gridKey === undefined ? undefined : viewsOf(doc).get(sheetName);
    if (view) apiRef.current?.setView(view);
    else selection.set(null);
  }, [doc, sheetName, gridKey, selection]);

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
  // scroll over the entire dataset. Blank rows after the data are no reason to
  // draw them, hence the low `threshold`. `rowHeight` is the default row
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
    formulaFunctions: doc.formulaFunctions,
    firstRowNumber: source.firstRowNumber,
    dataValidations: state.dataValidations,
    validationSourceResolver: validationResolver,
    allowValidationEditing: editable,
    circleInvalidData,
    ...(editable ? { onDataValidationsChange } : {}),
    editable,
    onCellSelectionChange: selection.set,
    allowStructureEdits: editable,
    rangeMove: editable,
    cellDrop: editable,
    ...(editable ? { onCellValueChanged, onCellsMoved, onCellsCopied, onPasteOverflow, onRowsChange, onColumnsChange, createRow } : {}),
    ...(editable ? { onUndo, onRedo, onColumnResized, onRowResized } : {}),
    canUndo: editable && doc.canUndo(sheetName),
    canRedo: editable && doc.canRedo(sheetName),
    // Excel notes: shown read-only, editable (undoable, exported) with the grid.
    cellNotes: state.notes,
    ...(editable ? { onCellNotesChange } : {}),
    // Excel conditional formats, read from the sheet; export writes the originals back untouched.
    ...(conditionalFormats?.length ? { conditionalFormats } : {}),
    // Sheet row heights render (variable-height virtual scrolling); dragging a
    // row number's bottom edge resizes a row and is saved on export.
    rowResize: editable,
    rowHeights,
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
    virtualScroll: { enabled: true, paginate: false, threshold: 40, rowHeight, columns: columns.length > 100 },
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
          readOnly={!editable}
          document={doc}
          sheetName={sheetName}
          selection={selection}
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
      <ViewKeeper key={`view ${gridKey}`} views={viewsOf(doc)} sheetName={sheetName} apiRef={apiRef} />
      <OGrid<SheetRow> key={gridKey} {...gridProps} ref={apiRef} />
      {hasMedia && <Suspense fallback={null}><MediaLayer worksheet={worksheet} rootRef={wrapperRef} apiRef={apiRef} headerPromoted={source.firstRowNumber === 2} rowHeight={rowHeight} rowHeights={rowHeights} /></Suspense>}
    </div>
  );
}

/** Notes the view of the grid after it just before that goes away. */
function ViewKeeper({ views, sheetName, apiRef }: { views: ReturnType<typeof viewsOf>; sheetName: string; apiRef: React.RefObject<IOGridApi<SheetRow> | null> }): null {
  useLayoutEffect(() => () => {
    if (apiRef.current) views.set(sheetName, apiRef.current.getView());
  }, [views, sheetName, apiRef]);
  return null;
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
