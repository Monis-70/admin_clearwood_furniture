import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { expect, settle, signIn, superAdmin, test, type FakeAccount } from './fake-api';
import { NOW } from './fixtures/kit';
import { SCREENS } from './screens';
import { waitForScreen } from './ux-probe';

/*
 * The every-screen sweep (Pass 4, U4): each screen of screens.ts (55 routes and the order's
 * Payments tab), on the fake API's fixture world, renders without a console error or a failed
 * request, passes axe (WCAG 2.2 AA tags, colour contrast included) on desktop and on a phone, has
 * its own title and exactly one h1, never scrolls sideways at the narrow widths operators use (375,
 * 412, 768 and 820 px), and keeps the shell's controls at a 44 px touch target on a phone.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NARROW = [375, 412, 768, 820];

async function axeViolations(page: Page): Promise<string[]> {
  await settle(page);
  const result = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return result.violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`,
  );
}

async function sidewaysScroll(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

/** The shell's controls (the banner landmark) under 44 px, the touch target on a phone. */
async function smallShellTargets(page: Page): Promise<string[]> {
  return page
    .getByRole('banner')
    .locator('button, a')
    .evaluateAll((elements) =>
      elements
        .map((el) => ({ el, box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && (box.width < 44 || box.height < 44))
        .map(
          ({ el, box }) =>
            `${el.getAttribute('aria-label') ?? el.textContent?.trim()} ${Math.round(box.width)}×${Math.round(box.height)}`,
        ),
    );
}

async function signInAs(page: Page, account: FakeAccount) {
  await page.goto('/login');
  await signIn(page, account.email, account.password);
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

/**
 * A8: the same-origin assets a browser fetches on its own, outside the page's own requests: the
 * icons and manifest the head links, or /favicon.ico when it links no icon. Headless Chromium asks
 * for none of them, which is how pass 5's missing favicon surfaced only under Edge. Each must
 * answer; a 404 fails the screen like any other.
 */
async function missingAssets(page: Page): Promise<string[]> {
  const origin = new URL(page.url()).origin;
  const links = await page.locator('head link[href]').evaluateAll((elements) =>
    elements.map((el) => ({
      rel: el.getAttribute('rel') ?? '',
      href: (el as HTMLLinkElement).href,
    })),
  );
  const icons = links.filter((link) => /\b(icon|manifest)\b/.test(link.rel)).map((l) => l.href);
  const wanted = icons.some((href) => /icon/.test(href))
    ? icons
    : [...icons, `${origin}/favicon.ico`];
  const missing: string[] = [];
  for (const href of wanted) {
    const url = new URL(href);
    if (url.origin !== origin) continue;
    const status = (await page.request.get(href)).status();
    if (status === 404) missing.push(`404 ${url.pathname} (fetched by the browser itself)`);
  }
  return missing;
}

test.describe('every screen (Pass 4 sweep)', () => {
  for (const screen of SCREENS) {
    test(`${screen.group} › ${screen.label} (${screen.route})`, async ({ page, api }) => {
      // Three axe audits and four widths per screen: allow for a busy machine.
      test.slow();
      const admin = superAdmin();
      const temporary = superAdmin({
        email: 'rahul.khanna@clearwood.test',
        name: 'Rahul Khanna',
        mustChangePassword: true,
      });
      api.accounts = [admin, temporary];
      const problems: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console: ${message.text().slice(0, 160)}`);
      });
      page.on('pageerror', (error) => problems.push(`page error: ${error.message.slice(0, 160)}`));
      page.on('response', (response) => {
        if (response.status() >= 400) {
          problems.push(`${response.status()} ${new URL(response.url()).pathname}`);
        }
      });

      await page.clock.setFixedTime(NOW);
      if (screen.forcedPasswordChange) await signInAs(page, temporary);
      else if (!screen.signedOut) await signInAs(page, admin);
      await page.goto(screen.route);
      expect(await waitForScreen(page), 'the screen finished loading').toBe(true);
      problems.push(...(await missingAssets(page)));

      await expect(page).toHaveTitle(/^\S.* · ClearWood Admin$/);
      await expect(page.locator('h1')).toHaveCount(1);
      expect(await axeViolations(page), 'axe at 1366 px').toEqual([]);

      for (const width of NARROW) {
        await page.setViewportSize({ width, height: 800 });
        await expect
          .poll(() => sidewaysScroll(page), { message: `sideways at ${width} px` })
          .toBe(0);
        if (width === 375) {
          expect(await axeViolations(page), 'axe at 375 px').toEqual([]);
          expect(await smallShellTargets(page), 'shell controls under 44 px').toEqual([]);
        }
      }
      expect(problems, 'console errors and failed requests').toEqual([]);
    });
  }
});

/*
 * The record sheets. SheetContent has no padding of its own (its header and footer pad
 * themselves), so a sheet that lays out its own body must pad it: the title and the form never
 * touch the sheet's edge, and the title never runs under the close button.
 */
const SHEETS = [
  { label: 'Category', route: '/catalog/categories?id=cat_sofas' },
  { label: 'Attribute', route: '/catalog/attributes?id=att_material' },
  { label: 'New attribute', route: '/catalog/attributes?id=new' },
  { label: 'Media file', route: '/media?id=med_p1_front' },
  { label: 'Customer group', route: '/pricing/customer-groups?id=cg_employees' },
  { label: 'Delivery zone', route: '/pricing/delivery?zone=zone_metro' },
  { label: 'Price list', route: '/pricing/price-lists?id=pl_trade_2026' },
  { label: 'Coupon', route: '/pricing/coupons?id=cpn_flash7dec' },
];

test.describe('record sheets (Pass 4 sweep)', () => {
  for (const sheet of SHEETS) {
    test(`${sheet.label} sheet keeps its content off the edges`, async ({ page, api }) => {
      const admin = superAdmin();
      api.accounts = [admin];
      await page.clock.setFixedTime(NOW);
      await signInAs(page, admin);
      await page.goto(sheet.route);
      const dialog = page.getByRole('dialog');
      const title = dialog.locator('[data-slot="sheet-title"]:not(.sr-only)').first();
      await expect(title).toBeVisible();
      for (const width of [1366, 375]) {
        await page.setViewportSize({ width, height: 800 });
        // Measured once the sheet has slid in, all three boxes in the same frame.
        await settle(page);
        const { sheetBox, titleBox, closeBox } = await dialog.evaluate((sheet) => {
          const box = (el: Element | null) => el!.getBoundingClientRect().toJSON() as DOMRect;
          return {
            sheetBox: box(sheet),
            titleBox: box(sheet.querySelector('[data-slot="sheet-title"]:not(.sr-only)')),
            closeBox: box(sheet.querySelector(':scope > button:last-child')),
          };
        });
        expect(titleBox.x - sheetBox.x, `left inset at ${width} px`).toBeGreaterThanOrEqual(16);
        expect(titleBox.y - sheetBox.y, `top inset at ${width} px`).toBeGreaterThanOrEqual(16);
        expect(titleBox.x + titleBox.width, `clear of Close at ${width} px`).toBeLessThanOrEqual(
          closeBox.x,
        );
      }
      expect(await axeViolations(page), 'axe with the sheet open').toEqual([]);
    });
  }
});

/*
 * A11 (pass 6): the dialogs that gained the storefront's colour presets and its block guidance.
 * Each opens from its screen and passes axe on desktop and on a phone, and nothing in it scrolls
 * sideways.
 */
const DIALOGS: { label: string; route: string; open(page: Page): Promise<unknown> }[] = [
  {
    label: 'New announcement',
    route: '/content/announcements',
    open: (page) => page.getByRole('button', { name: 'New announcement' }).first().click(),
  },
  {
    label: 'New banner',
    route: '/content/banners',
    open: (page) => page.getByRole('button', { name: 'New banner' }).first().click(),
  },
  {
    label: 'Add image with text',
    route: '/content/pages/edit?id=pg_1',
    open: async (page) => {
      await page.getByRole('button', { name: 'Add block' }).first().click();
      await page
        .getByRole('dialog', { name: 'Add a block' })
        .getByRole('button', { name: /^Image with text/ })
        .click();
    },
  },
];

test.describe('content dialogs (Pass 6 sweep)', () => {
  for (const dialog of DIALOGS) {
    test(`${dialog.label} dialog passes axe and fits a phone`, async ({ page, api }) => {
      test.slow();
      const admin = superAdmin();
      api.accounts = [admin];
      await page.clock.setFixedTime(NOW);
      await signInAs(page, admin);
      await page.goto(dialog.route);
      expect(await waitForScreen(page), 'the screen finished loading').toBe(true);
      await dialog.open(page);
      await expect(page.getByRole('dialog', { name: dialog.label })).toBeVisible();
      expect(await axeViolations(page), 'axe at 1366 px').toEqual([]);
      await page.setViewportSize({ width: 375, height: 800 });
      await expect.poll(() => sidewaysScroll(page), { message: 'sideways at 375 px' }).toBe(0);
      expect(await axeViolations(page), 'axe at 375 px').toEqual([]);
    });
  }
});
