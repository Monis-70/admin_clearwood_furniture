import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { expect, makeAccount, settle, signIn, test } from './fake-api';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function audit(page: Page) {
  await settle(page);
  const result = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return result.violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`,
  );
}

/** An admin who may read the needs-attention queue (`order.refund.read`) and nothing else of orders. */
const REFUND_READER = makeAccount({
  roleCode: 'ORDER_MANAGER',
  roleName: 'Order Manager',
  permissions: ['order.refund.read'],
});

async function openAttention(page: Page) {
  await page.goto('/login?next=%2Forders%2Fattention');
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Needs attention' })).toBeVisible();
  await expect(page.getByText('6 entries waiting for a person.')).toBeVisible();
  return page.getByRole('main').getByRole('listitem');
}

test.describe('needs attention (ADM-10)', () => {
  test.beforeEach(({ api }) => {
    api.accounts = [REFUND_READER];
  });

  test('lists the server queue grouped as the API groups it, with order links, and passes axe', async ({
    page,
    api,
  }) => {
    const entries = await openAttention(page);
    await expect(entries).toHaveCount(6);
    await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText([
      'Refunds (1)',
      'Payout reversals (1)',
      'Stock (1)',
      'Partner payouts (1)',
      'Cash on delivery (2)',
    ]);
    const stock = page.getByRole('list', { name: 'Stock' });
    await expect(stock.getByRole('link', { name: 'Order CW-260925-0001' })).toHaveAttribute(
      'href',
      '/orders/view?id=ord_2',
    );
    await expect(stock).toContainText('Settled by the next check or by a person.');
    const cash = page.getByRole('list', { name: 'Cash on delivery' });
    await expect(cash.getByRole('listitem').first()).toContainText(
      'collected on delivery is not recorded',
    );
    await expect(page.getByRole('list', { name: 'Payout reversals' })).toContainText(
      "Razorpay refused to take this partner's share back.",
    );
    // This role reads refunds only: no sweep, and no retry anywhere while online payment is off.
    await expect(
      page.getByRole('button', { name: /reconcil|retry|approve|execute|refund/i }),
    ).toHaveCount(0);
    expect(await audit(page)).toEqual([]);
    expect(api.count('/api/v1/admin/payments/attention')).toBe(1);
  });

  test('runs reconciliation from the keyboard and shows what it did', async ({ page, api }) => {
    api.accounts = [
      makeAccount({
        roleCode: 'ORDER_MANAGER',
        roleName: 'Order Manager',
        permissions: ['order.refund.read', 'order.order.read', 'order.order.update'],
      }),
    ];
    await openAttention(page);
    await page.getByRole('button', { name: 'Run reconciliation' }).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('alertdialog', { name: 'Run reconciliation now?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Run reconciliation' }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('list', { name: 'What the run found' })).toHaveText(
      'Checkouts that never finished, closed with their stock given back: 1',
    );
    expect(api.count('/api/v1/admin/orders/reconcile')).toBe(1);
    await expect.poll(() => api.count('/api/v1/admin/payments/attention')).toBe(2);
    expect(await audit(page)).toEqual([]);
  });

  test('fits a phone @mobile', async ({ page }) => {
    const entries = await openAttention(page);
    await expect(entries).toHaveCount(6);
    expect(await audit(page)).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
