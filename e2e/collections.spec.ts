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

const CURATOR = makeAccount({
  roleCode: 'CATALOG_MANAGER',
  roleName: 'Catalog Manager',
  permissions: ['catalog.collection.read', 'catalog.collection.update'],
});

const MEMBERS = '/api/v1/admin/catalog/collections/col_1/products';

const COLLECTION = {
  id: 'col_1',
  slug: 'living-room',
  name: 'Living room',
  type: 'MANUAL',
  description: null,
  isActive: true,
  position: 0,
  startsAt: null,
  endsAt: null,
  lastEvaluatedAt: null,
  evaluatedCount: 3,
  updatedAt: '2026-12-01T10:00:00.000Z',
  rulesJson: null,
  imageMediaId: null,
  bannerMediaId: null,
  mobileBannerMediaId: null,
  seoTitle: null,
  seoDescription: 'Sofas, chairs and lamps for the living room.',
  version: 1,
  deletedAt: null,
};

/** The collection's stored order, as `GET …/products` reads it and `POST …/reorder` changes it. */
function serveCollection(api: FakeApi) {
  let stored = [
    { productId: 'prd_teak', name: 'Teak Bench', position: 0 },
    { productId: 'prd_asha', name: 'Asha Chair', position: 1 },
    { productId: 'prd_mira', name: 'Mira Lamp', position: 2 },
  ];
  api.on(
    'GET',
    /^\/api\/v1\/admin\/catalog\/collections\/col_1$/,
    'catalog.collection.read',
    () => ({
      data: COLLECTION,
    }),
  );
  api.on('GET', new RegExp(`^${MEMBERS}$`), 'catalog.collection.read', ({ url }) => {
    const limit = Number(url.searchParams.get('limit'));
    const items = [...stored]
      .sort((a, b) => a.position - b.position)
      .map((row) => ({
        productId: row.productId,
        sku: row.productId.slice(4).toUpperCase(),
        name: row.name,
        slug: row.productId.slice(4),
        status: 'ACTIVE',
        visibility: 'VISIBLE',
        publication: 'LIVE',
        position: row.position,
      }));
    return {
      data: items,
      meta: { page: 1, limit, total: items.length, totalPages: 1, hasNext: false, hasPrev: false },
    };
  });
  api.on('POST', new RegExp(`^${MEMBERS}/reorder$`), 'catalog.collection.update', ({ body }) => {
    const { items } = body as { items: { id: string; position: number }[] };
    stored = stored.map((row) => ({
      ...row,
      position: items.find((item) => item.id === row.productId)?.position ?? row.position,
    }));
    return { data: { count: items.length } };
  });
}

async function openProducts(page: Page) {
  await page.goto('/login?next=%2Fcatalog%2Fcollections%2Fedit%3Fid%3Dcol_1%26tab%3Dproducts');
  await signIn(page);
  const list = page.getByRole('list', { name: 'Products in this collection' });
  await expect(list.getByRole('link')).toHaveText(['Teak Bench', 'Asha Chair', 'Mira Lamp']);
  return list;
}

test.describe('collection products (ADM-25)', () => {
  test.beforeEach(({ api }) => {
    api.accounts = [CURATOR];
    serveCollection(api);
  });

  test('drags a product to the top and saves the order shown', async ({ page, api }) => {
    const list = await openProducts(page);
    await expect(
      page.getByText(
        'Products keep their place. New ones are added at the end; drag to change the order.',
      ),
    ).toBeVisible();
    await page.getByTestId('drag-handle-3').dragTo(list.getByRole('listitem').first());
    await expect(list.getByRole('link')).toHaveText(['Mira Lamp', 'Teak Bench', 'Asha Chair']);
    expect(await audit(page)).toEqual([]);

    await page.getByRole('button', { name: 'Save this order' }).click();
    await expect(page.getByText('The new order is not saved yet.')).toBeHidden();
    expect(api.callsTo('POST', `${MEMBERS}/reorder`).map((call) => call.body)).toEqual([
      {
        items: [
          { id: 'prd_mira', position: 0 },
          { id: 'prd_teak', position: 1 },
          { id: 'prd_asha', position: 2 },
        ],
      },
    ]);
    expect(api.callsTo('GET', MEMBERS).length).toBeGreaterThan(1);
    await expect(list.getByRole('link')).toHaveText(['Mira Lamp', 'Teak Bench', 'Asha Chair']);
  });

  test('reorders with the move buttons on a phone @mobile', async ({ page, api }) => {
    const list = await openProducts(page);
    await expect(page.getByTestId('drag-handle-1')).toBeHidden();
    await page.getByRole('button', { name: 'Move Mira Lamp up' }).click();
    await expect(list.getByRole('link')).toHaveText(['Teak Bench', 'Mira Lamp', 'Asha Chair']);
    expect(await audit(page)).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    await page.getByRole('button', { name: 'Save this order' }).click();
    await expect(page.getByText('The new order is not saved yet.')).toBeHidden();
    expect(api.callsTo('POST', `${MEMBERS}/reorder`).map((call) => call.body)).toEqual([
      {
        items: [
          { id: 'prd_mira', position: 1 },
          { id: 'prd_asha', position: 2 },
        ],
      },
    ]);
  });
});
