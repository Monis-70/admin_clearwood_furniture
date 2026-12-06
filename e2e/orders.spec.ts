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
  return page.getByRole('list', { name: 'Entries' });
}

test.describe('needs attention (ADM-10)', () => {
  test.beforeEach(({ api }) => {
    api.accounts = [REFUND_READER];
  });

  test('lists the server queue read-only, with order links, and passes axe', async ({
    page,
    api,
  }) => {
    const entries = await openAttention(page);
    await expect(entries.getByRole('listitem')).toHaveCount(3);
    await expect(entries.getByRole('link', { name: 'Order CW-260925-0001' })).toHaveAttribute(
      'href',
      '/orders?q=CW-260925-0001',
    );
    await expect(entries).toContainText('The payment provider refused this payout reversal.');
    await expect(
      page.getByRole('button', { name: /reconcil|retry|approve|execute|refund/i }),
    ).toHaveCount(0);
    expect(await audit(page)).toEqual([]);
    expect(api.count('/api/v1/admin/payments/attention')).toBe(1);
  });

  test('fits a phone @mobile', async ({ page }) => {
    const entries = await openAttention(page);
    await expect(entries.getByRole('listitem')).toHaveCount(3);
    expect(await audit(page)).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
