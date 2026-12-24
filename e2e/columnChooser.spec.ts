import { expect, test } from '@playwright/test';
import { waitForGrid } from './helpers';

test('the column chooser works from the keyboard', async ({ page }) => {
  await page.goto('/');
  await waitForGrid(page);
  const button = page.getByRole('button', { name: /column visibility/i });
  await button.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog').filter({ hasText: /select all/i });
  await expect(dialog).toBeVisible();
  const focusInside = () => dialog.evaluate((el) => el.contains(document.activeElement));
  await expect.poll(focusInside).toBe(true);

  // Tab stays in the dialog, however far it goes.
  const stops = await dialog.locator('button, input, [role="checkbox"]').count();
  for (let i = 0; i < stops + 2; i++) {
    await page.keyboard.press('Tab');
    expect(await focusInside(), `after Tab ${i + 1}`).toBe(true);
  }

  // Space hides a column.
  const headers = page.locator('thead th[data-column-id]');
  const before = await headers.count();
  await dialog.locator('input[type="checkbox"][data-column-id]:not([disabled]), [role="checkbox"][data-column-id]:not([disabled])').last().focus();
  await page.keyboard.press('Space');
  await expect(headers).toHaveCount(before - 1);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
});

test('the column chooser opens at its button and closes on a click outside', async ({ page }) => {
  await page.goto('/');
  await waitForGrid(page);
  // While the Fluent dialog is open, the page behind it is hidden from assistive tech.
  const button = page.getByRole('button', { name: /column visibility/i, includeHidden: true });
  await button.click();
  const dialog = page.getByRole('dialog').filter({ hasText: /select all/i });
  await expect(dialog).toBeVisible();
  const a = await button.boundingBox();
  const b = await dialog.boundingBox();
  if (!a || !b) throw new Error('not laid out');
  expect(Math.abs(b.y - (a.y + a.height))).toBeLessThan(12);
  expect(Math.abs(b.x + b.width - (a.x + a.width))).toBeLessThan(12);
  await button.click();
  await expect(dialog).toBeHidden();
  await button.click();
  await expect(dialog).toBeVisible();
  await page.locator('h1').first().click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: /column visibility/i })).toBeVisible();
});
