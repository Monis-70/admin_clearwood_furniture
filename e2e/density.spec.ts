import type { Page } from '@playwright/test';

import { expect, signIn, superAdmin, test, type FakeApi } from './fake-api';
import { NOW } from './fixtures/kit';

/** The controls of the component layer (src/components/ui), wherever a screen uses them. */
const CONTROLS = [
  '[data-slot="button"]',
  '[data-slot="input"]',
  '[data-slot="native-select"]',
  '[data-slot="select-trigger"]',
  '[data-slot="tabs-trigger"]',
  '[role="tab"]',
].join(', ');

const SCREENS = [
  '/catalog/products',
  '/catalog/products/edit?id=prd_1',
  '/catalog/collections/edit?id=col_1',
  '/orders/view?id=ord_1',
  '/content/pages/edit?id=pg_1',
];

/** Every visible control shorter than `min` px, named, so a failure says which. */
function controlsBelow(page: Page, min: number) {
  return page.evaluate(
    ({ selector, min }) =>
      [...document.querySelectorAll<HTMLElement>(selector)]
        .filter((element) => {
          const box = element.getBoundingClientRect();
          return (
            box.width > 0 &&
            box.height > 0 &&
            getComputedStyle(element).visibility !== 'hidden' &&
            !element.closest('[aria-hidden="true"], .sr-only')
          );
        })
        .filter((element) => element.getBoundingClientRect().height < min - 0.5)
        .map(
          (element) =>
            `${element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 40)} (${Math.round(element.getBoundingClientRect().height)} px)`,
        ),
    { selector: CONTROLS, min },
  );
}

async function signedIn(page: Page, api: FakeApi) {
  const admin = superAdmin();
  api.accounts = [admin];
  await page.clock.setFixedTime(NOW);
  await page.goto('/login');
  await signIn(page, admin.email, admin.password);
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

test.describe('control density (UX-85, L8)', () => {
  test('below 1024 px every control is at least 44 px, and so is a table checkbox @mobile', async ({
    page,
    api,
  }) => {
    await signedIn(page, api);
    for (const route of SCREENS) {
      await page.goto(route);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await controlsBelow(page, 44), route).toEqual([]);
    }

    await page.goto('/catalog/products');
    const select = page.getByRole('checkbox', { name: /^Select / }).first();
    await expect(select).toBeVisible();
    const area = await select.evaluate((input) => {
      const touch = getComputedStyle(input.parentElement!, '::after');
      return { width: touch.width, height: touch.height };
    });
    expect(area).toEqual({ width: '44px', height: '44px' });
  });

  test('wide screens keep their density', async ({ page, api }) => {
    await signedIn(page, api);
    await page.goto('/catalog/products');
    const create = page.getByRole('link', { name: 'New product' }).first();
    await expect(create).toBeVisible();
    expect((await create.boundingBox())!.height).toBe(36);
    const search = page.getByRole('searchbox').first();
    expect((await search.boundingBox())!.height).toBe(36);
  });
});
