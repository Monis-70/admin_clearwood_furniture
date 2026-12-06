import { randomUUID } from 'node:crypto';

import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';

import { SOFAS, apiData, csrfHeader, toast, uniquePng } from './catalog-helpers';
import {
  API_FRESHNESS,
  STOREFRONT,
  STOREFRONT_FRESHNESS,
  since,
  storefrontAnswers,
} from './proof-helpers';
import { RUN, expectAccessible, signInAsSuperAdmin } from './stack';

/*
 * Alignment proofs (pass 3): a change made in the admin, read back through the PUBLIC API the
 * storefront uses (an anonymous request context, or the customer's own) within the documented
 * freshness (proof-helpers.ts), and through the storefront's page when its dev server runs. Every
 * proof polls instead of sleeping, labels what it creates with the run id, removes it again (an
 * order is never deleted: the cancelled one stays, labelled) and records how long the public read
 * took to follow, as a `proof` annotation.
 */
test.describe.configure({ mode: 'serial' });

const state: {
  productId?: string;
  settings?: Record<string, unknown>;
} = {};

async function publicData<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(`/api/v1${path}`);
  expect(response.status(), `${path} answered ${response.status()}`).toBe(200);
  return ((await response.json()) as { data: T }).data;
}

/** A direct admin API call with the signed-in page's session, as the admin screens make it. */
async function adminPost<T>(
  page: Page,
  path: string,
  data: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const response = await page.request.post(`/api/v1/admin${path}`, {
    headers: { ...(await csrfHeader(page)), ...headers },
    data,
  });
  expect(response.status(), `POST ${path}: ${await response.text()}`).toBeLessThan(300);
  return ((await response.json()) as { data: T }).data;
}

test.afterAll(async ({ browser }, testInfo) => {
  const context = await browser.newContext(testInfo.project.use);
  const page = await context.newPage();
  await signInAsSuperAdmin(page);
  const headers = await csrfHeader(page);
  if (state.productId) {
    const removed = await page.request.delete(`/api/v1/admin/catalog/products/${state.productId}`, {
      headers,
    });
    if (!removed.ok()) console.warn(`E2E product ${state.productId} left: ${removed.status()}`);
  }
  if (state.settings) {
    const restored = await page.request.put('/api/v1/admin/content/settings', {
      headers,
      data: state.settings,
    });
    if (!restored.ok()) console.warn(`Site settings not restored: ${restored.status()}`);
  }
  await context.close();
});

test('ADM-07: cancelling a one-unit order in the admin puts the unit back on sale', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(900_000);
  await signInAsSuperAdmin(page);

  // A published product with exactly one unit, set up through the admin API.
  const taxClass = (
    await apiData<{ id: string; isActive: boolean }[]>(page, '/admin/catalog/tax-classes?limit=100')
  ).find((t) => t.isActive);
  expect(taxClass, 'an active tax class').toBeDefined();
  const product = await adminPost<{ id: string; slug: string }>(
    page,
    '/catalog/products',
    {
      sku: `E2E-COD-${RUN.toUpperCase()}`,
      name: `E2E Cod ${RUN}`,
      productType: 'VARIABLE',
      basePricePaise: 2_499_900,
      primaryCategoryId: SOFAS,
      taxClassId: taxClass!.id,
    },
    { 'idempotency-key': randomUUID() },
  );
  state.productId = product.id;
  await adminPost(page, `/catalog/products/${product.id}/variants`, {
    isDefault: true,
    openingStock: 1,
  });
  const upload = await page.request.post('/api/v1/admin/media/upload', {
    headers: await csrfHeader(page),
    multipart: {
      files: { name: `e2e-${RUN}-cod.png`, mimeType: 'image/png', buffer: uniquePng() },
    },
  });
  expect(upload.status(), 'image upload').toBeLessThan(300);
  const uploaded = (await upload.json()) as { data: { uploaded: { media: { id: string } }[] } };
  await adminPost(page, `/products/${product.id}/media`, {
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
  await adminPost(page, `/catalog/products/${product.id}/publish`, {});

  type Pdp = { inStock: boolean; stockStatus: string; variants: { stockQty: number }[] };
  const pdp = () => publicData<Pdp>(request, `/catalog/products/${product.slug}`);
  await expect
    .poll(async () => (await pdp()).variants[0]?.stockQty, { timeout: API_FRESHNESS })
    .toBe(1);

  // A guest buys the unit with cash on delivery through the public checkout.
  const shopper = await playwrightRequest.newContext({ baseURL: testInfo.project.use.baseURL });
  const add = await shopper.post('/api/v1/cart/items', { data: { slug: product.slug, qty: 1 } });
  expect(add.status(), `add to cart: ${await add.text()}`).toBeLessThan(300);
  const init = await shopper.post('/api/v1/checkout/init', {
    data: {
      contact: { email: `e2e-cod-${RUN}@example.test`, phone: '9876543210' },
      shippingAddress: {
        fullName: `E2E Cod ${RUN}`,
        phone: '9876543210',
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
  expect(place.status(), `place: ${await place.text()}`).toBeLessThan(300);
  const order = (
    (await place.json()) as { data: { orderId: string; orderNumber: string; status: string } }
  ).data;
  expect(order.status).toBe('CONFIRMED');
  await shopper.dispose();
  const placedAt = Date.now();

  // The sale must show first, or a copy cached before it would pass the check below.
  await expect
    .poll(async () => (await pdp()).inStock, {
      timeout: API_FRESHNESS,
      message: 'the sold unit is still on sale',
    })
    .toBe(false);
  const soldSeconds = since(placedAt);

  // The storefront's product page, in a browser of its own: sold out now, on sale after the cancel.
  const shop = (await storefrontAnswers(request))
    ? await page.context().browser()!.newPage()
    : undefined;
  const shownOnShop = async () => {
    try {
      await shop!.goto(`${STOREFRONT}/products/${product.slug}`, { timeout: 60_000 });
      return await shop!
        .locator('[data-availability]')
        .first()
        .getAttribute('data-availability', { timeout: 15_000 });
    } catch {
      return null;
    }
  };
  let storefront = 'storefront not running';
  if (shop) {
    await expect
      .poll(shownOnShop, {
        timeout: STOREFRONT_FRESHNESS,
        message: 'the storefront product page does not show the unit sold',
      })
      .toBe('out-of-stock');
    storefront = `storefront page "Out of stock" ${since(placedAt)} s after the order`;
  }

  await page.goto(`/orders/view?id=${order.orderId}`);
  await expect(
    page.getByRole('heading', { level: 1, name: `Order ${order.orderNumber}` }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Cancel order' }).click();
  const dialog = page.getByRole('dialog', { name: `Cancel ${order.orderNumber}?` });
  await dialog.getByLabel(`Type ${order.orderNumber} to confirm`).fill(order.orderNumber);
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Cancel order' }).click();
  await expect(toast(page, `Order ${order.orderNumber} cancelled`)).toBeVisible();
  const cancelledAt = Date.now();
  const stock = page.getByRole('table', { name: 'Stock held, sold or returned for this order' });
  await expect(stock.getByText('Returned to stock (order cancelled)')).toBeVisible();

  await expect
    .poll(
      async () => {
        const read = await pdp();
        return read.inStock && read.variants[0]?.stockQty === 1;
      },
      { timeout: API_FRESHNESS, message: 'the public product read does not show the unit again' },
    )
    .toBe(true);
  const backSeconds = since(cancelledAt);

  if (shop) {
    await expect
      .poll(shownOnShop, {
        timeout: STOREFRONT_FRESHNESS,
        message: 'the storefront product page does not show the unit on sale again',
      })
      .toMatch(/^(in-stock|low-stock)$/);
    storefront += `, in stock ${since(cancelledAt)} s after the cancel`;
    await shop.context().close();
  }
  testInfo.annotations.push({
    type: 'proof',
    description: `ADM-07 ${order.orderNumber}: public read sold out ${soldSeconds} s after the order, back in stock ${backSeconds} s after the cancel; ${storefront}`,
  });
});

test('ADM-38: a customer blocked in the admin cannot sign in to the storefront; unblocked, they can', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(300_000);
  const customer = {
    name: `E2E Block ${RUN}`,
    email: `e2e-block-${RUN}@example.test`,
    password: `Sheesham-Teak-${RUN}-41`,
  };
  // Every sign-in on a fresh context, so no earlier cookie decides the answer.
  const opened: APIRequestContext[] = [];
  const shopper = async () => {
    const client = await playwrightRequest.newContext({ baseURL: testInfo.project.use.baseURL });
    opened.push(client);
    return client;
  };
  const errorCode = async (response: APIResponse) =>
    ((await response.json().catch(() => ({}))) as { error?: { code?: string } }).error?.code;
  const signIn = async () => {
    const client = await shopper();
    const response = await client.post('/api/v1/auth/login', {
      data: { identifier: customer.email, password: customer.password },
    });
    const body = (await response.json().catch(() => ({}))) as {
      data?: { tokens?: { accessToken?: string } };
      error?: { code?: string };
    };
    return {
      client,
      status: response.status(),
      code: body.error?.code,
      bearer: { authorization: `Bearer ${body.data?.tokens?.accessToken ?? ''}` },
    };
  };
  const customerCsrf = async (client: APIRequestContext): Promise<Record<string, string>> => {
    const cookie = (await client.storageState()).cookies.find((c) => c.name === 'cw_cus_csrf');
    return cookie ? { 'x-csrf-token': decodeURIComponent(cookie.value) } : {};
  };

  try {
    const registered = await (
      await shopper()
    ).post('/api/v1/auth/register', {
      data: { name: customer.name, email: customer.email, password: customer.password },
    });
    expect(registered.status(), `register: ${await registered.text()}`).toBeLessThan(300);
    const before = await signIn();
    expect(before.status, 'a new customer signs in').toBe(200);

    await signInAsSuperAdmin(page);
    await page.goto('/customers');
    await page
      .getByRole('searchbox', { name: 'Search by name, email or phone' })
      .fill(customer.email);
    await page
      .getByRole('table', { name: 'Customers' })
      .getByRole('link', { name: customer.name })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: customer.name })).toBeVisible();

    await page.getByRole('button', { name: 'Block…' }).click();
    const block = page.getByRole('dialog', { name: `Block ${customer.name}?` });
    await block.getByLabel('Reason').fill(`E2E proof ${RUN}`);
    await expectAccessible(page);
    await block.getByRole('button', { name: 'Block customer' }).click();
    await expect(page.getByRole('button', { name: 'Unblock…' })).toBeVisible();
    const blockedAt = Date.now();

    const refused = await signIn();
    expect([refused.status, refused.code], 'sign-in once blocked').toEqual([
      403,
      'ACCOUNT_DISABLED',
    ]);
    const me = await before.client.get('/api/v1/auth/me', { headers: before.bearer });
    expect([me.status(), await errorCode(me)], 'the session from before the block').toEqual([
      401,
      'ACCOUNT_DISABLED',
    ]);
    const renewed = await before.client.post('/api/v1/auth/refresh', {
      headers: await customerCsrf(before.client),
      data: {},
    });
    expect(renewed.status(), 'a session from before the block must not renew').toBe(401);
    const renewCode = await errorCode(renewed);
    const refusedSeconds = since(blockedAt);

    let storefront = 'storefront not running';
    const shop = (await storefrontAnswers(request))
      ? await page.context().browser()!.newPage()
      : undefined;
    const signInOnShop = async () => {
      await shop!.goto(`${STOREFRONT}/account/login`, { timeout: 60_000 });
      await shop!.getByLabel('Email or mobile number', { exact: true }).fill(customer.email);
      await shop!.getByLabel('Password', { exact: true }).fill(customer.password);
      await shop!.getByRole('button', { name: 'Sign in', exact: true }).click();
    };
    if (shop) {
      await signInOnShop();
      await expect(
        shop.getByText('This account can’t be used to sign in.', { exact: false }),
      ).toBeVisible({ timeout: 60_000 });
      storefront = 'the storefront sign-in page refused it';
    }

    await page.getByRole('button', { name: 'Unblock…' }).click();
    const unblock = page.getByRole('dialog', { name: `Unblock ${customer.name}?` });
    await unblock.getByLabel('Reason').fill(`E2E proof ${RUN} done`);
    await unblock.getByRole('button', { name: 'Unblock customer' }).click();
    await expect(page.getByRole('button', { name: 'Block…' })).toBeVisible();
    const unblockedAt = Date.now();
    const after = await signIn();
    expect(after.status, 'signing in works again once unblocked').toBe(200);
    const signInSeconds = since(unblockedAt);
    let storefrontAfter = '';
    if (shop) {
      await signInOnShop();
      await expect(shop).toHaveURL(`${STOREFRONT}/account`, { timeout: 60_000 });
      storefrontAfter = `; the storefront page signed in ${since(unblockedAt)} s after it`;
      await shop.context().close();
    }
    testInfo.annotations.push({
      type: 'proof',
      description: `ADM-38: ${refusedSeconds} s after the block sign-in was 403 ACCOUNT_DISABLED, the old session 401 ACCOUNT_DISABLED and its refresh 401 ${renewCode} (${storefront}); sign-in 200 ${signInSeconds} s after the unblock${storefrontAfter}`,
    });

    // The customer closes their own account: the admin cannot delete customers.
    const closed = await after.client.post('/api/v1/auth/me/close', {
      headers: { ...after.bearer, ...(await customerCsrf(after.client)) },
      data: { confirm: 'CLOSE MY ACCOUNT', password: customer.password },
    });
    expect(closed.status(), `closing the test account: ${await closed.text()}`).toBeLessThan(300);
  } finally {
    for (const client of opened) await client.dispose();
  }
});

test('ADM-55: the assisted-order form and typical delivery time set in the admin are public settings', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(300_000);
  await signInAsSuperAdmin(page);
  const current = await apiData<Record<string, unknown>>(page, '/admin/content/settings');
  state.settings = {
    'checkout.assisted_enquiry_form': current['checkout.assisted_enquiry_form'] ?? null,
    'shipping.typical_eta_days': current['shipping.typical_eta_days'] ?? null,
  };
  const published = () => publicData<Record<string, unknown>>(request, '/settings/public');
  const formKey = `e2e-assisted-${RUN}`;

  await page.goto('/content/site-settings');
  await page.getByLabel('Assisted-order enquiry form').fill(formKey);
  await page.getByLabel('From (days)').fill('3');
  await page.getByLabel('To (days)').fill('6');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(toast(page, 'Settings saved')).toBeVisible();
  const savedAt = Date.now();
  await expect
    .poll(
      async () => {
        const read = await published();
        return [read['checkout.assisted_enquiry_form'], read['shipping.typical_eta_days']];
      },
      { timeout: API_FRESHNESS, message: 'the public settings do not carry the new values' },
    )
    .toEqual([formKey, { min: 3, max: 6 }]);
  const setSeconds = since(savedAt);

  await page.getByLabel('Assisted-order enquiry form').fill('');
  await page.getByLabel('From (days)').fill('');
  await page.getByLabel('To (days)').fill('');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(toast(page, 'Settings saved')).toBeVisible();
  const clearedAt = Date.now();
  await expect
    .poll(
      async () => {
        const read = await published();
        return ['checkout.assisted_enquiry_form', 'shipping.typical_eta_days'].filter(
          (key) => read[key] !== undefined && read[key] !== null,
        );
      },
      { timeout: API_FRESHNESS, message: 'cleared settings are still public' },
    )
    .toEqual([]);
  testInfo.annotations.push({
    type: 'proof',
    description: `ADM-55: both public ${setSeconds} s after saving; both gone ${since(clearedAt)} s after clearing`,
  });
});
