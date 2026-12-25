// Multi-sheet wrapper. Accepts either a Blob (read on mount) or a workbook
// that is already there. Renders a sheet-tab strip across the top and the
// active sheet's grid below.

import { lazy, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { WorkbookSheetTabs } from './WorkbookSheetTabs';
import { XlsxGrid, type XlsxGridProps } from './XlsxGrid';
import { workbookFromBlob } from './loadWorkbook';
import { tabColorOf, type SheetToGridDataOptions } from './sheetMapper';
import type { StreamedXlsxWorkbook } from './streamWorkbook';
import type { Workbook, Worksheet } from './workbook';
import { XlsxWorkbookDocument } from './xlsxDocument';

type Source = { blob: Blob } | { workbook: Workbook };

export type XlsxWorkbookGridProps = Source & {
  /** Show rows while the file is still being read. Defaults to true for Blobs of at least 1 MiB without onDocument. */
  streaming?: boolean;
  /** Receives the completed preview and its lazy document/export methods. */
  onStreamedWorkbook?: (workbook: StreamedXlsxWorkbook) => void;
  onLoadProgress?: (percent: number) => void;
  /** Reuse a prepared document (for example after a streaming preview). */
  document?: XlsxWorkbookDocument;
  /** CSS height of the whole component. Defaults to '100%'. */
  height?: number | string;
  /** Initial sheet to display. Defaults to the first one. Naming a hidden sheet shows it. */
  initialSheet?: string;
  density?: 'compact' | 'normal' | 'comfortable';
  /** Called when the user switches sheets. */
  onSheetChange?: (sheetName: string) => void;
  /** See {@link XlsxGridProps.dateOrder}. */
  dateOrder?: XlsxGridProps['dateOrder'];
  /** See {@link SheetToGridDataOptions.headerRow}. Defaults to 'auto'. */
  headerRow?: SheetToGridDataOptions['headerRow'];
  /** Per-sheet load limits; see {@link XlsxGridProps.limits}. */
  limits?: XlsxGridProps['limits'];
  onTruncated?: XlsxGridProps['onTruncated'];
  /** Allow cell editing. Defaults to false (read-only preview). */
  editable?: boolean;
  /** Outline existing invalid cells with red ellipses. */
  circleInvalidData?: boolean;
  /** Show the formatting toolbar. Defaults to `editable`. */
  toolbar?: boolean;
  /** When set, the toolbar shows an Export button that downloads the workbook under this name. */
  exportFileName?: string;
  /**
   * Called with the editable document once the workbook is loaded (and again
   * when it is replaced). Keep it to export: `await doc.toBlob()`.
   * Supplying this disables automatic streaming. With explicit `streaming: true`,
   * delivery is deferred until Enable editing prepares the full document.
   */
  onDocument?: (document: XlsxWorkbookDocument) => void;
};

const StreamingWorkbookGrid = /* @__PURE__ */ lazy(() => import('./StreamingWorkbookGrid'));

export function XlsxWorkbookGrid(props: XlsxWorkbookGridProps) {
  if ('blob' in props && props.blob && (props.streaming ?? (!props.onDocument && props.blob.size >= 1024 ** 2))) {
    return <Suspense fallback={<div style={loadingStyle}>Loading workbook…</div>}><StreamingWorkbookGrid {...props} blob={props.blob} /></Suspense>;
  }
  return <LoadedWorkbookGrid {...props} />;
}

/** @param props.startSheet The sheet to show first, when that isn't `initialSheet` any more. */
export function LoadedWorkbookGrid(props: XlsxWorkbookGridProps & { startSheet?: string }) {
  const { height = '100%', initialSheet, density, onSheetChange, headerRow, limits, onTruncated, editable, dateOrder, circleInvalidData, toolbar, exportFileName, onDocument, document: documentProp, startSheet = initialSheet } = props;
  const sourceBlob = 'blob' in props ? props.blob : null;
  const sourceWorkbook = 'workbook' in props ? props.workbook : null;
  const [workbook, setWorkbook] = useState<Workbook | null>(sourceWorkbook);
  // Once identified as Excel, this Blob's decoding is independent of the entry preference.
  const [binary, setBinary] = useState<{ blob: Blob; order: typeof dateOrder }>();
  const csvOrder = binary && binary.blob === sourceBlob ? binary.order : dateOrder;
  const [error, setError] = useState<string | null>(null);
  const { maxRows, maxCols, maxCells, maxFileBytes, maxUncompressedBytes } = limits ?? {};

  useEffect(() => {
    if (sourceWorkbook) {
      setError(null);
      setWorkbook(sourceWorkbook);
      return;
    }
    if (!sourceBlob) {
      setWorkbook(null);
      setError('A workbook or blob is required');
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setError(null);
    // Drop the previous file's workbook so it isn't shown (and editable)
    // while the new one parses.
    setWorkbook(null);
    workbookFromBlob(sourceBlob, { maxRows, maxCols, maxCells, maxFileBytes, maxUncompressedBytes, dateOrder: csvOrder }, signal)
      .then((loaded) => {
        if (signal.aborted) return;
        setBinary(loaded.source ? { blob: sourceBlob, order: csvOrder } : undefined);
        setWorkbook(loaded);
      })
      .catch((reason) => { if (!signal.aborted) setError(String(reason?.message ?? reason)); });
    return () => controller.abort();
  }, [sourceBlob, sourceWorkbook, maxRows, maxCols, maxCells, maxFileBytes, maxUncompressedBytes, csvOrder]);

  const sheetNames = useMemo(() => shownSheets(workbook?.worksheets ?? [], initialSheet), [workbook, initialSheet]);
  // One document per loaded workbook and mapping options: edits survive sheet switches.
  const doc = useMemo(
    () => documentProp ?? (workbook ? new XlsxWorkbookDocument(workbook, { headerRow, maxRows, maxCols, maxCells }) : null),
    [documentProp, workbook, headerRow, maxRows, maxCols, maxCells],
  );
  const onDocumentRef = useRef(onDocument);
  onDocumentRef.current = onDocument;
  useEffect(() => {
    if (doc) onDocumentRef.current?.(doc);
  }, [doc]);
  const tabColors = useMemo(
    () => new Map(workbook?.worksheets.map((w) => [w.name, tabColorOf(w)]) ?? []),
    [workbook],
  );
  const [active, setActive] = useState<string | null>(null);
  const idBase = useId();
  const selectSheet = (name: string) => {
    setActive(name);
    onSheetChange?.(name);
  };

  // Pick the first sheet to show once the workbook is in.
  useEffect(() => {
    if (!sheetNames.length) { setActive(null); return; }
    const wanted = startSheet && sheetNames.includes(startSheet) ? startSheet : (sheetNames[0] ?? null);
    setActive(wanted);
  }, [sheetNames, startSheet]);

  // A sheet is read when it is first shown, in pieces, so that a large one doesn't hold up the page.
  const [read, setRead] = useState<{ doc: XlsxWorkbookDocument; sheet: string } | null>(null);
  const isRead = read?.doc === doc && read?.sheet === active;
  // Before the browser paints, so that a small sheet appears at once.
  useLayoutEffect(() => {
    if (!doc || !active) return;
    const controller = new AbortController();
    const { signal } = controller;
    // The grid says so when the sheet is damaged. The other sheets, and what was changed on them, are still there.
    const show = () => { if (!signal.aborted) setRead({ doc, sheet: active }); };
    if (editable) doc.keepRoom();
    doc.loadSheet(active, signal).then(show, show);
    return () => controller.abort();
  }, [doc, active, editable]);

  if (error) {
    return <div style={errorStyle}>Could not parse workbook: {error}</div>;
  }
  if (workbook && sheetNames.length === 0) {
    return <div style={loadingStyle}>Workbook has no sheets.</div>;
  }
  if (!workbook || !active || !doc) {
    return <div style={loadingStyle}>Loading workbook…</div>;
  }

  return (
    <div style={{ ...rootStyle, height }}>
      <WorkbookSheetTabs sheetNames={sheetNames} active={active} onSelect={selectSheet} idBase={idBase} tabColors={tabColors} />
      <div
        style={gridWrapStyle}
        id={`${idBase}-panel`}
        {...(sheetNames.length > 1
          ? { role: 'tabpanel', 'aria-labelledby': `${idBase}-tab-${sheetNames.indexOf(active)}` }
          : {})}
      >
        {!isRead && !doc.isLoaded(active) ? <div style={loadingStyle}>Loading sheet…</div> : <XlsxGrid
          key={active}
          workbook={workbook}
          document={doc}
          sheetName={active}
          density={density}
          headerRow={headerRow}
          dateOrder={dateOrder}
          limits={limits}
          onTruncated={onTruncated}
          editable={editable}
          circleInvalidData={circleInvalidData}
          toolbar={toolbar}
          exportFileName={exportFileName}
        />}
      </div>
    </div>
  );
}

/** Tabs to show: the sheets that aren't hidden, and one that was asked for. All of them if that leaves none, unless there are more to come. */
export function shownSheets(sheets: readonly Worksheet[], wanted?: string, isLoading = false): string[] {
  const shown = sheets.filter(({ state, name }) => state === 'visible' || name === wanted);
  return (shown.length || isLoading ? shown : sheets).map(({ name }) => name);
}

// Inline, so that consumers don't need to import a separate stylesheet.
const rootStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  width: '100%',
  minHeight: 0,
  background: 'var(--bg, transparent)',
  color: 'var(--fg, inherit)',
};

const gridWrapStyle: React.CSSProperties = {
  flex: '1 1 auto',
  minHeight: 0,
  display: 'flex',
};
const loadingStyle: React.CSSProperties = {
  margin: 'auto', padding: 40, textAlign: 'center', opacity: 0.7,
};
const errorStyle: React.CSSProperties = {
  margin: 'auto', padding: 40, textAlign: 'center', color: 'var(--warn, #f14c4c)',
};
