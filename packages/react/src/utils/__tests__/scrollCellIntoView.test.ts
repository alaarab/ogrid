import { scrollCellIntoView } from '../scrollCellIntoView';

function rect(top: number, bottom: number, left = 0, right = 100): DOMRect {
  return { top, bottom, left, right, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

function setup(cellTop: number) {
  const wrapper = document.createElement('div');
  wrapper.innerHTML = '<table><thead><tr><th></th></tr></thead><tbody><tr><td><div data-row-index="40" data-col-index="1"></div></td></tr></tbody></table>';
  document.body.appendChild(wrapper);
  wrapper.getBoundingClientRect = () => rect(0, 300);
  (wrapper.querySelector('thead') as HTMLElement).getBoundingClientRect = () => rect(0, 40);
  (wrapper.querySelector('[data-row-index]') as HTMLElement).getBoundingClientRect = () => rect(cellTop, cellTop + 36);
  wrapper.scrollTop = 1000;
  return wrapper;
}

describe('scrollCellIntoView', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('scrolls a rendered cell below the bottom edge into view through the DOM', () => {
    const wrapper = setup(400);
    scrollCellIntoView(wrapper, 40, 1);
    expect(wrapper.scrollTop).toBe(1000 + (436 - 300));
  });

  it('keeps a cell clear of the sticky header', () => {
    const wrapper = setup(20);
    scrollCellIntoView(wrapper, 40, 1);
    expect(wrapper.scrollTop).toBe(1000 - (40 - 20));
  });

  it('scrolls a virtual grid by row index and leaves its (possibly scaled) scrollTop to the scroller', () => {
    const wrapper = setup(400);
    const scrollToIndex = jest.fn();
    scrollCellIntoView(wrapper, 40, 1, scrollToIndex);
    expect(scrollToIndex).toHaveBeenCalledWith(40, 'auto');
    expect(wrapper.scrollTop).toBe(1000);
  });

  it('scrolls an unrendered row of a virtual grid by index', () => {
    const wrapper = setup(400);
    const scrollToIndex = jest.fn();
    scrollCellIntoView(wrapper, 900_000, 1, scrollToIndex);
    expect(scrollToIndex).toHaveBeenCalledWith(900_000, 'auto');
  });

  describe('columns next to pinned ones', () => {
    /** A 600px wide grid; each cell is [left, right, pinned side]. The last column under test is index 1. */
    function row(cells: [number, number, ('left' | 'right')?][]) {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = `<table><tbody><tr>${cells.map((_, i) => `<td><div data-row-index="0" data-col-index="${i}"></div></td>`).join('')}</tr></tbody></table>`;
      document.body.appendChild(wrapper);
      Object.defineProperties(wrapper, { scrollWidth: { value: 2000 }, clientWidth: { value: 600 }, clientLeft: { value: 0 } });
      wrapper.getBoundingClientRect = () => rect(0, 300, 0, 600);
      wrapper.querySelectorAll('td').forEach((td, i) => {
        const [left, right, side] = cells[i] ?? [0, 0];
        if (side) td.style[side] = '0px';
        td.getBoundingClientRect = () => rect(40, 76, left, right);
        (td.firstElementChild as HTMLElement).getBoundingClientRect = td.getBoundingClientRect;
      });
      wrapper.scrollLeft = 500;
      return wrapper;
    }

    it('scrolls a cell out from under the columns pinned left', () => {
      // Listed out of order: a checkbox column and a pinned column cover 0 to 160.
      const wrapper = row([[40, 160, 'left'], [100, 220], [0, 40, 'left']]);
      scrollCellIntoView(wrapper, 0, 1);
      expect(wrapper.scrollLeft).toBe(500 - 60);
    });

    it('scrolls a cell out from under the columns pinned right', () => {
      const wrapper = row([[0, 120, 'left'], [420, 540], [480, 600, 'right']]);
      scrollCellIntoView(wrapper, 0, 1);
      expect(wrapper.scrollLeft).toBe(500 + 60);
    });

    it('does not scroll for a pinned cell, or for one that is already clear of them', () => {
      const wrapper = row([[0, 120, 'left'], [120, 240], [480, 600, 'right']]);
      for (const column of [0, 1, 2]) scrollCellIntoView(wrapper, 0, column);
      expect(wrapper.scrollLeft).toBe(500);
    });
  });
});
