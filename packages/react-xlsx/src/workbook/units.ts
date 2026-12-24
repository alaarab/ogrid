// Widths and heights as Excel stores them, and what they are on screen.

import type { SheetContent } from './sheetContent';

/** Excel stores widths in character units of the default font's max digit width (7px for Calibri 11). */
const MAX_DIGIT_WIDTH_PX = 7;
/** Excel's default column width as stored in files (8.43 characters + padding = 64px). */
export const DEFAULT_COLUMN_WIDTH_CHARS = 9.140625;
/** Excel's default row height in points (Calibri 11). */
export const DEFAULT_ROW_HEIGHT_PT = 15;
/** Drawings are measured in English Metric Units. */
export const EMUS_PER_PIXEL = 9525;

/** Excel column width (characters, as stored in the file) → screen pixels. */
export function columnWidthToPx(chars: number): number {
  return Math.trunc(((256 * chars + Math.trunc(128 / MAX_DIGIT_WIDTH_PX)) / 256) * MAX_DIGIT_WIDTH_PX);
}
/** Screen pixels → Excel column width (characters, as stored in the file). */
export function pxToColumnWidth(px: number): number {
  return Math.trunc((Math.max(0, px) / MAX_DIGIT_WIDTH_PX) * 256) / 256;
}

/** Column and row sizes in pixels, by zero-based index. */
export const columnPixels = ({ columns, properties }: SheetContent, index: number): number =>
  Math.max(1, columnWidthToPx(columns.at(index + 1)?.width ?? properties.defaultColWidth ?? DEFAULT_COLUMN_WIDTH_CHARS));
export const rowPixels = ({ rows, properties }: SheetContent, index: number): number =>
  Math.max(1, (rows.get(index + 1)?.height ?? properties.defaultRowHeight ?? DEFAULT_ROW_HEIGHT_PT) * 4 / 3);
