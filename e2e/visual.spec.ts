import type { Page } from '@playwright/test';

import { expect, signIn, superAdmin, test } from './fake-api';
import { NOW } from './fixtures/kit';

/*
 * Visual baselines (Pass 4, U4): nineteen key screens on the fixture world, at a phone (390 px) and
 * a wide desktop (1440 px), with the clock frozen at the fixtures' NOW, animations off and fonts
 * loaded. A change to layout, spacing, colour or copy on these screens shows up as a diff; accept it
 * only after looking at it (`npx playwright test e2e/visual.spec.ts -g "<screen> at"
 * --update-snapshots=all`: the bare flag rewrites only failing images, so a change under the 1 %
 * tolerance would keep the old one). Pass 6
 * added the screens its Part A changed: background jobs, roles, the account's sessions (the whole
 * page), the notification log and index maintenance; A11 the announcement dialog with its colour presets and the block dialog with its guidance.
 */
const SCREENS: {
  name: string;
  route: string;
  signedOut?: boolean;
  fullPage?: boolean;
  /** Opens a dialog on the screen before the shot (A11). */
  open?(page: Page): Promise<unknown>;
}[] = [
  { name: 'login', route: '/login', signedOut: true },
  { name: 'dashboard', route: '/' },
  { name: 'orders', route: '/orders' },
  { name: 'order', route: '/orders/view?id=ord_1' },
  { name: 'order-payments', route: '/orders/view?id=ord_5&tab=payments' },
  { name: 'attention', route: '/orders/attention' },
  { name: 'payment-settings', route: '/orders/payment-settings' },
  { name: 'notifications', route: '/orders/notifications' },
  { name: 'products', route: '/catalog/products' },
  { name: 'product', route: '/catalog/products/edit?id=prd_1' },
  { name: 'customer', route: '/customers/view?id=cus_1' },
  { name: 'page-editor', route: '/content/pages/edit?id=pg_1' },
  { name: 'price-rules', route: '/pricing/price-rules' },
  { name: 'search-index', route: '/search/index' },
  { name: 'users', route: '/system/users' },
  { name: 'roles', route: '/system/roles' },
  { name: 'jobs', route: '/system/jobs' },
  { name: 'account', route: '/account', fullPage: true },
  { name: 'media', route: '/media' },
  {
    name: 'announcement-dialog',
    route: '/content/announcements',
    open: (page) => page.getByRole('button', { name: 'New announcement' }).first().click(),
  },
  {
    name: 'block-dialog',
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

/**
 * Settled as far as the screenshot can see: no skeleton or spinner and no undecoded image inside
 * the viewport (the whole page for a full-page shot). Below the fold may still be loading on
 * purpose (the dashboard's tiles and lazy images read only when scrolled to).
 */
async function settledInView(page: Page, whole = false) {
  await page.waitForLoadState('load');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForFunction(
    (whole) => {
      const inView = (el: Element) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (whole || (r.bottom > 0 && r.top < innerHeight));
      };
      const busy = [...document.querySelectorAll('[data-slot="skeleton"], .animate-spin')].some(
        inView,
      );
      const decoded = [...document.images].filter(inView).every((image) => image.complete);
      return !busy && decoded && Boolean(document.querySelector('h1, [role="alert"]'));
    },
    whole,
    { timeout: 15_000, polling: 100 },
  );
  await page.waitForTimeout(300);
}
const WIDTHS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
];

test.describe('visual baselines (Pass 4)', () => {
  for (const screen of SCREENS) {
    for (const size of WIDTHS) {
      test(`${screen.name} at ${size.width} px`, async ({ page, api }) => {
        test.slow();
        const admin = superAdmin();
        api.accounts = [admin];
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.clock.setFixedTime(NOW);
        if (!screen.signedOut) {
          await page.goto('/login');
          await signIn(page, admin.email, admin.password);
          await page.waitForURL((url) => !url.pathname.startsWith('/login'));
        }
        await page.goto(screen.route);
        await settledInView(page, screen.fullPage);
        if (screen.open) {
          await screen.open(page);
          await expect(page.getByRole('dialog').last()).toBeVisible();
          await settledInView(page);
        }
        await expect(page).toHaveScreenshot(`${screen.name}-${size.name}.png`, {
          animations: 'disabled',
          caret: 'hide',
          fullPage: screen.fullPage ?? false,
          maxDiffPixelRatio: 0.01,
        });
      });
    }
  }
});
