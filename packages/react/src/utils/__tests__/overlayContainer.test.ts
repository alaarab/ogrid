import { getFixedBox, getOverlayContainer, getPopoverContainer } from '../overlayContainer';

function gridIn(html: string): Element {
  document.body.innerHTML = html;
  const grid = document.querySelector('#grid');
  if (!grid) throw new Error('no grid');
  return grid;
}

describe('overlay containers', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('are the closest open dialog or FluentProvider, else the body', () => {
    for (const box of ['<dialog open id="box">', '<div role="dialog" id="box">', '<div role="alertdialog" id="box">', '<div class="fui-FluentProvider" id="box">']) {
      expect(getOverlayContainer(gridIn(`<div role="dialog">${box}<div id="grid"></div>`)).id).toBe('box');
    }
    expect(getOverlayContainer(gridIn('<dialog><div id="grid"></div></dialog>'))).toBe(document.body);
    expect(getOverlayContainer(null)).toBe(document.body);
  });

  it('popovers of the kits stay in the body unless the grid is in a native dialog', () => {
    expect(getPopoverContainer(gridIn('<div role="dialog"><div id="grid"></div></div>'))).toBeUndefined();
    expect(getPopoverContainer(gridIn('<dialog open id="box"><div id="grid"></div></dialog>'))?.id).toBe('box');
  });

  it('measures the box fixed offsets count from and leaves nothing behind', () => {
    const container = gridIn('<div id="grid"></div>');
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = () => new DOMRect(40, 60, 500, 300);
    try {
      const box = getFixedBox(container);
      expect([box.left, box.top, box.bottom]).toEqual([40, 60, 360]);
    } finally {
      Element.prototype.getBoundingClientRect = original;
    }
    expect(container.childElementCount).toBe(0);
  });
});
