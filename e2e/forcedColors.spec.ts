/**
 * Windows High Contrast: the browser replaces the grid's colors, so what shows
 * focus and selection must use system colors. Runs in both kits.
 */
import { test, expect } from '@playwright/test';
import { getDataCell, getFillHandle, waitForGrid } from './helpers';

test('focus, the selection border and the fill handle use the Highlight color', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/');
  await waitForGrid(page);
  const highlight = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('div'));
    probe.style.color = 'Highlight';
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  });
  await getDataCell(page, 1, 'name').click();
  await expect(page.locator('td > [data-active-cell="true"]')).toHaveCSS('outline-color', highlight);
  await expect(getFillHandle(page)).toHaveCSS('background-color', highlight);
});
