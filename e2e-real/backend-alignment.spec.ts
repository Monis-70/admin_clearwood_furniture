import { expect, test, type Page } from '@playwright/test';

import { SOFAS, apiData, createDraft, csrfHeader, toast } from './catalog-helpers';
import { RUN, expectAccessible, signInAsSuperAdmin, trackApi } from './stack';

/*
 * The admin against the backend behaviour of e37609f: specifications limited to the attributes the
 * primary category resolves (422 INVALID_CATEGORY_ATTRIBUTES otherwise), selling-point lines saved
 * as a list, and tel:/mailto: links in navigation. Every record created here carries the run label
 * and is removed again; the selling-point lines are put back as they were.
 */
test.describe.configure({ mode: 'serial' });

const ATTRIBUTE = `E2E Finish ${RUN}`;
const SKU = `E2E-SPEC-${RUN.toUpperCase()}`;
const MENU_ITEM = `E2E Call ${RUN}`;
const state: {
  attributeId?: string;
  productId?: string;
  uspLines?: string[];
  menuItemId?: string;
} = {};

function noServerErrors(calls: { method: string; path: string; status: number }[]) {
  const failed = calls.filter((c) => c.status >= 500);
  expect(failed, JSON.stringify(failed)).toEqual([]);
}

async function send(page: Page, method: 'POST' | 'PUT' | 'DELETE', path: string, data?: unknown) {
  const response = await page.request.fetch(`/api/v1/admin${path}`, {
    method,
    headers: await csrfHeader(page),
    ...(data === undefined ? {} : { data }),
  });
  expect(response.status(), `${method} ${path} answered ${response.status()}`).toBeLessThan(300);
  return ((await response.json().catch(() => ({}))) as { data?: { id?: string } }).data;
}

/** Runs even when a test stops half-way: nothing labelled with this run may stay behind. */
test.afterAll(async ({ browser }, testInfo) => {
  const context = await browser.newContext(testInfo.project.use);
  const page = await context.newPage();
  await signInAsSuperAdmin(page);
  const headers = await csrfHeader(page);
  if (state.productId) {
    await page.request.delete(`/api/v1/admin/catalog/products/${state.productId}`, { headers });
  }
  if (state.attributeId) {
    await page.request.delete(
      `/api/v1/admin/catalog/categories/${SOFAS}/attributes/${state.attributeId}`,
      { headers },
    );
    await page.request.delete(`/api/v1/admin/catalog/attributes/${state.attributeId}`, {
      headers,
    });
  }
  if (state.uspLines) {
    await page.request.put('/api/v1/admin/content/settings', {
      headers,
      data: { 'site.usp_lines': state.uspLines },
    });
  }
  if (state.menuItemId) {
    await page.request.delete(`/api/v1/admin/navigation/items/${state.menuItemId}`, { headers });
  }
  await context.close();
});

test('specifications: only resolved attributes, and a refused save is explained in place', async ({
  page,
}) => {
  const calls = trackApi(page);
  await signInAsSuperAdmin(page);
  const attribute = await send(page, 'POST', '/catalog/attributes', {
    code: `E2E_FINISH_${RUN.toUpperCase()}`,
    name: ATTRIBUTE,
    inputType: 'TEXT',
    isFilterable: false,
  });
  state.attributeId = attribute!.id!;
  await send(page, 'POST', `/catalog/categories/${SOFAS}/attributes`, {
    attributeId: state.attributeId,
  });
  state.productId = await createDraft(page, `E2E Spec ${RUN}`, SKU);

  await page.goto(`/catalog/products/edit?id=${state.productId}&tab=specifications`);
  const field = page.getByLabel(new RegExp(`^${ATTRIBUTE}`));
  await expect(field).toBeVisible();
  const resolved = await apiData<{ id: string }[]>(
    page,
    `/admin/catalog/categories/${SOFAS}/attributes/resolved`,
  );
  expect(resolved.map((row) => row.id)).toContain(state.attributeId);
  await expectAccessible(page);
  await field.fill('Matte walnut');
  await page.getByRole('button', { name: 'Save specifications' }).click();
  await expect(toast(page, 'Specifications saved')).toBeVisible();

  // Another admin unlinks the attribute while this form is open.
  await send(page, 'DELETE', `/catalog/categories/${SOFAS}/attributes/${state.attributeId}`);
  await field.fill('Matte oak');
  await page.getByRole('button', { name: 'Save specifications' }).click();

  const alert = page.getByRole('alert').filter({ hasText: 'Not allowed in this category' });
  await expect(alert).toContainText(`"${ATTRIBUTE}"`);
  await expect(alert).toContainText('"Sofas"');
  const box = page.getByText('Not used by Sofas').locator('..');
  await expect(box).toContainText('Matte oak');
  await expect(box.getByText('Refused', { exact: true })).toBeVisible();
  await expect(page.getByLabel(new RegExp(`^${ATTRIBUTE}`))).toHaveCount(0);

  // The stored value is listed, never dropped, until the admin removes it.
  await page.reload();
  await expect(box).toContainText('Matte walnut');
  await expect(page.getByText('All changes saved')).toBeVisible();
  await box.getByRole('button', { name: `Remove ${ATTRIBUTE}` }).click();
  await page.getByRole('button', { name: 'Save specifications' }).click();
  await expect(toast(page, 'Specifications saved')).toBeVisible();
  await expect(page.getByText('Not used by Sofas')).toHaveCount(0);
  const product = await apiData<{ attributeValues: { attributeId: string }[] }>(
    page,
    `/admin/catalog/products/${state.productId}`,
  );
  expect(product.attributeValues.map((v) => v.attributeId)).not.toContain(state.attributeId);
  noServerErrors(calls);
});

test('site settings: selling-point lines saved as a list reach the public settings', async ({
  page,
  request,
}) => {
  const calls = trackApi(page);
  await signInAsSuperAdmin(page);
  const settings = await apiData<Record<string, unknown>>(page, '/admin/content/settings');
  const original = settings['site.usp_lines'];
  expect(Array.isArray(original), 'site.usp_lines is seeded as a list').toBe(true);
  state.uspLines = original as string[];

  await page.goto('/content/site-settings');
  const list = page.getByRole('list', { name: 'Selling-point lines' });
  await expect(list).toBeVisible();
  const line = (n: number) => list.getByRole('textbox', { name: `Line ${n}`, exact: true });
  await page.getByRole('button', { name: 'Add line' }).click();
  const added = line(state.uspLines.length + 1);
  await added.fill(`  E2E line ${RUN}  `);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Save lines' }).click();
  await expect(toast(page, 'Selling-point lines saved')).toBeVisible();

  // Anonymous, like the storefront.
  const response = await request.get('/api/v1/settings/public');
  expect(response.status()).toBe(200);
  const published = ((await response.json()) as { data: Record<string, unknown> }).data;
  expect(published['site.usp_lines']).toEqual([...state.uspLines, `E2E line ${RUN}`]);

  await page.reload();
  await expect(line(state.uspLines.length + 1)).toHaveValue(`E2E line ${RUN}`);
  noServerErrors(calls);
});

test('navigation: a tel: link is saved on a menu item and never opens a new tab', async ({
  page,
  request,
}) => {
  const calls = trackApi(page);
  await signInAsSuperAdmin(page);
  const menus = await apiData<{ key: string; isActive: boolean }[]>(page, '/admin/navigation');
  const menu = menus.find((m) => m.isActive) ?? menus[0]!;

  await page.goto(`/content/navigation?menu=${encodeURIComponent(menu.key)}`);
  await expect(
    page.getByText('Saved changes show on the storefront within seconds (at most a few minutes).', {
      exact: false,
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Add item' }).click();
  const dialog = page.getByRole('dialog', { name: 'New menu item' });
  await dialog.getByLabel(/^Label/).fill(MENU_ITEM);
  await dialog.getByLabel('Opens').selectOption('URL');
  await dialog.getByLabel(/^Link/).fill('tel:+919845011223');
  await expect(dialog.getByLabel('Open in a new tab')).toBeDisabled();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Add item' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(MENU_ITEM)).toBeVisible();

  const saved = await apiData<{
    items: { id: string; label: string; url: string | null; openInNewTab: boolean }[];
  }>(page, `/admin/navigation/${menu.key}`);
  const item = saved.items.find((i) => i.label === MENU_ITEM)!;
  state.menuItemId = item.id;
  expect(item).toMatchObject({ url: 'tel:+919845011223', openInNewTab: false });

  if (menu.isActive) {
    const response = await request.get(`/api/v1/navigation/${menu.key}`);
    expect(response.status()).toBe(200);
    expect(JSON.stringify(await response.json())).toContain('"url":"tel:+919845011223"');
  }
  noServerErrors(calls);
});
