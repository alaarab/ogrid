// Opens a file for the grid: .xlsx or .xlsm, or anything that reads as CSV.

import { DEFAULT_MAX_CELLS, DEFAULT_MAX_COLS, DEFAULT_MAX_ROWS, limitOf, type SheetToGridDataOptions } from './sheetMapper';
import { readXlsx, type Workbook } from './workbook';
import { readingCsv } from './workbook/csv';
import { isCompoundFile, isZip } from './workbook/package';
import { runInTurns } from './workbook/steps';

export const DEFAULT_MAX_FILE_BYTES = 50 * 1024 * 1024;
export const DEFAULT_MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;

export interface WorkbookLoadOptions extends SheetToGridDataOptions {
  /** Maximum input bytes before reading the blob (default 50 MiB). */
  maxFileBytes?: number;
  /** Maximum total size of an .xlsx file once unpacked (default 200 MiB). */
  maxUncompressedBytes?: number;
  /** How to read dates such as 3/4/2024 in a CSV file. They stay text without it. */
  dateOrder?: 'mdy' | 'dmy';
}

export function checkFileSize(blob: Blob, options: WorkbookLoadOptions): void {
  const max = limitOf(options.maxFileBytes, DEFAULT_MAX_FILE_BYTES);
  if (blob.size > max) throw new Error(`File exceeds maxFileBytes (${max})`);
}
export const unpackedLimit = (options: WorkbookLoadOptions): number => limitOf(options.maxUncompressedBytes, DEFAULT_MAX_UNCOMPRESSED_BYTES);

/**
 * Read a file into a workbook. Files that aren't Excel's are read as CSV, with
 * whatever separator they use, into a workbook with a single sheet.
 */
export async function workbookFromBlob(blob: Blob, options: WorkbookLoadOptions = {}, signal?: AbortSignal): Promise<Workbook> {
  signal?.throwIfAborted();
  checkFileSize(blob, options);
  const data = await blob.arrayBuffer();
  signal?.throwIfAborted();
  if (isZip(data) || isCompoundFile(data)) return readXlsx(data, { maxUncompressedBytes: unpackedLimit(options) });
  return runInTurns(readingCsv(data, {
    maxRows: limitOf(options.maxRows, DEFAULT_MAX_ROWS),
    maxColumns: limitOf(options.maxCols, DEFAULT_MAX_COLS),
    maxCells: limitOf(options.maxCells, DEFAULT_MAX_CELLS),
    dateOrder: options.dateOrder,
  }), signal);
}
