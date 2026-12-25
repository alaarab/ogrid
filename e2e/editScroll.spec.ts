import { expect, test, type Locator } from '@playwright/test';
import { waitForGrid } from './helpers';

/** Scrolls and waits for the new position. The grid draws its rows for it in the next frame. */
async function scrollGrid(region: Locator, axis: 'scrollTop' | 'scrollLeft', to: number): Promise<void> {
  await region.evaluate((el, [prop, value]) => { el[prop as 'scrollTop'] = value as number; }, [axis, to] as const);
  await expect.poll(() => region.evaluate((el, prop) => Math.round(el[prop as 'scrollTop']), axis)).toBe(to);
}

test('a draft survives scrolling its row out of view and back', async ({ page }) => {
  await page.goto('/?virtual');
  await waitForGrid(page);
  const region = page.locator('[data-ogrid-scroll-container]').first();
  const height = await region.evaluate((el) => el.scrollHeight);
  const row = region.locator('tbody tr[data-row-id]').nth(3);
  const rowId = await row.getAttribute('data-row-id');
  const cell = region.locator(`tbody tr[data-row-id="${rowId}"] td[data-column-id="name"]`);
  await cell.dblclick();
  const editor = cell.locator('input, textarea').first();
  await editor.fill('Draft in progress');

  await scrollGrid(region, 'scrollTop', 6000);
  // Other rows are on screen, and the page is as long as before.
  const rowInTheMiddle = () => region.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('tr')?.getAttribute('data-row-id');
  });
  await expect.poll(rowInTheMiddle).toBeTruthy();
  expect(await rowInTheMiddle()).not.toBe(rowId);
  expect(Math.abs((await region.evaluate((el) => el.scrollHeight)) - height)).toBeLessThanOrEqual(2);

  await scrollGrid(region, 'scrollTop', 0);
  await expect(editor).toHaveValue('Draft in progress');
  await expect(editor).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(cell).toContainText('Draft in progress');
});

test('a draft survives scrolling its column out of view and back', async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 800 });
  await page.goto('/?virtualColumns');
  await waitForGrid(page);
  const region = page.locator('[data-ogrid-scroll-container]').first();
  const cell = region.locator('tbody tr[data-row-id]').nth(1).locator('td[data-column-id="name"]');
  await cell.dblclick();
  const editor = cell.locator('input, textarea').first();
  await editor.fill('Draft in progress');
  const range = await region.evaluate((el) => el.scrollWidth - el.clientWidth);
  await scrollGrid(region, 'scrollLeft', range);
  await scrollGrid(region, 'scrollLeft', 0);
  await expect(editor).toHaveValue('Draft in progress');
  await page.keyboard.press('Enter');
  await expect(cell).toContainText('Draft in progress');
});
