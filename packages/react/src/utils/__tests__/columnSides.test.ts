import { isPinnedCell, pinnedToEnd, pinnedToStart, toColumnOrderKey } from '../columnSides';

describe('column sides', () => {
  it('pinned cells hold the start or the end of the row in both directions', () => {
    expect(pinnedToStart(48)).toEqual({ left: 48, insetInlineStart: 48 });
    expect(pinnedToEnd(0)).toEqual({ right: 0, insetInlineEnd: 0 });
  });

  it('an inline offset marks a pinned cell', () => {
    const cell = document.createElement('td');
    expect(isPinnedCell(cell)).toBe(false);
    cell.style.left = '0px';
    expect(isPinnedCell(cell)).toBe(true);
  });

  it('left and right swap only where the grid reads right to left', () => {
    const grid = document.createElement('div');
    document.body.appendChild(grid);
    expect(toColumnOrderKey('ArrowLeft', grid)).toBe('ArrowLeft');
    grid.style.direction = 'rtl';
    expect(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'Tab'].map((key) => toColumnOrderKey(key, grid))).toEqual(['ArrowRight', 'ArrowLeft', 'ArrowUp', 'Tab']);
    expect(toColumnOrderKey('ArrowLeft', null)).toBe('ArrowLeft');
    grid.remove();
  });
});
