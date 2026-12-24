// Shows a large file while it is still being read: values only, sheet by
// sheet. The full workbook is loaded when someone asks for it.

import { indexToColumnLetter, triggerBlobDownload } from '@alaarab/ogrid-core';
import { gridValue } from './cellValues';
import { checkFileSize, unpackedLimit, workbookFromBlob, type WorkbookLoadOptions } from './loadWorkbook';
import { loadedExtent, rowFactory, type SheetRow } from './sheetMapper';
import { MAX_ROW } from './workbook/address';
import { readValue, type SheetContext } from './workbook/readSheet';
import type { FormulaSource, RowHandler } from './workbook/rowParser';
import { Turns } from './workbook/steps';
import { openXlsxStream } from './workbook/stream';
import type { Worksheet } from './workbook/worksheet';
import { fittingName } from './workbook/writeWorkbook';
import type { XmlElement } from './workbook/xml';
import type { XlsxWorkbookDocument } from './xlsxDocument';

/** What has been read of a sheet so far. */
export interface XlsxStreamSheet {
  name: string;
  /** Rows by their place on the sheet, a header row included. */
  rows: SheetRow[];
  /** Size of the sheet as far as it has been read, and of all of it once `complete`. */
  rowCount: number;
  columnCount: number;
  complete: boolean;
  /** The sheet is larger than the load limits, so `rows` has only a part. */
  truncated: boolean;
  /** Column widths, hidden columns and frozen panes. It has no cells. */
  worksheet: Worksheet;
}

export interface XlsxStreamChunk {
  sheet: XlsxStreamSheet;
  /** The rows that are new in `sheet.rows`. */
  rows: SheetRow[];
}

export interface XlsxStreamOptions extends WorkbookLoadOptions {
  signal?: AbortSignal;
  /** Called as rows come in, and once more when a sheet is complete. Reading waits for it. */
  onChunk?: (chunk: XlsxStreamChunk) => void | Promise<void>;
  onProgress?: (percent: number) => void;
}

/** The values, plus the original file; the editable document is created only on demand. */
export interface StreamedXlsxWorkbook {
  readonly sheets: Map<string, XlsxStreamSheet>;
  loadDocument: (signal?: AbortSignal) => Promise<XlsxWorkbookDocument>;
  /** Until there is a document, this is the original file, byte for byte. */
  toBlob: () => Promise<Blob>;
  /** Save as a downloaded file (browser only). The extension is corrected when it doesn't fit a file with macros. */
  download: (filename?: string) => Promise<void>;
}

/** Read the values of an .xlsx file, handing over rows as they come in. */
export async function streamWorkbook(blob: Blob, { signal, onChunk, onProgress, ...options }: XlsxStreamOptions = {}): Promise<StreamedXlsxWorkbook> {
  signal?.throwIfAborted();
  checkFileSize(blob, options);
  const reader = await openXlsxStream(blob, { maxUncompressedBytes: unpackedLimit(options), signal });
  const { worksheets } = reader.workbook;
  const total = worksheets.reduce((sum, sheet) => sum + reader.size(sheet), 0);
  let percent = -1;
  const progress = (bytes: number) => {
    const next = Math.floor(100 * bytes / Math.max(1, total));
    if (next === percent) return;
    percent = next;
    onProgress?.(next);
  };
  const sheets = new Map<string, XlsxStreamSheet>();
  let done = 0;
  progress(0);
  for (const worksheet of worksheets) {
    const sheet: XlsxStreamSheet = { name: worksheet.name, rows: [], rowCount: 0, columnCount: 0, complete: false, truncated: false, worksheet };
    sheets.set(sheet.name, sheet);
    let rows: PreviewRows | undefined;
    const reading = reader.read(worksheet, { signal, onProgress: (bytes) => progress(Math.min(done + bytes, total - 1)) }, (context) => (rows = new PreviewRows(sheet, options, context)));
    let sent = 0;
    const send = async () => {
      const chunk = sheet.rows.slice(sent);
      sent = sheet.rows.length;
      if (chunk.length || sheet.complete) await onChunk?.({ sheet, rows: chunk });
    };
    for await (const _ of reading) await send();
    await rows?.finish(signal);
    await send();
    done += reader.size(worksheet);
  }
  progress(total || 1);

  let document: XlsxWorkbookDocument | undefined;
  return {
    sheets,
    loadDocument: async (stop) => {
      if (document) return document;
      const [{ XlsxWorkbookDocument: Document }, workbook] = await Promise.all([import('./xlsxDocument'), workbookFromBlob(blob, options, stop)]);
      document ??= new Document(workbook, options);
      return document;
    },
    toBlob: async () => document?.toBlob() ?? blob,
    download: async (filename = 'workbook.xlsx') => document ? document.download(filename) : triggerBlobDownload(blob, fittingName(filename, reader.type)),
  };
}

/** Puts cells into grid rows as they are parsed. Rows get their missing columns once the sheet's width is known. */
class PreviewRows implements RowHandler {
  private readonly letters: string[] = [];
  private newRow = rowFactory([]);
  /** Rows that fit the limits with the columns there are. */
  private maxRows: number;
  /** Rows made before the sheet got as wide as it is. */
  private narrow = 0;

  constructor(private readonly sheet: XlsxStreamSheet, private readonly limits: WorkbookLoadOptions, private readonly context: SheetContext) {
    this.maxRows = loadedExtent({ rowCount: MAX_ROW, columnCount: 1 }, limits).rowCount;
  }

  row(): undefined { return undefined; }

  cell(row: number, column: number, style: number, type: string, text: string | undefined, formula: FormulaSource | undefined, inline: XmlElement | undefined): void {
    if (text === undefined && !formula && !inline) return;
    const { sheet, context, letters } = this;
    if (row > sheet.rowCount) sheet.rowCount = row;
    if (column > sheet.columnCount) this.widen(column);
    const letter = letters[column - 1];
    if (row > this.maxRows || letter === undefined) return;
    const value = text === undefined && !inline ? undefined : gridValue(readValue(type, text, type === 'n' && context.styles.isDate(style), context, inline));
    (sheet.rows[row - 1] ?? this.fill(row))[letter] = value;
  }

  private widen(columnCount: number): void {
    const { sheet, letters, limits } = this;
    sheet.columnCount = columnCount;
    const loaded = loadedExtent({ rowCount: MAX_ROW, columnCount }, limits);
    this.maxRows = loaded.rowCount;
    if (sheet.rows.length > loaded.rowCount) sheet.rows.length = loaded.rowCount;
    if (letters.length < loaded.columnCount) this.narrow = sheet.rows.length;
    while (letters.length < loaded.columnCount) letters.push(indexToColumnLetter(letters.length));
    this.newRow = rowFactory(letters);
  }
  /** Add the rows up to and including one, and return that. */
  private fill(row: number): SheetRow {
    const { rows } = this.sheet;
    while (rows.length < row) rows.push(this.newRow(rows.length));
    return rows[row - 1] as SheetRow;
  }

  async finish(signal?: AbortSignal): Promise<void> {
    const { sheet, limits } = this;
    // A value in a merged block takes all of it.
    for (const { top, left, bottom, right } of sheet.worksheet.content.merges.list) {
      const value = sheet.rows[top - 1]?.[indexToColumnLetter(left - 1)];
      if (value === '' || value === undefined) continue;
      if (bottom > sheet.rowCount) sheet.rowCount = bottom;
      if (right > sheet.columnCount) this.widen(right);
    }
    const loaded = loadedExtent(sheet, limits);
    if (loaded.rowCount) this.fill(loaded.rowCount);
    const turns = new Turns(signal);
    for (let i = 0; i < Math.min(this.narrow, sheet.rows.length); i++) {
      sheet.rows[i] = Object.assign(this.newRow(i), sheet.rows[i]);
      if (i % 1000 === 0) await turns.next();
    }
    sheet.complete = true;
    sheet.truncated = loaded.rowCount < sheet.rowCount || loaded.columnCount < sheet.columnCount;
  }
}
