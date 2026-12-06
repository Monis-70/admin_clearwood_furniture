import { expect, test, type Page } from '@playwright/test';

import { SOFAS, apiData, createDraft, csrfHeader, toast } from './catalog-helpers';
import { RUN, expectAccessible, signInAsSuperAdmin, trackApi } from './stack';

/*
 * The admin against the backend behaviour of e37609f and 524633b: specifications limited to the
 * attributes the primary category resolves (a NEW value for any other is a 422
 * INVALID_CATEGORY_ATTRIBUTES; a value the product already holds stays editable after its attribute
 * is unlinked), selling-point lines saved as a list, and tel:/mailto: links in navigation. Every
 * record created here carries the run label and is removed again; the selling-point lines are put
 * back as they were.
 */
test.describe.configure({ mode: 'serial' });

const ATTRIBUTE = `E2E Finish ${RUN}`;
const STRANGER = `E2E Stain ${RUN}`;
const SKU = `E2E-SPEC-${RUN.toUpperCase()}`;
const MENU_ITEM = `E2E Call ${RUN}`;
const state: {
  attributeId?: string;
  strangerId?: string;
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
  for (const attributeId of [state.attributeId, state.strangerId]) {
    if (!attributeId) continue;
    await page.request.delete(
      `/api/v1/admin/catalog/categories/${SOFAS}/attributes/${attributeId}`,
      { headers },
    );
    await page.request.delete(`/api/v1/admin/catalog/attributes/${attributeId}`, { headers });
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

test('specifications: a stored value stays editable once unlinked; a new one is refused in place', async ({
  page,
}) => {
  const calls = trackApi(page);
  await signInAsSuperAdmin(page);
  const created = async (name: string, code: string) =>
    (await send(page, 'POST', '/catalog/attributes', {
      code,
      name,
      inputType: 'TEXT',
      isFilterable: false,
    }))!.id!;
  state.attributeId = await created(ATTRIBUTE, `E2E_FINISH_${RUN.toUpperCase()}`);
  state.strangerId = await created(STRANGER, `E2E_STAIN_${RUN.toUpperCase()}`);
  for (const attributeId of [state.attributeId, state.strangerId]) {
    await send(page, 'POST', `/catalog/categories/${SOFAS}/attributes`, { attributeId });
  }
  state.productId = await createDraft(page, `E2E Spec ${RUN}`, SKU);
  const stored = async () =>
    (
      await apiData<{ attributeValues: { attributeId: string; valueText: string | null }[] }>(
        page,
        `/admin/catalog/products/${state.productId}`,
      )
    ).attributeValues;

  await page.goto(`/catalog/products/edit?id=${state.productId}&tab=specifications`);
  const field = page.getByLabel(new RegExp(`^${ATTRIBUTE}`));
  const strangerField = page.getByLabel(new RegExp(`^${STRANGER}`));
  await expect(field).toBeVisible();
  await expect(strangerField).toBeVisible();
  const resolved = await apiData<{ id: string }[]>(
    page,
    `/admin/catalog/categories/${SOFAS}/attributes/resolved`,
  );
  expect(resolved.map((row) => row.id)).toEqual(
    expect.arrayContaining([state.attributeId, state.strangerId]),
  );
  await expectAccessible(page);
  await field.fill('Matte walnut');
  await page.getByRole('button', { name: 'Save specifications' }).click();
  await expect(toast(page, 'Specifications saved')).toBeVisible();

  // Another admin unlinks the attribute while this form is open. The value the product already
  // holds stays editable (backend 524633b): editing it saves.
  await send(page, 'DELETE', `/catalog/categories/${SOFAS}/attributes/${state.attributeId}`);
  await field.fill('Matte oak');
  await page.getByRole('button', { name: 'Save specifications' }).click();
  await expect
    .poll(async () => (await stored()).find((v) => v.attributeId === state.attributeId)?.valueText)
    .toBe('Matte oak');
  const refusal = page.getByRole('alert').filter({ hasText: 'Not allowed in this category' });
  await expect(refusal).toHaveCount(0);

  // A NEW value for an attribute the category no longer resolves is refused, named in place.
  await send(page, 'DELETE', `/catalog/categories/${SOFAS}/attributes/${state.strangerId}`);
  await strangerField.fill('Walnut stain');
  await page.getByRole('button', { name: 'Save specifications' }).click();

  await expect(refusal).toContainText(`"${STRANGER}"`);
  await expect(refusal).toContainText('"Sofas"');
  await expect(refusal).not.toContainText(`"${ATTRIBUTE}"`);
  const box = page.getByText('Not used by Sofas').locator('..');
  await expect(box).toContainText('Walnut stain');
  await expect(box).toContainText('Matte oak');
  await expect(box.getByText('Refused', { exact: true })).toHaveCount(1);
  await expect(page.getByLabel(new RegExp(`^${STRANGER}`))).toHaveCount(0);
  expect((await stored()).map((v) => v.attributeId)).not.toContain(state.strangerId);

  // The stored value is listed, never dropped, until the admin removes it; the refused one is gone.
  await page.reload();
  await expect(box).toContainText('Matte oak');
  await expect(box).not.toContainText('Walnut stain');
  await expect(page.getByText('All changes saved')).toBeVisible();
  await box.getByRole('button', { name: `Remove ${ATTRIBUTE}` }).click();
  await page.getByRole('button', { name: 'Save specifications' }).click();
  await expect(toast(page, 'Specifications saved')).toBeVisible();
  await expect(page.getByText('Not used by Sofas')).toHaveCount(0);
  const kept = (await stored()).map((v) => v.attributeId);
  expect(kept).not.toContain(state.attributeId);
  expect(kept).not.toContain(state.strangerId);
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
