import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { OGrid } from '@alaarab/ogrid-react-radix';
import type { IOGridProps, IColumnDef } from '@alaarab/ogrid-react-radix';
import { indexToColumnLetter } from '@alaarab/ogrid-core';
import type { IDataSource } from '@alaarab/ogrid-core';
import { WorkbookSheetTabs } from './WorkbookSheetTabs';
import { ROW_HEIGHT_BY_DENSITY } from './XlsxGrid';
import { LoadedWorkbookGrid, shownSheets, XlsxWorkbookGrid, type XlsxWorkbookGridProps } from './XlsxWorkbookGrid';
import { describeColumns, gridColumns, hasUnsolved, HEADER_SAMPLE, loadedExtent, tabColorOf, type SheetRow } from './sheetMapper';
import { streamWorkbook, type StreamedXlsxWorkbook, type XlsxStreamSheet } from './streamWorkbook';
import { isZip } from './workbook/package';
import type { XlsxWorkbookDocument } from './xlsxDocument';

/** Milliseconds between updates while rows come in. */
const REFRESH = 100;

type Phase = 'loading' | 'ready' | 'preparing' | 'cancelled' | 'not-xlsx';
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

export default function StreamingWorkbookGrid(props: XlsxWorkbookGridProps & { blob: Blob }) {
  const { blob, headerRow, dateOrder, initialSheet, limits, editable, exportFileName, height = '100%', density = 'compact' } = props;
  const { maxRows, maxCols, maxCells, maxFileBytes, maxUncompressedBytes } = limits ?? {};
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState('');
  const [percent, setPercent] = useState(0);
  const [sheets, setSheets] = useState<ReadonlyMap<string, XlsxStreamSheet>>(new Map());
  // Rows are added to the sheets in place; this makes the grid look again.
  const [, setRefreshes] = useState(0);
  const [picked, setPicked] = useState(initialSheet);
  const [result, setResult] = useState<StreamedXlsxWorkbook>();
  const [document, setDocument] = useState<XlsxWorkbookDocument>();
  const idBase = useId();
  const abort = useRef<AbortController | null>(null);
  const callbacks = useRef(props);
  callbacks.current = props;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    abort.current = controller;
    const reading = new Map<string, XlsxStreamSheet>();
    setPhase('loading'); setError(''); setPercent(0); setSheets(reading); setResult(undefined); setDocument(undefined);
    setPicked(callbacks.current.initialSheet);
    let refreshed = 0;
    void (async () => {
      if (!isZip(await blob.slice(0, 4).arrayBuffer())) { if (!signal.aborted) setPhase('not-xlsx'); return; }
      const loaded = await streamWorkbook(blob, {
        headerRow, maxRows, maxCols, maxCells, maxFileBytes, maxUncompressedBytes, dateOrder, signal,
        onProgress: (value) => { setPercent(value); callbacks.current.onLoadProgress?.(value); },
        onChunk: ({ sheet }) => {
          const isNew = !reading.has(sheet.name);
          reading.set(sheet.name, sheet);
          if (isNew || sheet.complete || performance.now() - refreshed > REFRESH) { refreshed = performance.now(); setRefreshes((n) => n + 1); }
          if (sheet.truncated) {
            const loadLimits = { maxRows, maxCols, maxCells };
            const { rowCount, columnCount } = loadedExtent(sheet, loadLimits);
            const { promoted } = previewOf(sheet, headerRow, loadLimits);
            callbacks.current.onTruncated?.({ sheetName: sheet.name, loadedRows: rowCount - (promoted ? 1 : 0), loadedColumns: columnCount, rowCount: sheet.rowCount, columnCount: sheet.columnCount });
          }
        },
      });
      // Cancelled just as it was done.
      if (signal.aborted) return;
      setPhase('ready'); setResult(loaded); setSheets(loaded.sheets); callbacks.current.onStreamedWorkbook?.(loaded);
    })().catch((reason) => { if (!signal.aborted) setError(messageOf(reason)); });
    return () => controller.abort();
  }, [blob, headerRow, maxRows, maxCols, maxCells, maxFileBytes, maxUncompressedBytes, dateOrder]);

  // Navigation must not reload the source or discard its editable document.
  useEffect(() => { setPicked(initialSheet); }, [initialSheet]);

  const sheetNames = shownSheets([...sheets.values()].map(({ worksheet }) => worksheet), initialSheet, phase === 'loading');
  const active = picked !== undefined && sheetNames.includes(picked) ? picked : sheetNames[0] ?? '';
  const pick = (name: string) => { setPicked(name); callbacks.current.onSheetChange?.(name); };
  const sheet = sheets.get(active);
  const rowCount = sheet?.rows.length ?? 0;
  const columnCount = sheet?.columnCount ?? 0;
  // The first rows decide on the columns; new columns for every stretch of rows would rebuild the grid's header each time.
  const sampled = Math.min(rowCount, HEADER_SAMPLE);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `sheet` is filled in place; its size says when there is more.
  const preview = useMemo(() => sheet && previewOf(sheet, headerRow, limits), [sheet, headerRow, sampled, columnCount]);
  const offset = preview?.promoted ? 1 : 0;
  const shownRows = Math.max(0, rowCount - offset);
  // A windowed source avoids rebuilding OGrid's full row order as rows come
  // in. Only the rows in view are copied into grid state.
  const dataSource = useMemo<IDataSource<SheetRow>>(() => ({
    getRowCount: async () => shownRows,
    getRows: async ({ start, end }) => ({ items: sheet?.rows.slice(start + offset, end + offset) ?? [], totalCount: shownRows }),
  }), [sheet, shownRows, offset]);

  const enableEditing = async () => {
    const signal = abort.current?.signal;
    if (!result) return;
    setPhase('preparing');
    try {
      const loaded = await result.loadDocument(signal);
      await loaded.loadSheet(active, signal);
      if (signal?.aborted) return;
      setDocument(loaded);
      setSheets(new Map()); setResult(undefined);
    } catch (reason) {
      if (!signal?.aborted) setError(messageOf(reason));
    }
  };
  const cancel = () => { abort.current?.abort(); setPhase('cancelled'); setSheets(new Map()); setResult(undefined); };

  if (error) return <div role="alert">Could not parse workbook: {error}</div>;
  if (phase === 'not-xlsx') return <XlsxWorkbookGrid {...props} streaming={false} />;
  if (phase === 'cancelled') return <div role="status">Workbook loading cancelled.</div>;
  if (document) return <LoadedWorkbookGrid {...props} blob={undefined as never} workbook={document.workbook} document={document} startSheet={picked} onSheetChange={pick} />;

  const rowHeight = ROW_HEIGHT_BY_DENSITY[density];
  const gridProps: IOGridProps<SheetRow> = {
    dataSource,
    columns: (preview?.columns ?? []) as IColumnDef<SheetRow>[], getRowId: (row: SheetRow) => row.__rowIdx,
    defaultSortBy: '', cellReferences: true, density, rowHeight,
    virtualScroll: { enabled: true, paginate: false, rowHeight, columns: (preview?.columns.length ?? 0) > 100 },
    statusBar: true, columnChooser: false,
  };
  const loading = phase === 'loading';
  const preparing = phase === 'preparing';
  const usable = phase === 'ready' && result !== undefined;
  const button = { type: 'button' as const, className: 'ogrid-stream-button' };
  return (
    <div style={{ height, width: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <style>{STREAM_CSS}</style>
      <div className="ogrid-stream-toolbar">
        {loading && <><span role="status">Loading… {percent}%</span><progress aria-label="Workbook loading" max={100} value={percent} /></>}
        {preparing && <span role="status">Preparing editable workbook…</span>}
        {(loading || preparing) && <button {...button} onClick={cancel}>Cancel</button>}
        {editable && !preparing && <button {...button} data-primary="" disabled={!usable} onClick={() => { void enableEditing(); }}>Enable editing</button>}
        {exportFileName && <button {...button} disabled={!usable} onClick={() => { void result?.download(exportFileName).catch((reason) => setError(messageOf(reason))); }}>Export</button>}
        {usable && <span>{shownRows.toLocaleString()} rows loaded{sheet?.truncated ? ' (load limit reached)' : ''}</span>}
      </div>
      <WorkbookSheetTabs sheetNames={sheetNames} active={active} idBase={idBase} onSelect={pick} tabColors={new Map([...sheets.values()].map(({ name, worksheet }) => [name, tabColorOf(worksheet)]))} />
      <div id={`${idBase}-panel`} style={{ flex: '1 1 auto', minHeight: 0, display: 'flex' }}
        {...(sheetNames.length > 1 ? { role: 'tabpanel', 'aria-labelledby': `${idBase}-tab-${sheetNames.indexOf(active)}` } : {})}
      >{preview && <OGrid key={active} {...gridProps} />}</div>
      {usable && !sheets.size && <div>Workbook has no sheets.</div>}
    </div>
  );
}

/** Columns for the rows read so far. Sorting would only sort those, so there is none. */
function previewOf(sheet: XlsxStreamSheet, headerRow: XlsxWorkbookGridProps['headerRow'], limits: XlsxWorkbookGridProps['limits'] = {}) {
  const letters = Array.from({ length: loadedExtent(sheet, limits).columnCount }, (_, i) => indexToColumnLetter(i));
  const { promoted, names, types } = describeColumns(sheet.rows, letters, headerRow, hasUnsolved(sheet.worksheet));
  return { promoted, columns: gridColumns(sheet.worksheet, letters, names, types).map((column) => ({ ...column, sortable: false })) };
}

// These themed styles travel with the lazy preview, like the sheet tabs.
const STREAM_CSS = `
.ogrid-stream-toolbar { display:flex; flex-wrap:wrap; gap:12px; padding:12px 16px; align-items:center; font:13px/20px var(--ogrid-font); font-variant-numeric:tabular-nums; color:var(--ogrid-fg); background:var(--ogrid-bg-subtle); border-bottom:1px solid var(--ogrid-border); }
.ogrid-stream-toolbar progress { width:140px; height:8px; accent-color:var(--ogrid-selection-color,#217346); }
.ogrid-stream-button { padding:4px 12px; min-height:32px; font:inherit; font-weight:500; cursor:pointer; color:var(--ogrid-fg,#242424); background:var(--ogrid-bg,#fff); border:1px solid var(--ogrid-border,#ccc); border-radius:var(--ogrid-radius,4px); }
.ogrid-stream-button[data-primary] { color:var(--ogrid-primary-fg,#fff); background:var(--ogrid-primary,#217346); border-color:transparent; }
.ogrid-stream-button:focus-visible { outline:2px solid var(--ogrid-ring); outline-offset:2px; }
.ogrid-stream-button:hover:not(:disabled) { box-shadow:inset 0 0 0 1px var(--ogrid-muted); }
.ogrid-stream-button:disabled { cursor:default; opacity:0.5; }
`;
