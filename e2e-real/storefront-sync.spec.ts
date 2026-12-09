import { expect, test, type APIRequestContext } from '@playwright/test';

import { createDraft, JOINS, SAVED_SOON, toast, trashProduct, uniquePng } from './catalog-helpers';
import {
  API_FRESHNESS,
  STOREFRONT,
  STOREFRONT_FRESHNESS,
  since,
  storefrontAnswers,
} from './proof-helpers';
import { RUN, signInAsSuperAdmin } from './stack';

/**
 * The mandatory end-to-end gate: a change made in the admin must reach the PUBLIC API a customer
 * storefront reads. Nothing here recomputes a business rule — the public answer is the authority,
 * and assertions only compare it with what the admin shows or with its own earlier answer.
 *
 * The `request` fixture is a separate context with no admin cookies, so every read below is exactly
 * what an anonymous visitor gets.
 */
test.describe.configure({ mode: 'serial' });

const NAME = `E2E Storefront ${RUN}`;
const SKU = `E2E-SF-${RUN.toUpperCase()}`;
const state: { id?: string; slug?: string } = {};

/** Waits for the public answer to settle: the API may serve a cached copy for a moment. */
async function publicJson<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(`/api/v1${path}`);
  expect(response.status(), `${path} answered ${response.status()}`).toBe(200);
  return ((await response.json()) as { data: T }).data;
}

/**
 * A-129: what follows a save reaches the public answers after the save's response (within about
 * 10 s through the worker), so a read right after a save asks again for up to 15 s.
 */
async function settled<T>(
  request: APIRequestContext,
  path: string,
  ready: (answer: T) => boolean,
  message: string,
): Promise<T> {
  let answer: T | undefined;
  await expect
    .poll(
      async () => {
        answer = await publicJson<T>(request, path);
        return ready(answer);
      },
      { timeout: 15_000, message },
    )
    .toBe(true);
  return answer!;
}

async function publicStatus(request: APIRequestContext, path: string): Promise<number> {
  return (await request.get(`/api/v1${path}`)).status();
}

/**
 * Runs even when a test above stops half-way. A published E2E product left behind would stay on
 * the storefront and would also change the seeded low-stock count other specs assert.
 */
test.afterAll(async ({ browser }, testInfo) => {
  const context = await browser.newContext(testInfo.project.use);
  const page = await context.newPage();
  await signInAsSuperAdmin(page);
  const csrf = (await context.cookies()).find((cookie) => cookie.name === 'cw_adm_csrf');
  const headers = { 'x-csrf-token': decodeURIComponent(csrf!.value) };
  // This run's product by its id first: the search below can miss a product made a moment ago,
  // and one left published stays on the storefront and in the low-stock count.
  const ids = new Set(state.id ? [state.id] : []);
  const list = await page.request.get(
    `/api/v1/admin/catalog/products?limit=100&q=${encodeURIComponent('E2E-SF')}`,
  );
  if (list.ok()) {
    // The list's rows are `data` itself (its paging is in `meta`).
    const body = (await list.json()) as { data?: { id: string; sku: string }[] };
    for (const product of (body.data ?? []).filter((p) => p.sku.startsWith('E2E-SF-'))) {
      ids.add(product.id);
    }
  }
  for (const id of ids) {
    await page.request.delete(`/api/v1/admin/catalog/products/${id}`, { headers });
  }
  await context.close();
});

test('a product published in the admin is served to the storefront with its own content', async ({
  page,
  request,
}) => {
  await signInAsSuperAdmin(page);
  state.id = await createDraft(page, NAME, SKU);
  state.slug = await page.getByLabel('URL slug').inputValue();
  expect(state.slug, 'the admin derives a slug from the name').toBeTruthy();

  // Draft products are not public.
  expect(await publicStatus(request, `/catalog/products/${state.slug}`)).toBe(404);

  await page.getByLabel('Subtitle').fill('Sheesham frame, storefront check');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(toast(page, 'Product details saved')).toBeVisible();

  const workbench = page.getByRole('complementary', { name: 'Product workbench' });
  await workbench.getByRole('link', { name: /^Go to Pricing\s*: Assign a tax class/ }).click();
  await page.getByLabel('Tax class').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(toast(page, SAVED_SOON)).toBeVisible();

  await workbench
    .getByRole('link', { name: /^Go to Variants\s*: Add at least one variant/ })
    .click();
  await page.getByRole('button', { name: 'Generate combinations' }).click();
  const matrix = page.getByRole('dialog', { name: 'Generate combinations' });
  await matrix.getByRole('checkbox', { name: 'Charcoal', exact: true }).check();
  await matrix.getByRole('button', { name: 'Preview combinations' }).click();
  await matrix.getByRole('button', { name: 'Create 1 variant', exact: true }).click();
  await expect(toast(page, '1 variant created')).toBeVisible();

  await workbench.getByRole('link', { name: /^Go to Media\s*: Set a primary image/ }).click();
  await page.getByLabel('Upload images').setInputFiles(
    ['sf1', 'sf2'].map((label) => ({
      name: `e2e-${RUN}-${label}.png`,
      mimeType: 'image/png',
      buffer: uniquePng(),
    })),
  );
  const uploads = page.getByRole('region', { name: 'Uploads' });
  await expect(uploads.getByText(JOINS)).toHaveCount(2, { timeout: 60_000 });
  // UX-49 (L1): the gallery takes both uploads on Save.
  await page.getByRole('button', { name: 'Save gallery' }).click();
  await expect(toast(page, 'Gallery saved')).toBeVisible();

  await expect(workbench.getByRole('link', { name: /^Go to \w+\s*: / })).toHaveCount(0);
  await workbench.getByRole('button', { name: 'Publish now' }).click();
  await expect(toast(page, 'Product published')).toBeVisible();

  const detail = await settled<{ name: string; sku: string; subtitle: string | null }>(
    request,
    `/catalog/products/${state.slug}`,
    (product) => product.name === NAME,
    'the published product is not on the storefront',
  );
  expect(detail.name).toBe(NAME);
  expect(detail.sku).toBe(SKU);
  expect(detail.subtitle).toBe('Sheesham frame, storefront check');

  const gallery = await settled<{ items: { url: string; role: string }[] }>(
    request,
    `/catalog/products/${state.slug}/gallery`,
    (answer) => answer.items.length === 2,
    'both uploaded images reach the storefront gallery',
  );
  expect(gallery.items.length, 'both uploaded images reach the storefront gallery').toBe(2);
  expect(gallery.items.filter((image) => image.role === 'PRIMARY')).toHaveLength(1);
  for (const image of gallery.items) expect(image.url).toMatch(/^https?:\/\//);

  // The price comes from the pricing engine; the test only records what the API answers.
  const price = await settled<{ lines: { unitPricePaise: number }[] }>(
    request,
    `/catalog/products/${state.slug}/price`,
    (answer) => (answer.lines[0]?.unitPricePaise ?? 0) > 0,
    'the storefront has no price for the product',
  );
  expect(price.lines[0]!.unitPricePaise).toBeGreaterThan(0);
});

test('an edit saved in the admin reaches the storefront', async ({ page, request }) => {
  await signInAsSuperAdmin(page);
  await page.goto(`/catalog/products/edit?id=${state.id}`);
  const subtitle = `Edited for the storefront ${Date.now()}`;
  await page.getByLabel('Subtitle').fill(subtitle);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(toast(page, 'Product details saved')).toBeVisible();

  await expect
    .poll(
      async () =>
        (await publicJson<{ subtitle: string | null }>(request, `/catalog/products/${state.slug}`))
          .subtitle,
      { timeout: 15_000, message: 'the storefront still serves the old subtitle' },
    )
    .toBe(subtitle);
});

test('the gallery order and primary image chosen in the admin are the storefront order', async ({
  page,
  request,
}) => {
  await signInAsSuperAdmin(page);
  await page.goto(`/catalog/products/edit?id=${state.id}&tab=media`);
  await expect(page.getByRole('heading', { name: 'Media & Gallery' })).toBeVisible();
  const gallery = page.getByRole('list', { name: 'Product images in display order' });
  const cards = gallery.getByRole('listitem');
  await expect(cards).toHaveCount(2);

  const before = await publicJson<{ items: { mediaId: string; role: string }[] }>(
    request,
    `/catalog/products/${state.slug}/gallery`,
  );
  const second = before.items[1]!.mediaId;
  await gallery.getByRole('button', { name: 'Make primary (image 2)' }).click();
  await expect(page.getByText(/unsaved gallery change/)).toBeVisible();
  await page.getByRole('button', { name: 'Save gallery' }).click();
  await expect(toast(page, 'Gallery saved')).toBeVisible();
  await expect(cards.nth(1).getByText('Primary', { exact: true })).toBeVisible();

  await expect
    .poll(
      async () =>
        (
          await publicJson<{ items: { mediaId: string; role: string }[] }>(
            request,
            `/catalog/products/${state.slug}/gallery`,
          )
        ).items.find((image) => image.role === 'PRIMARY')?.mediaId,
      { timeout: 15_000, message: 'the storefront still shows the old primary image' },
    )
    .toBe(second);
});

test('merchandising set in the admin decides what the storefront features', async ({
  page,
  request,
}) => {
  await signInAsSuperAdmin(page);
  await page.goto(`/catalog/products/edit?id=${state.id}&tab=merchandising`);
  const featured = page.getByLabel('Featured', { exact: true });
  await featured.check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(toast(page, 'Merchandising saved')).toBeVisible();

  await expect
    .poll(
      async () =>
        (await publicJson<{ slug: string }[]>(request, '/catalog/featured?limit=50')).map(
          (p) => p.slug,
        ),
      { timeout: 15_000, message: 'the storefront does not feature the product yet' },
    )
    .toContain(state.slug!);

  await page.getByLabel('Featured', { exact: true }).uncheck();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(toast(page, 'Merchandising saved')).toBeVisible();
  await expect
    .poll(async () =>
      (await publicJson<{ slug: string }[]>(request, '/catalog/featured?limit=50')).map(
        (p) => p.slug,
      ),
    )
    .not.toContain(state.slug!);
});

test('a price rule created in the admin changes the price the storefront quotes', async ({
  page,
  request,
}) => {
  await signInAsSuperAdmin(page);
  const quoted = async () =>
    (
      await publicJson<{ lines: { unitPricePaise: number }[] }>(
        request,
        `/catalog/products/${state.slug}/price`,
      )
    ).lines[0]!.unitPricePaise;
  const before = await quoted();

  const name = `E2E Storefront rule ${RUN}`;
  await page.goto(`/pricing/price-rules?productId=${state.id}`);
  await page.getByRole('button', { name: 'New price rule' }).click();
  const dialog = page.getByRole('dialog', { name: 'New price rule' });
  await dialog.getByLabel(/^Name/).fill(name);
  // UX-68: the product by its name and SKU.
  await expect(dialog.getByText(`Product: ${NAME} (${SKU})`)).toBeVisible();
  await dialog.getByLabel(/^Percent/).fill('10');
  await dialog.getByRole('button', { name: 'Create rule' }).click();
  await expect(toast(page, SAVED_SOON)).toBeVisible();

  // The engine decides the number; the test only requires that the public answer moved.
  await expect
    .poll(quoted, { timeout: 15_000, message: 'the storefront price ignored the new rule' })
    .not.toBe(before);

  const row = page.getByRole('row', { name: new RegExp(name) });
  await row.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete rule' }).click();
  await expect(toast(page, 'Price rule deleted')).toBeVisible();

  await expect.poll(quoted, { timeout: 15_000 }).toBe(before);
});

test('unpublishing in the admin takes the product off the storefront, and cleans up', async ({
  page,
  request,
}) => {
  await signInAsSuperAdmin(page);
  await page.goto(`/catalog/products/edit?id=${state.id}&tab=publishing`);
  await page
    .getByRole('region', { name: 'Take it off the storefront' })
    .getByRole('button', { name: 'Unpublish' })
    .click();
  await expect(toast(page, 'Product unpublished')).toBeVisible();

  await expect
    .poll(() => publicStatus(request, `/catalog/products/${state.slug}`), {
      timeout: 15_000,
      message: 'the storefront still serves the unpublished product',
    })
    .toBe(404);

  await trashProduct(page, state.id!);
  expect(await publicStatus(request, `/catalog/products/${state.slug}`)).toBe(404);
});

test('a category created in the admin joins the storefront tree with its banner, and leaves it when switched off', async ({
  page,
  request,
}) => {
  await signInAsSuperAdmin(page);
  const name = `E2E Sync Category ${RUN}`;
  const slugs = async () =>
    (await publicJson<{ slug: string }[]>(request, '/catalog/categories/tree')).map((c) => c.slug);

  await page.goto('/catalog/categories');
  await page.getByRole('button', { name: 'New category' }).click();
  const create = page.getByRole('dialog', { name: 'New category' });
  await create.getByLabel('Name').fill(name);
  await create.getByRole('button', { name: 'Create category' }).click();
  await expect(toast(page, 'Category created')).toBeVisible();

  const editor = page.getByRole('dialog', { name });
  const slug = await editor.getByLabel(/^URL slug/).inputValue();
  expect(slug).toBeTruthy();
  await expect.poll(slugs, { timeout: 15_000 }).toContain(slug);

  // A banner uploaded from the category editor is the banner the storefront serves.
  await editor.getByLabel('Upload banner', { exact: true }).setInputFiles({
    name: `e2e-${RUN}-category-banner.png`,
    mimeType: 'image/png',
    buffer: uniquePng(),
  });
  await expect(editor.getByText(`e2e-${RUN}-category-banner.png`)).toBeVisible({
    timeout: 30_000,
  });
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect(toast(page, SAVED_SOON)).toBeVisible();
  const category = () =>
    publicJson<{ bannerMediaId: string | null; bannerMedia: { url: string } | null }>(
      request,
      `/catalog/categories/${slug}`,
    );
  // A-129: the storefront hears of a category change within a few seconds.
  await expect
    .poll(async () => (await category()).bannerMediaId, {
      timeout: 15_000,
      message: 'the storefront category has no banner',
    })
    .toBeTruthy();
  const banner = await category();
  expect(banner.bannerMedia?.url).toMatch(/^https?:\/\//);
  expect((await request.get(banner.bannerMedia!.url)).status()).toBe(200);

  await editor.getByLabel('Active', { exact: true }).uncheck();
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect(toast(page, SAVED_SOON)).toBeVisible();
  await expect
    .poll(slugs, { timeout: 15_000, message: 'an inactive category is still on the storefront' })
    .not.toContain(slug);

  await page.keyboard.press('Escape');
  await page.getByLabel('Find a category').fill(RUN);
  const tree = page.getByRole('region', { name: 'Category tree' });
  await tree.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: /^Delete(…|\.\.\.)?$/ }).click();
  const remove = page.getByRole('dialog', { name: `Delete ${name}?` });
  await remove.getByLabel(`Type ${name} to confirm`).fill(name);
  await remove.getByRole('button', { name: 'Delete category' }).click();
  await expect(toast(page, `${name} deleted`)).toBeVisible();
});

test('a collection curated in the admin is the collection the storefront lists, in its order', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(600_000);
  await signInAsSuperAdmin(page);
  const name = `E2E Sync Collection ${RUN}`;
  await page.goto('/catalog/collections/new');
  await page.getByLabel(/^Name/).fill(name);
  await page.getByLabel('How products are chosen').selectOption('MANUAL');
  await page.getByRole('button', { name: 'Create collection' }).click();
  await expect(toast(page, 'Collection created')).toBeVisible();
  await expect(page).toHaveURL(/tab=products/);

  const members = page.getByRole('region', { name: /^Products/ });
  const list = page.getByRole('list', { name: 'Products in this collection' });
  for (const term of ['Trikon', 'Amber']) {
    await members.getByLabel('Add a product').fill(term);
    await members
      .getByRole('button', { name: /^.+ Add / })
      .first()
      .click();
  }
  // UX-49 (L1): the two additions are one draft until Save.
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await page.getByRole('button', { name: 'Save products' }).click();
  await expect(toast(page, 'Collection products saved')).toBeVisible();

  const all = await settled<{ slug: string; name: string; productCount: number }[]>(
    request,
    '/catalog/collections',
    (collections) => collections.find((c) => c.name === name)?.productCount === 2,
    'the new collection is not on the storefront with its two products',
  );
  const mine = all.find((c) => c.name === name);
  expect(mine, 'the new collection is not on the storefront').toBeDefined();
  expect(mine!.productCount).toBe(2);

  const detail = await settled<{ products: { items: { name: string }[] } }>(
    request,
    `/catalog/collections/${mine!.slug}`,
    (collection) => collection.products.items.length === 2,
    'the collection page does not list its two products',
  );
  const shown = detail.products.items.map((p) => p.name);
  expect(shown.some((n) => n.includes('Trikon'))).toBe(true);
  expect(shown.some((n) => n.includes('Amber'))).toBe(true);

  // ADM-25: the order set in the admin is the order the storefront lists, by drag and by button.
  const publicOrder = async () =>
    (
      await publicJson<{ products: { items: { name: string }[] } }>(
        request,
        `/catalog/collections/${mine!.slug}`,
      )
    ).products.items.map((p) => p.name);
  const adminOrder = async () =>
    (await list.getByRole('listitem').allInnerTexts()).map(
      (text) => shown.find((product) => text.includes(product)) ?? text,
    );
  expect(await adminOrder()).toEqual(shown);
  const reversed = [...shown].reverse();
  const saveOrder = async () => {
    await page.getByRole('button', { name: 'Save products' }).click();
    await expect(page.getByText('1 unsaved change')).toBeHidden();
  };

  await page.getByTestId('drag-handle-2').dragTo(list.getByRole('listitem').first());
  await expect.poll(adminOrder).toEqual(reversed);
  await saveOrder();
  await expect(toast(page, 'Collection products saved')).toBeVisible();
  const draggedAt = Date.now();
  await expect
    .poll(publicOrder, {
      timeout: API_FRESHNESS,
      message: 'the public collection does not follow the drag',
    })
    .toEqual(reversed);
  const dragSeconds = since(draggedAt);

  let storefront = 'storefront not running';
  if (await storefrontAnswers(request)) {
    const shop = await page.context().newPage();
    await expect
      .poll(
        async () => {
          await shop.goto(`${STOREFRONT}/collections/${mine!.slug}`, { timeout: 60_000 });
          const text = await shop.locator('main').innerText();
          const [first, second] = reversed.map((product) => text.indexOf(product));
          return first! >= 0 && first! < second!;
        },
        {
          timeout: STOREFRONT_FRESHNESS,
          message: 'the storefront collection page does not show the new order',
        },
      )
      .toBe(true);
    storefront = `storefront page in the new order ${since(draggedAt)} s after the save`;
    await shop.close();
  }

  await page.getByRole('button', { name: `Move ${reversed[0]} down` }).click();
  await expect.poll(adminOrder).toEqual(shown);
  await saveOrder();
  const movedAt = Date.now();
  await expect
    .poll(publicOrder, {
      timeout: API_FRESHNESS,
      message: 'the public collection does not follow the move',
    })
    .toEqual(shown);
  testInfo.annotations.push({
    type: 'proof',
    description: `ADM-25: the public order followed a drag in ${dragSeconds} s and a move in ${since(movedAt)} s; ${storefront}`,
  });

  const workbench = page.getByRole('complementary', { name: 'Collection workbench' });
  await workbench.getByRole('button', { name: /^Delete/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete collection' }).click();
  await expect(toast(page, 'Collection deleted')).toBeVisible();
  await expect
    .poll(
      async () =>
        (await publicJson<{ name: string }[]>(request, '/catalog/collections')).some(
          (c) => c.name === name,
        ),
      { timeout: 15_000 },
    )
    .toBe(false);
});
