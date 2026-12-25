/**
 * Layout, layering and touch behaviour of both kits that happy-dom can't show,
 * on the example page of packages/examples/src/shared/LayoutExample.tsx.
 */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { getCellContentByColumnId, getContextMenu, openColumnChooser, waitForGrid } from './helpers';

async function open(page: Page, query = ''): Promise<void> {
  await page.goto(`/?layout${query}`);
  await waitForGrid(page);
}

const cell = (page: Page, row: number, columnId: string): Locator => getCellContentByColumnId(page, row, columnId);
const activeCell = (page: Page): Locator => page.locator('td:focus, td[tabindex="0"]').first();

/** True when the point `x`, `y` (0 to 1) of an element belongs to it, so nothing covers or clips it there. */
function shows(locator: Locator, x = 0.5, y = 0.5): Promise<boolean> {
  return locator.evaluate((el, [fx, fy]) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
    return !!hit && el.contains(hit);
  }, [x, y] as const);
}
const showsEdges = async (locator: Locator) => (await shows(locator, 0.08)) && (await shows(locator, 0.92));

/** A finger that moves from the middle of an element. Chromium only. */
async function touchDrag(page: Page, from: Locator, dx: number, dy = 0): Promise<void> {
  const box = await from.boundingBox();
  if (!box) throw new Error('nothing to drag');
  const session = await page.context().newCDPSession(page);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 6; i++) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (i * dx) / 6, y: y + (i * dy) / 6 }] });
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test.describe('Grid in a modal <dialog>', () => {
  test.beforeEach(async ({ page }) => open(page, '&dialog'));

  test('menus, filters and editors can be seen and clicked', async ({ page }) => {
    await cell(page, 1, 'choice').click({ button: 'right' });
    expect(await shows(getContextMenu(page))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(getContextMenu(page)).toHaveCount(0);
    expect(await page.locator('dialog').evaluate((el: HTMLDialogElement) => el.open)).toBe(true);

    await cell(page, 1, 'choice').dblclick();
    await page.getByRole('option', { name: 'Choice 3', exact: true }).click();
    await expect(cell(page, 1, 'choice')).toHaveText('Choice 3');

    await cell(page, 1, 'due').dblclick();
    await page.getByRole('button', { name: 'March 20, 2026' }).click();
    await expect(cell(page, 1, 'due')).toHaveText('2026-03-20');

    await page.getByRole('button', { name: 'Filter Name' }).click();
    const filter = page.getByRole('textbox', { name: 'Filter Name' });
    await filter.fill('Row 12');
    await page.waitForTimeout(400); // It is still there after a moment.
    expect(await shows(filter)).toBe(true);
    await expect(filter).toBeFocused();
    await filter.fill('Row 30');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(cell(page, 0, 'name')).toHaveText('Row 30');
  });
});

test('Escape in a menu, an editor or a text box is not for a dialog around the grid', async ({ page }) => {
  // Dialogs of UI libraries listen here, and close unless the default is prevented.
  await page.addInitScript(() => document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') document.documentElement.dataset.escape = String(e.defaultPrevented);
  }, true));
  await open(page, '&groups');
  const expectEscape = async (kept: boolean) => {
    await page.evaluate(() => { delete document.documentElement.dataset.escape; });
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => document.documentElement.dataset.escape)).toBe(String(kept));
  };
  await cell(page, 1, 'c0').click({ button: 'right' });
  await expect(getContextMenu(page)).toBeVisible();
  await expectEscape(true);
  await expect(getContextMenu(page)).toHaveCount(0);

  await page.getByRole('button', { name: 'Choice column options' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await expectEscape(true);
  await expect(page.getByRole('menu')).toHaveCount(0);

  for (const columnId of ['c0', 'choice', 'search']) {
    await cell(page, 1, columnId).dblclick();
    await expect(columnId === 'c0' ? page.locator('td input[type="text"], td textarea') : page.getByRole('listbox')).toBeVisible();
    await expectEscape(true);
    await expect(columnId === 'c0' ? page.locator('td input[type="text"], td textarea') : page.getByRole('listbox')).toHaveCount(0);
  }
  await page.getByRole('textbox', { name: 'Active cell reference' }).fill('Z9');
  await expectEscape(true);

  // Nothing is left to close.
  await cell(page, 1, 'c0').click();
  await expectEscape(false);
});

test.describe('Cells next to pinned columns', () => {
  test('the active cell is never under a pinned column', async ({ page }) => {
    await open(page);
    await cell(page, 1, 'choice').click();
    for (const key of ['ArrowRight', 'ArrowLeft']) {
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press(key);
        await expect.poll(() => showsEdges(activeCell(page)), { message: `${key} ${i + 1}` }).toBe(true);
      }
    }
  });

  test('group names stay over their pinned columns', async ({ page }) => {
    await open(page, '&groups');
    const group = (name: string) => page.getByRole('columnheader', { name, exact: true });
    const header = (columnId: string) => page.locator(`th[data-column-id="${columnId}"]`);
    await page.locator('[data-ogrid-scroll-container]').evaluate((el) => { el.scrollLeft = 500; });
    for (const [name, columnId] of [['Item', 'name'], ['Values', 'total']] as const) {
      const cells = await group(name).evaluateAll((els) => els.map((el) => {
        const { x, width } = el.getBoundingClientRect();
        const hit = document.elementFromPoint(x + width / 2, el.getBoundingClientRect().y + 5);
        return { x, width, shown: el === hit };
      }));
      const box = await header(columnId).boundingBox();
      expect(cells).toContainEqual({ x: box?.x, width: box?.width, shown: true });
    }
  });

  test('right to left: columns are resized and moved the way the pointer goes', async ({ page }) => {
    await open(page, '&rtl&reorder');
    const header = (columnId: string) => page.locator(`th[data-column-id="${columnId}"]`);
    const box = async (target: Locator) => {
      const found = await target.boundingBox();
      if (!found) throw new Error('not on screen');
      return found;
    };
    const drag = async (from: { x: number; y: number }, x: number) => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(x, from.y, { steps: 8 });
      await page.mouse.up();
    };
    const separator = header('choice').getByRole('separator');
    const before = await box(header('choice'));
    const handle = await box(separator);
    // At the end of the header, which is its left edge here.
    expect(Math.abs(handle.x + handle.width / 2 - before.x)).toBeLessThan(6);
    await drag({ x: handle.x + handle.width / 2, y: handle.y + 10 }, handle.x + handle.width / 2 - 40);
    await expect.poll(async () => Math.round((await box(header('choice'))).width)).toBe(Math.round(before.width + 40));
    await separator.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => Math.round((await box(header('choice'))).width)).toBeLessThan(Math.round(before.width + 40));

    const search = await box(header('search'));
    const at = await box(header('at'));
    await drag({ x: search.x + search.width / 2, y: search.y + search.height - 6 }, at.x + at.width * 0.25);
    await expect.poll(() => page.locator('th[data-column-id]').evaluateAll((els) => els.slice(0, 5).map((el) => el.getAttribute('data-column-id')))).toEqual(['name', 'choice', 'due', 'at', 'search']);
  });

  test('right to left: pinned columns stay in place and the arrows follow the screen', async ({ page }) => {
    await open(page, '&rtl');
    const name = page.locator('tbody tr').nth(1).locator('td[data-column-id="name"]');
    const before = await name.boundingBox();
    expect(await page.locator('[data-ogrid-scroll-container]').evaluate((el) => { el.scrollLeft = -400; return el.scrollLeft; })).toBe(-400);
    expect(Math.abs(((await name.boundingBox())?.x ?? 0) - (before?.x ?? 0))).toBeLessThanOrEqual(1);
    expect(await showsEdges(name)).toBe(true);
    await cell(page, 1, 'c1').click();
    await page.keyboard.press('ArrowLeft');
    await expect(activeCell(page)).toHaveAttribute('data-column-id', 'c2');
  });
});

test.describe('Frozen rows and the border of a range', () => {
  /** The box around the parts of the range border, and the boxes of its first and last cell. */
  const measure = (page: Page, first: [number, string], last: [number, string]) => page.evaluate(([from, to]) => {
    const around = (els: Element[]) => {
      const boxes = els.map((el) => el.getBoundingClientRect());
      return [Math.min(...boxes.map((b) => b.left)), Math.min(...boxes.map((b) => b.top)), Math.max(...boxes.map((b) => b.right)), Math.max(...boxes.map((b) => b.bottom))].map(Math.round);
    };
    const cells = [from, to].map(([row, columnId]) => document.querySelector(`tr[data-row-id="${row}"] td[data-column-id="${columnId}"]`) as Element);
    return { border: around(Array.from(document.querySelectorAll('[data-ogrid-range-side]'))), cells: around(cells) };
  }, [first, last] as const);

  for (const query of ['', '&rtl']) {
    test(`the border is around frozen, pinned and other cells, also after scrolling${query && ' right to left'}`, async ({ page }) => {
      await open(page, `&frozen&virtual=30${query}`);
      await cell(page, 1, 'name').click();
      await cell(page, 5, 'choice').click({ modifiers: ['Shift'] });
      const scroller = page.locator('[data-ogrid-scroll-container]');
      const expectBorder = async () => {
        await expect.poll(async () => {
          const { border, cells } = await measure(page, [1, 'name'], [5, 'choice']);
          return Math.max(...border.map((edge, i) => Math.abs(edge - (cells[i] ?? 0))));
        }).toBeLessThanOrEqual(2);
      };
      await expectBorder();
      await scroller.evaluate((el, x) => { el.scrollLeft = x; el.scrollTop = 25; }, query ? -40 : 40);
      await expectBorder();
      // The pinned and frozen cells are over the cells that scroll, and their border is on them.
      for (const [row, columnId] of [[1, 'name'], [4, 'name'], [1, 'search']] as const) {
        const content = page.locator(`tr[data-row-id="${row}"] td[data-column-id="${columnId}"]`);
        expect(await content.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        }), `${row}/${columnId}`).toBe(true);
      }
    });
  }

  test('nothing shows through a frozen row, also when it is hovered or selected', async ({ page }) => {
    await open(page, '&frozen&virtual=30');
    const alpha = (columnId: string) => page.locator(`tr[data-row-id="1"] td[data-column-id="${columnId}"]`).evaluate((el) => {
      const canvas = document.createElement('canvas').getContext('2d');
      if (!canvas) throw new Error('no canvas');
      canvas.fillStyle = getComputedStyle(el).backgroundColor;
      canvas.fillRect(0, 0, 1, 1);
      return canvas.getImageData(0, 0, 1, 1).data[3];
    });
    const expectOpaque = async () => { for (const columnId of ['name', 'choice', 'c1']) await expect.poll(() => alpha(columnId), columnId).toBe(255); };
    await page.locator('[data-ogrid-scroll-container]').evaluate((el) => { el.scrollTop = 100; });
    await expectOpaque();
    await cell(page, 1, 'search').hover();
    await expectOpaque();
    await page.locator('tr[data-row-id="1"]').getByRole('checkbox').check();
    await expectOpaque();
  });
});

test('a wide grid scrolls inside a flex row', async ({ page }) => {
  await open(page, '&flex');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(await page.locator('[data-ogrid-scroll-container]').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
});

test('a slider editor takes numbers from the keyboard', async ({ page }) => {
  await open(page);
  await cell(page, 1, 'progress').dblclick();
  await expect(page.getByRole('slider', { name: 'Slider' })).toBeVisible();
  await page.keyboard.type('55');
  await page.keyboard.press('Enter');
  await expect(cell(page, 1, 'progress')).toHaveText('55');
});

test('virtual rows lower than their content keep the active cell in view', async ({ page }) => {
  await open(page, '&virtual=24');
  await cell(page, 0, 'choice').click();
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown');
  await expect(activeCell(page)).toHaveText('Choice 1');
  await expect.poll(async () => (await shows(activeCell(page), 0.5, 0.1)) && (await shows(activeCell(page), 0.5, 0.8))).toBe(true);
  expect((await activeCell(page).boundingBox())?.height).toBe(24);
  await expect(activeCell(page).locator('xpath=..').locator('td[data-column-id="name"]')).toHaveText('Row 41');
});

test('virtual rows in a page without heights: only those in view are drawn', async ({ page }) => {
  await open(page, '&virtual=30&plain');
  const box = page.locator('[data-ogrid-scroll-container]').first();
  await expect.poll(() => box.evaluate((el) => el.clientHeight > 300 && el.clientHeight <= window.innerHeight && el.scrollHeight > 3 * el.clientHeight)).toBe(true);
  expect(await box.locator('tbody tr[data-row-id]').count()).toBeLessThan(100);
  await box.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator('tr[data-row-id="299"]')).toBeVisible();
});

for (const query of ['&nofilter', '&nofilter&dialog']) {
  test(`a screen reader finds the grid again after a popover closed (${query})`, async ({ page }) => {
    const buttons = () => page.getByRole('button').count();
    const chooser = page.getByRole('button', { name: /Column Visibility/ });
    const open: Record<string, () => Promise<void>> = {
      chooser: () => chooser.click(),
      editor: () => cell(page, 1, 'due').dblclick(),
      note: async () => { await cell(page, 1, 'c0').click(); await page.keyboard.press('Shift+F2'); },
    };
    for (const show of Object.values(open)) {
      await page.goto(`/?layout${query}`); // Each as the first of its page.
      await waitForGrid(page);
      const before = await buttons();
      await show();
      const popover = page.getByRole('dialog').last();
      await expect(popover).toBeVisible();
      await expect.poll(() => popover.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      await page.waitForTimeout(350); // What is behind it is hidden after a moment.
      await page.keyboard.press('Escape');
      await expect(chooser).toHaveCount(1);
      await expect.poll(buttons).toBe(before);
    }
  });
}

test.describe('Keyboard inside overlays', () => {
  test('the highlighted choice scrolls into view', async ({ page }) => {
    await open(page);
    for (const columnId of ['choice', 'search']) {
      await cell(page, 1, columnId).dblclick();
      await expect(page.getByRole('option', { name: 'Choice 2', exact: true })).toBeVisible();
      for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowDown');
      await expect.poll(() => shows(page.getByRole('option', { name: 'Choice 21', exact: true }), 0.5, 0.2)).toBe(true);
      await page.keyboard.press('Escape');
    }
  });

  test('Tab stays in an open note and in a popover editor', async ({ page }) => {
    await open(page);
    await cell(page, 1, 'c1').click();
    await page.keyboard.press('Shift+F2');
    const note = page.getByRole('textbox', { name: 'Note text' });
    await expect(note).toBeFocused();
    for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
    await expect(note).toBeFocused();
    await page.keyboard.press('Escape');

    await cell(page, 1, 'due').dblclick();
    const editor = page.getByRole('dialog', { name: 'Due' });
    await expect(editor.getByRole('textbox')).toBeFocused();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      expect(await editor.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
  });
});

test.describe('Short and narrow screens', () => {
  test('a menu taller than the screen stays inside it and scrolls to the focused item', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 300 });
    await open(page);
    await cell(page, 1, 'choice').click({ button: 'right' });
    const box = await getContextMenu(page).boundingBox();
    expect(box?.y ?? -1).toBeGreaterThanOrEqual(0);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(300);
    await page.keyboard.press('End');
    expect(await shows(page.locator('[role="menuitem"]:focus'))).toBe(true);
  });

  test('the last buttons of a tall editor can be reached', async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 360 });
    await open(page);
    await cell(page, 0, 'at').dblclick();
    const apply = page.getByRole('dialog', { name: 'At' }).getByRole('button', { name: 'Apply' });
    await apply.scrollIntoViewIfNeeded();
    expect(await shows(apply)).toBe(true);
  });

  test('the column chooser fits on the screen', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 320 });
    await open(page);
    await openColumnChooser(page);
    const chooser = page.getByRole('dialog', { name: 'Column visibility' });
    await expect.poll(async () => { const box = await chooser.boundingBox(); return (box?.y ?? 0) + (box?.height ?? 320); }).toBeLessThanOrEqual(320);
    const total = chooser.getByText('Total', { exact: true });
    await total.scrollIntoViewIfNeeded();
    expect(await shows(total)).toBe(true);
  });

  test('every page button can be clicked at 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await open(page);
    const buttons = await page.getByRole('button', { name: /^(Page \d+|(First|Previous|Next|Last) page)$/ }).all();
    expect(buttons.length).toBeGreaterThan(6);
    for (const button of buttons) {
      await button.scrollIntoViewIfNeeded();
      expect(await showsEdges(button), (await button.getAttribute('aria-label')) ?? '').toBe(true);
    }
  });
});

test('page rules for buttons and inputs leave the row checkbox alone', async ({ page }) => {
  await open(page);
  const checkbox = page.locator('tbody tr').first().getByRole('checkbox');
  const size = async () => { const box = await checkbox.boundingBox(); return [box?.width, box?.height]; };
  const before = await size();
  await page.addStyleTag({ content: 'button { min-width: 80px; min-height: 60px } input { width: 100% }' });
  expect(await size()).toEqual(before);
});

test.describe('Touch', () => {
  test.use({ hasTouch: true });
  test.skip(({ browserName }) => browserName !== 'chromium', 'touch moves need the DevTools protocol');

  test('a finger resizes a column and drags the slider', async ({ page }) => {
    await open(page);
    const header = page.locator('th[data-column-id="choice"]');
    const width = async () => Math.round((await header.boundingBox())?.width ?? 0);
    const before = await width();
    await touchDrag(page, page.getByRole('separator', { name: 'Resize column Choice' }), 60);
    await expect.poll(width).toBe(before + 60);

    await cell(page, 1, 'progress').dblclick();
    const thumb = page.getByRole('slider', { name: 'Slider' });
    await touchDrag(page, thumb, 60);
    await expect(cell(page, 1, 'progress')).not.toHaveText('40');
    await expect(thumb).toHaveCount(0);
  });

  test('a drag from the tapped cell selects, and one from another cell does not', async ({ page }) => {
    await open(page, '&virtual=30');
    const selected = page.locator('tbody td[aria-selected="true"]');
    await cell(page, 1, 'choice').tap();
    await touchDrag(page, cell(page, 1, 'choice'), 120, 80);
    await expect.poll(() => selected.count()).toBeGreaterThanOrEqual(4);
    const count = await selected.count();
    const scrolled = () => page.locator('[data-ogrid-scroll-container]').evaluate((el) => el.scrollTop);
    const before = await scrolled();
    await touchDrag(page, cell(page, 6, 'search'), 0, -60);
    await expect.poll(scrolled).toBeGreaterThan(before);
    expect(await selected.count()).toBe(count);
  });

  test('a finger moves a column sideways', async ({ page }) => {
    await open(page, '&reorder');
    const order = () => page.locator('th[data-column-id]').evaluateAll((els) => els.slice(1, 4).map((el) => el.getAttribute('data-column-id')));
    expect(await order()).toEqual(['choice', 'search', 'due']);
    await touchDrag(page, page.locator('th[data-column-id="choice"] [data-header-label]'), 170);
    await expect.poll(order).toEqual(['search', 'choice', 'due']);
  });

  test('the name of a narrow column can be read next to its buttons', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await open(page);
    const header = page.locator('th[data-column-id="name"]');
    const label = await header.locator('[data-header-label]').boundingBox();
    expect(label?.width ?? 0).toBeGreaterThanOrEqual(28);
    const inside = await header.boundingBox();
    for (const button of await header.getByRole('button').all()) {
      const box = await button.boundingBox();
      if (!box?.width) continue;
      expect(box.width).toBeGreaterThanOrEqual(24);
      expect(box.x + box.width).toBeLessThanOrEqual((inside?.x ?? 0) + (inside?.width ?? 0) + 1);
    }
  });
});

test('all rows of the header stay in view, below each other', async ({ page }) => {
  await open(page, '&groups&virtual=28');
  const rows = page.locator('thead tr');
  await expect(rows).toHaveCount(3);
  const tops = () => rows.evaluateAll((all) => all.map((row) => Math.round((row.lastElementChild as HTMLElement).getBoundingClientRect().top)));
  const before = await tops();
  expect(new Set(before).size).toBe(3);
  const scroller = page.locator('[data-ogrid-scroll-container]');
  await scroller.evaluate((el) => { el.scrollTop = 1500; el.scrollLeft = 300; });
  await expect(page.getByText('Row 55', { exact: true })).toBeVisible();
  expect(await tops()).toEqual(before);
  expect(await shows(rows.nth(0).locator('th').nth(6))).toBe(true);
  // Cells of the pinned column go below the header too.
  expect(await shows(page.locator('thead th[data-column-id="name"]'))).toBe(true);
});

test('text and numbers that do not fit end in an ellipsis', async ({ page }) => {
  await open(page, '&groups');
  for (const columnId of ['c0', 'total']) {
    const content = cell(page, 0, columnId);
    const style = await content.evaluate((el) => {
      const { display, textOverflow, textAlign } = getComputedStyle(el);
      const middle = (box: DOMRect) => box.top + box.height / 2;
      const text = document.createRange();
      text.selectNodeContents(el);
      return { display, textOverflow, textAlign, offCentre: Math.abs(middle(text.getBoundingClientRect()) - middle(el.getBoundingClientRect())) };
    });
    expect(style).toMatchObject({ display: 'block', textOverflow: 'ellipsis', textAlign: columnId === 'total' ? 'end' : 'start' });
    expect(style.offCentre).toBeLessThan(2);
  }
});
