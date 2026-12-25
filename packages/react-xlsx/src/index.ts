// Public surface for @alaarab/ogrid-react-xlsx.
//
// Two ways to use this package:
//
//   1. React consumers — import the components directly:
//      import { XlsxWorkbookGrid } from '@alaarab/ogrid-react-xlsx';
//      <XlsxWorkbookGrid blob={file} />
//
//   2. Imperative consumers (vanilla JS / no-build apps) — call mount():
//      import { mount } from '@alaarab/ogrid-react-xlsx';
//      const unmount = mount(domNode, { blob });
//      // ... when done:
//      unmount();
//
// React 19 does not auto-unmount when the host node is removed from the
// DOM, so imperative consumers MUST call the returned unmount() before
// detaching the node, or event listeners + state will leak.
//
// React: 18 or 19 (mount() uses react-dom/client, which React 17 lacks).
//
// Format support: .xlsx, .xlsm and CSV/TSV, through the workbook engine in
// ./workbook. The engine works without a grid, or React, too:
//      import { readXlsx, Workbook } from '@alaarab/ogrid-react-xlsx/workbook';

import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Workbook } from './workbook';
import { XlsxWorkbookGrid, type XlsxWorkbookGridProps } from './XlsxWorkbookGrid';
export { XlsxGrid, type XlsxGridProps, type XlsxTruncationNotice } from './XlsxGrid';
export { XlsxWorkbookGrid, type XlsxWorkbookGridProps } from './XlsxWorkbookGrid';
export { streamWorkbook, type StreamedXlsxWorkbook, type XlsxStreamOptions, type XlsxStreamChunk, type XlsxStreamSheet } from './streamWorkbook';
export { workbookFromBlob, DEFAULT_MAX_FILE_BYTES, DEFAULT_MAX_UNCOMPRESSED_BYTES, type WorkbookLoadOptions } from './loadWorkbook';
export { columnWidthToPx, pxToColumnWidth, DEFAULT_COLUMN_WIDTH_CHARS } from './workbook/units';
export { readXlsx, saveXlsx, Workbook, XLSX_MIME_TYPE } from './workbook';
export {
  sheetToGridData,
  listSheets,
  cellKey,
  isDefaultStyle,
  type SheetFormula,
  type SheetGridData,
  type SheetFormatting,
  type SheetRow,
  type SheetToGridDataOptions,
  DEFAULT_MAX_ROWS,
  DEFAULT_MAX_COLS,
  DEFAULT_MAX_CELLS,
} from './sheetMapper';
export {
  exportToXlsx,
  workbookFromGridData,
  type XlsxExportOptions,
} from './exportToXlsx';
export { XlsxWorkbookDocument, type SheetFormulaEngine, type XlsxDocumentOptions, type XlsxSheetState } from './xlsxDocument';
export { conditionalFormatsOf, type ConditionalFormatLayout } from './conditionalFormats';
export { FormatToolbar, type FormatToolbarProps } from './FormatToolbar';
export { formatWithNumFmt, formatGeneral, isDateFormat, type FormattedValue } from '@alaarab/ogrid-core/number-format';
export {
  styleToCss,
  colorToCss,
  applyStyleEdit,
  applyBorderSides,
  borderSidesForCell,
  themePaletteOf,
  NUMBER_FORMAT_PRESETS,
  COMMON_FONTS,
  DEFAULT_THEME_PALETTE,
  type XlsxCellStyle,
  type StyleEdit,
  type ThemePalette,
  type BorderOptions,
  type BorderScope,
  type BorderLineStyle,
} from './cellStyles';
export { SelectionStore, type IMergedCell, type XlsxSelection } from './gridAdapter';

export interface MountOptions {
  streaming?: XlsxWorkbookGridProps['streaming'];
  onStreamedWorkbook?: XlsxWorkbookGridProps['onStreamedWorkbook'];
  onLoadProgress?: XlsxWorkbookGridProps['onLoadProgress'];
  /** Pre-parsed workbook (use this OR blob, not both). */
  workbook?: Workbook;
  /** Raw blob — parsed lazily inside the component. */
  blob?: Blob;
  initialSheet?: string;
  density?: 'compact' | 'normal' | 'comfortable';
  height?: number | string;
  onSheetChange?: (sheetName: string) => void;
  /** How to read typed and pasted dates such as 3/4/2024, and those in CSV files; see {@link XlsxWorkbookGridProps.dateOrder}. */
  dateOrder?: XlsxWorkbookGridProps['dateOrder'];
  /** See {@link SheetToGridDataOptions.headerRow}. Defaults to 'auto'. */
  headerRow?: 'auto' | 'header' | 'none';
  /** Load limits for untrusted files; see {@link XlsxWorkbookGridProps.limits}. */
  limits?: XlsxWorkbookGridProps['limits'];
  onTruncated?: XlsxWorkbookGridProps['onTruncated'];
  /** Allow cell editing. Defaults to false. */
  editable?: boolean;
  /** Outline existing invalid cells with red ellipses. */
  circleInvalidData?: boolean;
  /** Show the formatting toolbar. Defaults to `editable`. */
  toolbar?: boolean;
  /** Toolbar Export button file name; omit to hide the button. */
  exportFileName?: string;
  /** Receives the editable document (for `await doc.toBlob()`). */
  onDocument?: XlsxWorkbookGridProps['onDocument'];
}

const mountedRoots = new WeakMap<Element, { root: Root; pendingUnmount: boolean; generation: number }>();

/** Imperative mount for non-React hosts. Returns an unmount function. */
export function mount(node: Element, opts: MountOptions): () => void {
  if (!opts.workbook && !opts.blob) throw new Error('A workbook or blob is required');
  let entry = mountedRoots.get(node);
  if (!entry) {
    entry = { root: createRoot(node), pendingUnmount: false, generation: 0 };
    mountedRoots.set(node, entry);
  }
  const mounted = entry;
  const generation = ++mounted.generation;
  mounted.pendingUnmount = false;
  const props = (
    opts.workbook
      ? { workbook: opts.workbook, ...rest(opts) }
      : { blob: opts.blob as Blob, ...rest(opts) }
  ) as XlsxWorkbookGridProps;
  mounted.root.render(createElement(XlsxWorkbookGrid, { ...props, key: generation }));
  return () => {
    // Defer unmount one microtask — React warns if you unmount inside an
    // active render tree (which can happen if a host event triggers
    // close synchronously during a child's commit).
    if (mounted.generation !== generation || mounted.pendingUnmount) return;
    mounted.pendingUnmount = true;
    queueMicrotask(() => {
      if (mounted.generation !== generation || !mounted.pendingUnmount) return;
      mounted.root.unmount();
      mountedRoots.delete(node);
    });
  };
}

function rest(opts: MountOptions) {
  const { workbook: _w, blob: _b, ...r } = opts;
  return r;
}

export { readDataValidations, writeDataValidations, validationSourceResolver } from './dataValidation';
