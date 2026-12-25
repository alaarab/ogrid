import { afterEach, describe, expect, it } from 'bun:test';
import { measureRange } from '../dom';

/** A grid of 10px cells, of which only those from `from` to `to` are rendered. */
function gridOf({ from = [0, 0], to = [9, 9], rtl = false, merged = {} }: { from?: [number, number]; to?: [number, number]; rtl?: boolean; merged?: Record<string, [number, number]> } = {}): HTMLElement {
  const grid = document.createElement('div');
  grid.getBoundingClientRect = () => new DOMRect(5, 5, 100, 100);
  for (let row = from[0]; row <= to[0]; row++) {
    for (let col = from[1]; col <= to[1]; col++) {
      const cell = document.createElement('div');
      cell.dataset.rowIndex = String(row);
      cell.dataset.colIndex = String(col);
      const [endRow, endCol] = merged[`${row},${col}`] ?? [row, col];
      if (endRow > row || endCol > col) Object.assign(cell.dataset, { mergeEndRow: String(endRow), mergeEndCol: String(endCol) });
      const width = (endCol - col + 1) * 10;
      cell.getBoundingClientRect = () => new DOMRect(5 + (rtl ? 100 - col * 10 - width : col * 10), 5 + row * 10, width, (endRow - row + 1) * 10);
      grid.append(cell);
    }
  }
  document.body.append(grid);
  return grid;
}
afterEach(() => document.body.replaceChildren());
const range = (startRow: number, startCol: number, endRow: number, endCol: number) => ({ startRow, startCol, endRow, endCol });

describe('measureRange', () => {
  it('goes around the cells from the first to the last corner', () => {
    expect(measureRange(gridOf(), range(1, 2, 3, 5), 0)).toEqual({ top: 10, left: 20, width: 40, height: 30, range: range(1, 2, 3, 5) });
    expect(measureRange(gridOf(), range(1, 1, 3, 4), 1)).toMatchObject({ left: 20, width: 40 });
  });

  it('starts at the right on a right-to-left page', () => {
    expect(measureRange(gridOf({ rtl: true }), range(1, 2, 1, 5), 0)).toMatchObject({ left: 40, width: 40 });
  });

  it('goes around the rendered cells when the corners are not there, and tells which those are', () => {
    const grid = gridOf({ from: [4, 3], to: [7, 6] });
    expect(measureRange(grid, range(0, 0, 99, 4), 0)).toEqual({ top: 40, left: 30, width: 20, height: 40, range: range(4, 3, 7, 4) });
    expect(measureRange(grid, range(5, 1, 5, 99), 1)).toEqual({ top: 50, left: 30, width: 40, height: 10, range: range(5, 2, 5, 5) });
    expect(measureRange(grid, range(0, 0, 3, 99), 0)).toBeNull();
  });

  it('counts a merged cell that reaches into the range', () => {
    const grid = gridOf({ from: [4, 3], to: [4, 3], merged: { '4,3': [6, 5] } });
    expect(measureRange(grid, range(5, 4, 99, 99), 0)).toEqual({ top: 40, left: 30, width: 30, height: 30, range: range(4, 3, 6, 5) });
  });
});
