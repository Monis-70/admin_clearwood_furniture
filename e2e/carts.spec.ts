import { expect, settle, signIn, test } from './fake-api';

test.describe('carts (UX-65)', () => {
  test('the figures load in place, with the average in whole rupees', async ({ page }) => {
    await page.addInitScript(() => {
      const scope = window as unknown as { __cls: number };
      scope.__cls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as (PerformanceEntry & {
          value: number;
          hadRecentInput: boolean;
        })[]) {
          if (!entry.hadRecentInput) scope.__cls += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto('/login');
    await signIn(page);
    await page.waitForURL((url) => !url.pathname.startsWith('/login'));

    await page.goto('/carts');
    await expect(page.getByRole('table', { name: 'Carts' }).getByRole('row').nth(1)).toBeVisible();
    const average = page
      .getByText('Average cart', { exact: true })
      .locator('xpath=following-sibling::dd[1]');
    await expect(average).toHaveText(/^₹[\d,]+$/);
    await settle(page);
    const shift = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
    // Pass 4 measured 0.47 here: the figures grew in above the list once they arrived.
    expect(shift).toBeLessThan(0.1);
  });
});
