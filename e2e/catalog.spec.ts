import type { Page } from '@playwright/test';

import { expect, signIn, test } from './fake-api';

/** Sideways scroll inside the products table's own scroller, in pixels. */
function tableOverflow(page: Page) {
  return page.getByRole('table', { name: 'Products' }).evaluate((table) => {
    const scroller = table.parentElement!;
    return scroller.scrollWidth - scroller.clientWidth;
  });
}

test.describe('the products table (UX-47)', () => {
  test('fits 1366 px: price, stock and actions in view, the rest in each row details', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/login?next=%2Fcatalog%2Fproducts');
    await signIn(page);
    const table = page.getByRole('table', { name: 'Products' });
    await expect(table.getByRole('row').nth(1)).toBeVisible();

    expect(await tableOverflow(page)).toBeLessThanOrEqual(0);
    for (const name of ['Base price', 'Stock']) {
      const header = table.getByRole('columnheader', { name });
      await expect(header).toBeVisible();
      expect((await header.boundingBox())!.x + (await header.boundingBox())!.width).toBeLessThan(
        1366,
      );
    }
    const actions = table.getByRole('button', { name: /^Actions for / }).first();
    await expect(actions).toBeInViewport();
    await expect(table.getByRole('columnheader', { name: 'Category' })).toBeHidden();

    const details = table.getByRole('button', { name: /^Details of / }).first();
    await details.click();
    await expect(details).toHaveAttribute('aria-expanded', 'true');
    const panel = page.locator(`#${await details.getAttribute('aria-controls')}`);
    await expect(panel.getByText('Category', { exact: true })).toBeVisible();
    await expect(panel.getByText('Complete', { exact: true })).toBeVisible();

    // Wide enough for every column: no details toggle.
    await page.setViewportSize({ width: 1600, height: 900 });
    await expect(table.getByRole('columnheader', { name: 'Category' })).toBeVisible();
    await expect(table.getByRole('button', { name: /^Details of / })).toHaveCount(0);
    expect(await tableOverflow(page)).toBeLessThanOrEqual(0);
  });
});
