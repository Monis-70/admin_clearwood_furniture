import { randomUUID } from 'node:crypto';

import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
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
