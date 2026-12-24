import { expect, test, type Page } from '@playwright/test';
import { waitForGrid } from './helpers';

/** Header and cell left edges by column id, for the columns the first row renders. */
function columnEdges(page: Page): Promise<Array<{ id: string; header: number | null; cell: number }>> {
  return page.locator('[data-ogrid-scroll-container]').first().evaluate((region) => {
    const row = region.querySelector('tbody tr[data-row-id]');
    return Array.from(row?.querySelectorAll<HTMLElement>('td[data-column-id]') ?? []).map((td) => {
      const id = td.dataset.columnId ?? '';
      const th = region.querySelector(`thead th[data-column-id="${id}"]`);
      return { id, header: th ? Math.round(th.getBoundingClientRect().left) : null, cell: Math.round(td.getBoundingClientRect().left) };
    });
  });
}

for (const query of ['virtualColumns', 'virtualColumns&pinned', 'virtualColumns&virtual', 'virtualColumns&rowSelection']) {
  test(`cells stay under their headers while scrolling sideways (?${query})`, async ({ page }) => {
    await page.setViewportSize({ width: 560, height: 800 });
    await page.goto(`/?${query}`);
    await waitForGrid(page);
    const region = page.locator('[data-ogrid-scroll-container]').first();
    const headerCount = await region.locator('thead th[data-column-id]').count();
    const range = await region.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(range).toBeGreaterThan(200);
    for (const left of [0, Math.round(range / 2), range]) {
      await region.evaluate((el, x) => { el.scrollLeft = x; }, left);
      await expect.poll(() => region.evaluate((el) => Math.round(el.scrollLeft))).toBe(left);
      await expect.poll(async () => (await columnEdges(page)).filter((c) => c.header !== c.cell)).toEqual([]);
      const edges = await columnEdges(page);
      expect(edges.length).toBeGreaterThan(0);
      // The columns out of view are skipped, or this test would prove nothing.
      expect(edges.length).toBeLessThan(headerCount);
    }
  });
}
