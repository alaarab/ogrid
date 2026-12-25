/**
 * A grid in a shadow root, and one in the document of a frame that is drawn by
 * code of the page around it: `document` and `window` aren't the grid's there.
 */
import { test, expect, type Locator } from '@playwright/test';

for (const where of ['shadow', 'iframe'] as const) {
  test.describe(`Grid in ${where === 'shadow' ? 'a shadow root' : 'a frame'}`, () => {
    let grid: Locator;
    const cell = (row: number, columnId: string) => grid.locator(`tr[data-row-id="${row}"] td[data-column-id="${columnId}"]`);
    /** The cell that keys go to, for a screen reader too. */
    const expectFocus = (row: number, columnId: string) => expect(cell(row, columnId)).toBeFocused();

    test.beforeEach(async ({ page }, info) => {
      test.skip(where === 'shadow' && info.project.name.startsWith('react-fluent'), 'Fluent UI has no styles in shadow roots');
      await page.goto(`/?layout&embed=${where}`);
      grid = where === 'iframe' ? page.frameLocator('iframe').locator('body') : page.locator('#root > div');
      await expect(cell(0, 'name')).toBeVisible();
    });

    test('the focus follows the active cell', async ({ page }) => {
      await cell(1, 'c0').click();
      await expectFocus(1, 'c0');
      await page.keyboard.press('ArrowDown');
      await expectFocus(2, 'c0');
      await page.keyboard.type('typed');
      await page.keyboard.press('Enter');
      await expect(cell(2, 'c0')).toHaveText('typed');
      await expectFocus(3, 'c0');
    });

    test('drags select, fill and resize', async ({ page }) => {
      const at = async (target: Locator, x = 0.5) => {
        const box = await target.boundingBox();
        if (!box) throw new Error('not on screen');
        return [box.x + box.width * x, box.y + box.height / 2] as const;
      };
      const drag = async (from: Locator, to: readonly [number, number]) => {
        await page.mouse.move(...await at(from));
        await page.mouse.down();
        await page.mouse.move(...to, { steps: 8 });
        await page.mouse.up();
      };
      await drag(cell(1, 'c0'), await at(cell(3, 'c1')));
      await expect(grid.locator('td[data-column-id="c1"][aria-selected="true"]')).toHaveCount(3);

      await cell(1, 'total').click();
      await drag(grid.getByLabel('Fill handle'), await at(cell(3, 'total')));
      await expect(cell(3, 'total')).toHaveText('10');

      const header = grid.locator('th[data-column-id="c0"]');
      const width = (await header.boundingBox())?.width ?? 0;
      const [x, y] = await at(header.getByRole('separator'));
      await drag(header.getByRole('separator'), [x + 50, y]);
      await expect.poll(async () => Math.round((await header.boundingBox())?.width ?? 0)).toBe(Math.round(width + 50));
    });

    test('a filter stays open when it is used right away', async ({ page }) => {
      await grid.getByRole('button', { name: 'Filter Name' }).click();
      const box = grid.getByRole('textbox', { name: 'Filter Name' });
      await box.fill('Row 12');
      await page.waitForTimeout(400); // What closed it came 100 ms later.
      await expect(box).toHaveValue('Row 12', { timeout: 1000 });
      await expect(box).toBeFocused();
    });

    test('menus and dropdowns open next to the grid, and react to clicks', async ({ page }) => {
      await cell(1, 'c0').click({ button: 'right' });
      await grid.getByRole('menuitem', { name: 'Select all' }).click();
      await expect(grid.getByRole('menu')).toHaveCount(0);

      await cell(1, 'choice').dblclick();
      await grid.getByRole('option', { name: 'Choice 3', exact: true }).click();
      await expect(cell(1, 'choice')).toHaveText('Choice 3');

      await grid.getByRole('button', { name: 'Filter Name' }).click();
      await grid.getByRole('textbox', { name: 'Filter Name' }).fill('Row 12');
      await grid.getByRole('button', { name: 'Apply' }).click();
      await expect(cell(11, 'name')).toBeVisible();
      await expect(cell(1, 'name')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(grid.getByRole('textbox', { name: 'Filter Name' })).toHaveCount(0);
    });
  });
}
