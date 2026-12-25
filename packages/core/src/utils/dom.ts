/**
 * DOM utility functions for OGrid components.
 * These utilities are framework-agnostic.
 */

import type { ISelectionRange } from '../types';

/**
 * Rectangle describing position and dimensions of a DOM element.
 */
export interface OverlayRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** Where a range is, and the cells of it that this goes around. */
export interface RangeRect extends OverlayRect {
  range: ISelectionRange;
}

/**
 * Measure a cell range relative to a container element, by the data-row-index
 * and data-col-index attributes of its cells. Virtual scrolling can leave cells
 * of a range out, corners too: the result is around those that are rendered.
 *
 * @param container - The grid container element with position: relative
 * @param range - The selection range to measure, its start before its end
 * @param colOffset - Column offset (1 when checkbox column is present, else 0)
 * @returns The position and size, or null if no cell of the range is rendered
 */
export function measureRange(
  container: HTMLElement,
  range: ISelectionRange,
  colOffset: number
): RangeRect | null {
  const startGlobalCol = range.startCol + colOffset;
  const endGlobalCol = range.endCol + colOffset;

  const topLeft = container.querySelector<HTMLElement>(
    `[data-row-index="${range.startRow}"][data-col-index="${startGlobalCol}"]`
  );
  // A merged cell's covered corner isn't rendered: its anchor carries the end coordinates.
  const bottomRight = container.querySelector<HTMLElement>(
    `[data-row-index="${range.endRow}"][data-col-index="${endGlobalCol}"]`
  ) ?? container.querySelector<HTMLElement>(
    `[data-merge-end-row="${range.endRow}"][data-merge-end-col="${endGlobalCol}"]`
  );

  let cells = topLeft && bottomRight ? [topLeft, bottomRight] : [];
  let measured = range;
  if (cells.length === 0) {
    measured = { startRow: Infinity, startCol: Infinity, endRow: -1, endCol: -1 };
    cells = Array.from(container.querySelectorAll<HTMLElement>('[data-row-index][data-col-index]')).filter(({ dataset }) => {
      const row = Number(dataset.rowIndex);
      const col = Number(dataset.colIndex) - colOffset;
      const endRow = Number(dataset.mergeEndRow ?? row);
      const endCol = Number(dataset.mergeEndCol ?? col + colOffset) - colOffset;
      if (row > range.endRow || endRow < range.startRow || col > range.endCol || endCol < range.startCol) return false;
      measured = {
        startRow: Math.min(measured.startRow, row), startCol: Math.min(measured.startCol, col),
        endRow: Math.max(measured.endRow, endRow), endCol: Math.max(measured.endCol, endCol),
      };
      return true;
    });
    if (cells.length === 0) return null;
  }

  // The first column is the one on the right where the page reads right to left.
  const cRect = container.getBoundingClientRect();
  let [top, left, bottom, right] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const cell of cells) {
    const rect = cell.getBoundingClientRect();
    top = Math.min(top, rect.top);
    left = Math.min(left, rect.left);
    bottom = Math.max(bottom, rect.bottom);
    right = Math.max(right, rect.right);
  }
  return { top: top - cRect.top, left: left - cRect.left, width: right - left, height: bottom - top, range: measured };
}

/**
 * Stride for numeric cell index keys. Must exceed the maximum column count.
 * Power-of-2 enables fast JS engine optimisation of the multiplication.
 */
export const CELL_INDEX_STRIDE = 2048;

/** Compute a numeric key for cell index lookups: `row * CELL_INDEX_STRIDE + col`. */
export function cellIndexKey(row: number, col: number): number {
  return row * CELL_INDEX_STRIDE + col;
}

/**
 * Build a Map of numeric key → HTMLElement for O(1) cell lookups during drag operations.
 * Numeric keys avoid per-lookup string allocation that template-literal keys incur.
 * Scans the container once via querySelectorAll instead of per-frame DOM queries.
 */
export function buildCellIndex(container: HTMLElement | null): Map<number, HTMLElement> {
  const index = new Map<number, HTMLElement>();
  if (!container) return index;
  const cells = container.querySelectorAll('[data-row-index][data-col-index]');
  for (let i = 0; i < cells.length; i++) {
    const el = cells[i] as HTMLElement;
    const r = parseInt(el.getAttribute('data-row-index') ?? '', 10);
    const c = parseInt(el.getAttribute('data-col-index') ?? '', 10);
    if (Number.isNaN(r) || Number.isNaN(c)) continue;
    // A merged cell's anchor also stands in for the cells it covers.
    const endR = parseInt(el.getAttribute('data-merge-end-row') ?? '', 10);
    const endC = parseInt(el.getAttribute('data-merge-end-col') ?? '', 10);
    if (!Number.isNaN(endR) && !Number.isNaN(endC)) {
      for (let rr = r; rr <= endR; rr++) {
        for (let cc = c; cc <= endC; cc++) index.set(rr * CELL_INDEX_STRIDE + cc, el);
      }
    } else {
      index.set(r * CELL_INDEX_STRIDE + c, el);
    }
  }
  return index;
}
