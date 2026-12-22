import { randomUUID } from 'node:crypto';

import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';

import { SOFAS, apiData, csrfHeader, toast, uniquePng } from './catalog-helpers';
import { RUN, expectAccessible, signInAsSuperAdmin } from './stack';

/*
 * Pass 5 (C1): cash on delivery's money paths on the real stack (backend Phase 3). A guest
 * cash-on-delivery order, placed through the public checkout as the storefront places it, is
 * shipped and delivered through the admin's own screens; its cash is recorded, one unit is refunded
 * and paid offline with its UTR, and the refund's credit note is issued. Payment settings are read,
 * saved and restored, and the attention queue is read (never swept: the stack is shared). What the
 * run creates is labelled with its id; settings it changes are restored in a finally; an order is
 * never deleted.
 */
test.describe.configure({ mode: 'serial' });

interface Settings {
  codCollectionAlertDays: number;
  codMaxOpenPerPhone: number;
  codMaxOpenPerEmail: number;
  codMaxOpenPerDevice: number;
}
const CAPS = ['codMaxOpenPerPhone', 'codMaxOpenPerEmail', 'codMaxOpenPerDevice'] as const;

const state: { productId?: string; caps?: Partial<Settings> } = {};

let phones = 0;
/** A mobile number of this run's own, so the guest COD caps never count another run's orders. */
const ownPhone = () => `9${String(Date.now() + (phones += 1)).slice(-9)}`;

/** A direct admin API call with the signed-in page's session, as the admin screens make it. */
async function adminSend<T>(
  page: Page,
  method: 'POST' | 'PUT',
  path: string,
  data: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const response = await page.request.fetch(`/api/v1/admin${path}`, {
    method,
    headers: { ...(await csrfHeader(page)), ...headers },
    data,
  });
  expect(response.status(), `${method} ${path}: ${await response.text()}`).toBeLessThan(300);
  return ((await response.json()) as { data: T }).data;
}

/** A published product with two units, set up through the admin API. */
async function productForSale(page: Page): Promise<{ id: string; slug: string }> {
  const taxClass = (
    await apiData<{ id: string; isActive: boolean }[]>(page, '/admin/catalog/tax-classes?limit=100')
  ).find((t) => t.isActive);
  expect(taxClass, 'an active tax class').toBeDefined();
  const product = await adminSend<{ id: string; slug: string }>(
    page,
    'POST',
    '/catalog/products',
    {
      sku: `E2E-CODPAY-${RUN.toUpperCase()}`,
      name: `E2E Cod money ${RUN}`,
      productType: 'VARIABLE',
      basePricePaise: 2_499_900,
      primaryCategoryId: SOFAS,
      taxClassId: taxClass!.id,
    },
    { 'idempotency-key': randomUUID() },
  );
  state.productId = product.id;
  await adminSend(page, 'POST', `/catalog/products/${product.id}/variants`, {
    isDefault: true,
    openingStock: 2,
  });
  const upload = await page.request.post('/api/v1/admin/media/upload', {
    headers: await csrfHeader(page),
    multipart: {
      files: { name: `e2e-${RUN}-codpay.png`, mimeType: 'image/png', buffer: uniquePng() },
    },
  });
  expect(upload.status(), 'image upload').toBeLessThan(300);
  const uploaded = (await upload.json()) as { data: { uploaded: { media: { id: string } }[] } };
  await adminSend(page, 'POST', `/products/${product.id}/media`, {
    items: [{ mediaId: uploaded.data.uploaded[0]!.media.id, role: 'PRIMARY' }],
  });
  await expect
    .poll(
      async () =>
        (await apiData<unknown[]>(page, `/admin/catalog/products/${product.id}/publish-blockers`))
          .length,
      { timeout: 90_000, message: 'the product still has publish blockers (image processing?)' },
    )
    .toBe(0);
  await adminSend(page, 'POST', `/catalog/products/${product.id}/publish`, {});
  return product;
}

/** A guest's cash-on-delivery order through the public checkout, with its own phone and email. */
async function placeCodOrder(
  shopper: APIRequestContext,
  slug: string,
): Promise<{ status: number; body: string; order?: { orderId: string; orderNumber: string } }> {
  const add = await shopper.post('/api/v1/cart/items', { data: { slug, qty: 1 } });
  expect(add.status(), `add to cart: ${await add.text()}`).toBeLessThan(300);
  const phone = ownPhone();
  const init = await shopper.post('/api/v1/checkout/init', {
    data: {
      contact: { email: `e2e-codpay-${RUN}-${phones}@example.test`, phone },
      shippingAddress: {
        fullName: `E2E Cod money ${RUN}`,
        phone,
        line1: '12 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        stateCode: 'KA',
        pincode: '560001',
      },
      sameAsShipping: true,
    },
  });
  expect(init.status(), `checkout init: ${await init.text()}`).toBeLessThan(300);
  const checkout = ((await init.json()) as { data: { id: string } }).data;
  const place = await shopper.post(`/api/v1/checkout/${checkout.id}/place`, {
    data: { paymentProvider: 'COD' },
  });
  const body = await place.text();
  if (place.status() >= 300) return { status: place.status(), body };
  const order = (JSON.parse(body) as { data: { orderId: string; orderNumber: string } }).data;
  return { status: place.status(), body, order };
}

test.afterAll(async ({ browser }, testInfo) => {
  const context = await browser.newContext(testInfo.project.use);
  const page = await context.newPage();
  await signInAsSuperAdmin(page);
  const headers = await csrfHeader(page);
  if (state.caps) {
    const restored = await page.request.put('/api/v1/admin/payments/settings', {
      headers,
      data: state.caps,
    });
    if (!restored.ok()) console.warn(`COD caps not restored: ${restored.status()}`);
  }
  if (state.productId) {
    const removed = await page.request.delete(`/api/v1/admin/catalog/products/${state.productId}`, {
      headers,
    });
    if (!removed.ok()) console.warn(`E2E product ${state.productId} left: ${removed.status()}`);
  }
  await context.close();
});

test('ADM-12: payment settings are read, saved and restored', async ({ page }) => {
  await signInAsSuperAdmin(page);
  const before = await apiData<Settings>(page, '/admin/payments/settings');
  const next = before.codCollectionAlertDays >= 60 ? 59 : before.codCollectionAlertDays + 1;
  try {
    await page.goto('/orders/payment-settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Payment settings' })).toBeVisible();
    const days = page.getByLabel(/^Days after delivery before uncollected cash is flagged/);
    await expect(days).toHaveValue(String(before.codCollectionAlertDays));
    await days.fill(String(next));
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByText('Saved. Checkout uses it now.').first()).toBeVisible();
    await expect
      .poll(
        async () =>
          (await apiData<Settings>(page, '/admin/payments/settings')).codCollectionAlertDays,
      )
      .toBe(next);
    await expectAccessible(page);
  } finally {
    await adminSend(page, 'PUT', '/payments/settings', {
      codCollectionAlertDays: before.codCollectionAlertDays,
    });
  }
  expect((await apiData<Settings>(page, '/admin/payments/settings')).codCollectionAlertDays).toBe(
    before.codCollectionAlertDays,
  );
});

test('ADM-10: the attention queue shows the server groups and total', async ({ page }) => {
  await signInAsSuperAdmin(page);
  const queue = await apiData<Record<string, unknown> & { total: number }>(
    page,
    '/admin/payments/attention',
  );
  // A-020 (86dba3f, 0f01162): sign-in alarms and one-time codes joined the queue; af4f71f: each
  // group's count beside its rows.
  expect(Object.keys(queue).sort()).toEqual([
    'cod',
    'counts',
    'oneTimeCodes',
    'orders',
    'outbox',
    'refunds',
    'reversals',
    'signIns',
    'stock',
    'total',
    'transfers',
    'webhooks',
  ]);
  await page.goto('/orders/attention');
  await expect(page.getByRole('heading', { level: 1, name: 'Needs attention' })).toBeVisible();
  await expect(
    queue.total === 0
      ? page.getByText('Nothing needs attention')
      : page.getByText(/^[\d,]+ (entry|entries) waiting for a person\.$/),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run reconciliation' })).toBeVisible();
  await expectAccessible(page);
});

test('ADM-13, ADM-09, ADM-50: a COD order delivered in the admin, its cash recorded, a unit refunded with its UTR and its credit note', async ({
  page,
}, testInfo) => {
  test.setTimeout(900_000);
  await signInAsSuperAdmin(page);
  const product = await productForSale(page);

  // The guest's order, through the public checkout; the caps are raised only if one trips.
  const shopper = await playwrightRequest.newContext({ baseURL: testInfo.project.use.baseURL });
  let placed = await placeCodOrder(shopper, product.slug);
  if (placed.status === 422 && placed.body.includes('OPEN_ORDER_LIMIT')) {
    const settings = await apiData<Settings>(page, '/admin/payments/settings');
    state.caps = Object.fromEntries(CAPS.map((key) => [key, settings[key]]));
    await adminSend(
      page,
      'PUT',
      '/payments/settings',
      Object.fromEntries(CAPS.map((key) => [key, 100])),
    );
    testInfo.annotations.push({ type: 'caps', description: `raised for the run: ${placed.body}` });
    placed = await placeCodOrder(shopper, product.slug);
  }
  await shopper.dispose();
  expect(placed.status, `place: ${placed.body}`).toBeLessThan(300);
  const { orderId, orderNumber } = placed.order!;
  type Detail = {
    order: { status: string; paymentStatus: string; duePaise: number; refundedPaise: number };
    refunds: {
      id: string;
      refundNumber: string;
      status: string;
      payoutMethod: string | null;
      payoutReference: string | null;
    }[];
  };
  const detail = () => apiData<Detail>(page, `/admin/orders/${orderId}`);

  // Shipped and delivered by hand, through the admin's own screens.
  await page.goto(`/orders/view?id=${orderId}`);
  await expect(page.getByRole('heading', { level: 1, name: `Order ${orderNumber}` })).toBeVisible();
  await page.getByRole('button', { name: 'Ship items' }).click();
  const ship = page.getByRole('dialog', { name: `Ship items from ${orderNumber}` });
  await ship.getByRole('button', { name: 'Create shipment' }).click();
  await expect(ship).toBeHidden();
  await page.getByRole('list', { name: 'Shipments' }).getByRole('link').first().click();
  const sheet = page.getByRole('dialog').first();
  await sheet.getByRole('button', { name: 'Add tracking number' }).click();
  const awb = page.getByRole('dialog', { name: /^Tracking number for / });
  await awb.getByLabel('Courier').fill('E2E Courier');
  await awb.getByLabel('Tracking (AWB) number').fill(`E2E${Date.now()}`);
  await awb.getByRole('button', { name: 'Save tracking number' }).click();
  await expect(awb).toBeHidden();
  for (const status of ['Picked up', 'Delivered']) {
    await sheet.getByRole('button', { name: 'Update status' }).click();
    const update = page.getByRole('dialog', { name: /^Update / });
    await update.getByLabel('New status').selectOption({ label: status });
    await update.getByRole('button', { name: 'Save update' }).click();
    await expect(update).toBeHidden();
  }
  await expect.poll(async () => (await detail()).order.status).toBe('DELIVERED');

  // ADM-13: the cash the crew handed in, recorded once.
  await page.goto(`/orders/view?id=${orderId}&tab=payments`);
  await page.getByRole('button', { name: 'Record cash collected' }).click();
  const cash = page.getByRole('dialog', { name: `Record cash collected for ${orderNumber}` });
  await cash.getByLabel('Reference (optional)').fill(`E2E-${RUN}`);
  await cash.getByLabel(`Type ${orderNumber} to confirm`).fill(orderNumber);
  await expectAccessible(page);
  await cash.getByRole('button', { name: /^Record ₹[\d,.]+ collected$/ }).click();
  await expect(cash).toBeHidden();
  await expect(page.getByRole('list', { name: 'Payments' })).toContainText(
    new RegExp(`Paid in cash: ₹[\\d,.]+, recorded .* \\(reference E2E-${RUN}\\)`),
  );
  expect((await detail()).order).toMatchObject({ paymentStatus: 'CAPTURED', duePaise: 0 });

  // ADM-09: one unit refunded, approved, paid by UPI outside the system, recorded with its UTR.
  await page.getByRole('button', { name: 'Raise a refund' }).click();
  const ask = page.getByRole('dialog', { name: `Refund ${orderNumber}` });
  await ask.getByLabel(/^Units of .* to refund$/).fill('1');
  await ask.getByLabel('Reason').selectOption({ label: 'Damaged' });
  await expect(ask.getByRole('button', { name: 'Ask for this refund' })).toBeEnabled({
    timeout: 15_000,
  });
  await ask.getByRole('button', { name: 'Ask for this refund' }).click();
  await expect(ask).toBeHidden();
  const { refundNumber, id: refundId } = (await detail()).refunds[0]!;
  await page.getByRole('button', { name: `Approve refund ${refundNumber}` }).click();
  await page
    .getByRole('alertdialog', { name: `Approve refund ${refundNumber}?` })
    .getByRole('button', { name: 'Approve refund' })
    .click();
  await page.getByRole('button', { name: `Record payout of refund ${refundNumber}` }).click();
  const payout = page.getByRole('dialog', { name: `Record the payout of refund ${refundNumber}` });
  const utr = `E2EUTR${Date.now()}`;
  await payout.getByLabel('UPI').check();
  await payout.getByLabel('Payment reference (UTR)').fill(utr);
  await payout.getByLabel(`Type ${orderNumber} to confirm`).fill(orderNumber);
  await payout.getByRole('button', { name: 'Record payout' }).click();
  await expect(payout).toBeHidden();
  await expect(page.getByRole('list', { name: 'Refunds' })).toContainText(
    `Paid by UPI, reference ${utr}`,
  );
  const paid = await detail();
  expect(paid.refunds.find((r) => r.id === refundId)).toMatchObject({
    status: 'PROCESSED',
    payoutMethod: 'UPI',
    payoutReference: utr,
  });
  expect(paid.order.refundedPaise).toBeGreaterThan(0);

  // ADM-50: the refund's credit note.
  await page.getByRole('button', { name: `Issue credit note for refund ${refundNumber}` }).click();
  await page
    .getByRole('alertdialog', { name: `Issue the credit note for refund ${refundNumber}?` })
    .getByRole('button', { name: 'Issue credit note' })
    .click();
  await expect(toast(page, /^Credit note .* is on the order's documents$/)).toBeVisible();
  const documents = await apiData<{ type: string }[]>(
    page,
    `/admin/orders/${encodeURIComponent(orderNumber)}/documents`,
  );
  expect(documents.map((d) => d.type)).toContain('CREDIT_NOTE');
  testInfo.annotations.push({
    type: 'proof',
    description: `C1 ${orderNumber}: delivered through the admin, cash recorded, refund ${refundNumber} paid by UPI (${utr}), credit note issued`,
  });
});
