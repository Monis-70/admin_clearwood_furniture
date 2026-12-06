import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { expect, makeAccount, settle, signIn, test, type FakeApi } from './fake-api';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function audit(page: Page) {
  await settle(page);
  const result = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return result.violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`,
  );
}

const SUPPORT = makeAccount({
  roleCode: 'ORDER_MANAGER',
  roleName: 'Order Manager',
  permissions: ['order.customer.read', 'order.customer.block', 'order.order.read'],
});
const READER = makeAccount({
  roleCode: 'SUPPORT',
  roleName: 'Support',
  permissions: ['order.customer.read'],
});

const STATUS = '/api/v1/admin/customers/cus_1/status';

/** The AG-1 routes as the backend answers them: prefix search, version-checked status change. */
function serveCustomers(api: FakeApi) {
  const kiran = {
    id: 'cus_1',
    name: 'Kiran Shah',
    email: 'kiran@example.test',
    phone: '9876543210',
    status: 'ACTIVE',
    emailVerified: true,
    phoneVerified: false,
    lastLoginAt: '2026-11-30T04:00:00.000Z',
    createdAt: '2026-09-01T04:00:00.000Z',
    marketingOptIn: true,
    acceptsWhatsapp: false,
    lockedUntil: null,
    statusReason: null as string | null,
    statusChangedAt: null as string | null,
    closedAt: null,
    version: 3,
  };
  const closed = {
    ...kiran,
    id: 'cus_2',
    name: null,
    email: null,
    phone: null,
    status: 'CLOSED',
    lastLoginAt: null,
  };
  const state = {
    kiran,
    /** Another admin's change, landing between the read and the save. */
    changeBehindTheScenes() {
      state.kiran = { ...state.kiran, version: state.kiran.version + 1 };
    },
  };
  api.on('GET', /^\/api\/v1\/admin\/customers$/, 'order.customer.read', ({ url }) => {
    const q = url.searchParams.get('q')?.toLowerCase();
    const rows = [state.kiran, closed].filter(
      (c) => !q || c.name?.toLowerCase().startsWith(q) || c.email?.startsWith(q),
    );
    const limit = Number(url.searchParams.get('limit') ?? 25);
    return {
      data: rows,
      meta: { page: 1, limit, total: rows.length, totalPages: 1, hasNext: false, hasPrev: false },
    };
  });
  api.on('GET', /^\/api\/v1\/admin\/customers\/cus_1$/, 'order.customer.read', () => ({
    data: state.kiran,
  }));
  api.on('POST', new RegExp(`^${STATUS}$`), 'order.customer.block', ({ body }) => {
    const input = body as { status: 'ACTIVE' | 'BLOCKED'; reason: string; version: number };
    if (input.version !== state.kiran.version) {
      return {
        status: 409,
        error: { code: 'STALE_RESOURCE', message: 'Customer was modified by someone else' },
      };
    }
    state.kiran = {
      ...state.kiran,
      status: input.status,
      statusReason: input.reason,
      statusChangedAt: '2026-12-06T10:00:00.000Z',
      version: state.kiran.version + 1,
    };
    return { data: state.kiran };
  });
  return state;
}

async function openCustomers(page: Page) {
  await page.goto('/login?next=%2Fcustomers');
  await signIn(page);
  const table = page.getByRole('table', { name: 'Customers' });
  await expect(table.getByRole('link', { name: 'Kiran Shah' })).toBeVisible();
  return table;
}

test.describe('customers (ADM-38)', () => {
  test('finds a customer, blocks them with a reason and reads them again', async ({
    page,
    api,
  }) => {
    // Three full-page axe audits (list, dialog, page): allow for a busy machine.
    test.slow();
    api.accounts = [SUPPORT];
    serveCustomers(api);
    const table = await openCustomers(page);
    await expect(table.getByRole('link', { name: 'Closed account' })).toBeVisible();
    await expect(
      page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('link', { name: 'Customers', exact: true }),
    ).toBeVisible();
    expect(await audit(page)).toEqual([]);

    await page.getByRole('searchbox', { name: 'Search by name, email or phone' }).fill('ki');
    await expect(table.getByRole('link', { name: 'Closed account' })).toBeHidden();
    await table.getByRole('link', { name: 'Kiran Shah' }).click();

    await expect(page.getByRole('heading', { level: 1, name: 'Kiran Shah' })).toBeVisible();
    await expect(
      page.getByRole('main').getByRole('link', { name: 'Orders', exact: true }),
    ).toHaveAttribute('href', '/orders?customerId=cus_1');
    await page.getByRole('button', { name: 'Block…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Block Kiran Shah?' });
    await dialog.getByLabel('Reason').fill('Repeated chargebacks');
    expect(await audit(page)).toEqual([]);
    await dialog.getByRole('button', { name: 'Block customer' }).click();

    await expect(page.getByRole('button', { name: 'Unblock…' })).toBeVisible();
    await expect(page.getByText('Reason: Repeated chargebacks')).toBeVisible();
    expect(api.callsTo('POST', STATUS).map((call) => call.body)).toEqual([
      { status: 'BLOCKED', reason: 'Repeated chargebacks', version: 3 },
    ]);
    expect(api.callsTo('POST', STATUS)[0]!.csrf).toBe('csrf-e2e-token');
    expect(api.callsTo('GET', '/api/v1/admin/customers/cus_1').length).toBeGreaterThan(1);
    expect(await audit(page)).toEqual([]);
  });

  test('says someone else changed the customer when the version is stale', async ({
    page,
    api,
  }) => {
    api.accounts = [SUPPORT];
    const state = serveCustomers(api);
    await openCustomers(page);
    await page.getByRole('link', { name: 'Kiran Shah' }).click();
    await page.getByRole('button', { name: 'Block…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Block Kiran Shah?' });
    await dialog.getByLabel('Reason').fill('Repeated chargebacks');
    state.changeBehindTheScenes();
    await dialog.getByRole('button', { name: 'Block customer' }).click();

    await expect(
      dialog.getByText(
        'Someone else changed this customer. Reload to see the latest, then try again.',
      ),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Reload customer' }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: 'Block…' }).click();
    await page.getByLabel('Reason').fill('Repeated chargebacks');
    await page.getByRole('button', { name: 'Block customer' }).click();
    await expect(page.getByRole('button', { name: 'Unblock…' })).toBeVisible();
    expect(
      api.callsTo('POST', STATUS).map((call) => (call.body as { version: number }).version),
    ).toEqual([3, 4]);
  });

  test('offers no block or unblock without order.customer.block', async ({ page, api }) => {
    api.accounts = [READER];
    serveCustomers(api);
    await openCustomers(page);
    await page.getByRole('link', { name: 'Kiran Shah' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Kiran Shah' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^(Block|Unblock)/ })).toHaveCount(0);
    await expect(
      page.getByRole('main').getByRole('link', { name: 'Orders', exact: true }),
    ).toHaveCount(0);
  });

  test('fits a phone @mobile', async ({ page, api }) => {
    // Two full-page axe audits (list and customer page): allow for a busy machine.
    test.slow();
    api.accounts = [SUPPORT];
    serveCustomers(api);
    await page.goto('/login?next=%2Fcustomers');
    await signIn(page);
    await expect(page.getByRole('link', { name: 'Kiran Shah' })).toBeVisible();
    expect(await audit(page)).toEqual([]);
    const overflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(await overflow()).toBeLessThanOrEqual(0);

    await page.getByRole('link', { name: 'Kiran Shah' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Kiran Shah' })).toBeVisible();
    expect(await audit(page)).toEqual([]);
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
});
