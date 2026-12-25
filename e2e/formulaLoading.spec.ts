import { test, expect, type Page } from '@playwright/test';

// The small example pages: only /lazy-ui.html has a grid with `formulas`.
const isEngine = (script: string) => script.includes('registerFunction');

const description = (page: Page, row: number) => page.locator(`tbody tr[data-row-id="${row}"] td[data-column-id="description"]`);

async function type(page: Page, row: number, text: string) {
  await description(page, row).dblclick();
  const editor = description(page, row).locator('input');
  await editor.fill(text);
  await editor.press('Enter');
  await expect(editor).toHaveCount(0);
}

test('only a page with formulas downloads the formula engine', async ({ page }) => {
  const engines = async () => {
    const urls = await page.evaluate(() => performance.getEntriesByType('resource').map(({ name }) => name).filter((name) => name.endsWith('.js')));
    expect(urls.length).toBeGreaterThan(0);
    const scripts = await Promise.all(urls.map(async (url) => (await page.request.get(url)).text()));
    return scripts.filter(isEngine).length;
  };
  await page.goto('/filter-options.html', { waitUntil: 'networkidle' });
  await expect(page.getByRole('gridcell', { name: 'Current project', exact: true })).toBeVisible();
  expect(await engines()).toBe(0);

  await page.goto('/lazy-ui.html', { waitUntil: 'networkidle' });
  await expect(description(page, 1)).toHaveText('Order 2');
  expect(await engines()).toBe(1);
});

test('formulas typed before the engine arrives get their results when it does', async ({ page }) => {
  let release = () => {};
  const released = new Promise<void>((resolve) => { release = resolve; });
  let held = 0;
  await page.route('**/*.js', async (route) => {
    const response = await route.fetch();
    if (isEngine(await response.text())) {
      held++;
      await released;
    }
    await route.fulfill({ response });
  });
  await page.goto('/lazy-ui.html');
  await type(page, 1, '=A1+A2');
  await expect.poll(() => held).toBe(1);
  await expect(description(page, 1)).toHaveText('');
  await description(page, 1).click();
  await expect(page.getByLabel(/formula input/i).first()).toHaveValue('=A1+A2');
  release();
  await expect(description(page, 1)).toHaveText('54');
});

test('formula cells show an error when the engine cannot be downloaded', async ({ page }) => {
  await page.route('**/*.js', async (route) => {
    const response = await route.fetch();
    if (isEngine(await response.text())) await route.abort();
    else await route.fulfill({ response });
  });
  await page.goto('/lazy-ui.html');
  await type(page, 1, '=A1+A2');
  await expect(description(page, 1)).toHaveText('#ERROR!');
  await type(page, 2, 'text');
  await expect(description(page, 2)).toHaveText('text');
});
