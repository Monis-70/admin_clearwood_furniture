import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { FakeApi } from '../e2e/fake-api';
import { registerWorld } from '../e2e/fixtures';
import { SCREENS } from '../e2e/screens';
import { waitForScreen } from '../e2e/ux-probe';

import { signInAsSuperAdmin } from './stack';

/*
 * U6 (pass 5, C3), `npm run e2e:u6` (tagged @u6, so `e2e:real` leaves it out). Read-only against the
 * shared API, apart from signing in.
 *
 * 1. Pass 4's sweep on real data: every screen of e2e/screens.ts renders without a console error or
 *    a failed request, has its title and one h1, passes axe and never scrolls sideways on a phone.
 *    A route's fixture id is swapped for the first real record of its list.
 * 2. Fake versus real: every read the fake API serves is asked of both, and the shapes compared:
 *    a field the fake invents, a field it lacks and a different type are each a mismatch to fix in
 *    the fake (the screens read what the fake taught them).
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const REPORT_DIR = path.resolve('.artifacts');

/** The list each detail route's id comes from, and the field that names a record. */
const RECORD_LISTS: Record<string, string> = {
  '/catalog/products/edit': '/admin/catalog/products',
  '/catalog/collections/edit': '/admin/catalog/collections',
  '/content/pages/edit': '/admin/cms/pages',
  '/customers/view': '/admin/customers',
  '/orders/view': '/admin/orders',
};

async function apiGet(page: Page, apiPath: string): Promise<{ status: number; body: unknown }> {
  const response = await page.request.get(`/api/v1${apiPath}`);
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status(), body };
}

function firstRow(body: unknown): Record<string, unknown> | null {
  const data = (body as { data?: unknown } | null)?.data;
  const rows = Array.isArray(data) ? data : null;
  return (rows?.[0] as Record<string, unknown> | undefined) ?? null;
}

/* ------------------------------------------------------------------------ 1. the sweep */

test.describe('U6: the sweep on real data @u6', () => {
  for (const screen of SCREENS.filter((s) => !s.forcedPasswordChange)) {
    test(`${screen.group} › ${screen.label}`, async ({ page }) => {
      test.slow();
      const problems: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console: ${message.text().slice(0, 160)}`);
      });
      page.on('pageerror', (error) => problems.push(`page error: ${error.message.slice(0, 160)}`));
      page.on('response', (response) => {
        if (response.status() >= 400)
          problems.push(`${response.status()} ${new URL(response.url()).pathname}`);
      });

      let route = screen.route;
      if (!screen.signedOut) {
        await page.goto('/login');
        await signInAsSuperAdmin(page);
        const [pathname] = route.split('?');
        const list = RECORD_LISTS[pathname!];
        if (list) {
          const row = firstRow((await apiGet(page, `${list}?page=1&limit=1`)).body);
          test.skip(!row, `no record behind ${list} to open`);
          route = route.replace(/([?&]id=)[^&]+/, `$1${encodeURIComponent(String(row!.id))}`);
        }
      }
      await page.goto(route);
      expect(await waitForScreen(page), 'the screen finished loading').toBe(true);
      await expect(page).toHaveTitle(/^\S.* · ClearWood Admin$/);
      await expect(page.locator('h1')).toHaveCount(1);
      const axe = await new AxeBuilder({ page }).withTags(WCAG).analyze();
      expect(
        axe.violations.map((v) => `${v.id} (${v.nodes.length})`),
        'axe',
      ).toEqual([]);
      await page.setViewportSize({ width: 375, height: 800 });
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
        )
        .toBe(0);
      expect(problems, 'console errors and failed requests').toEqual([]);
    });
  }
});

/* --------------------------------------------------------------- 2. fake versus real */

type Shape = Map<string, Set<string>>;

/** Every path in a JSON value with the types seen there: `data[].name` → string. */
function shapeOf(value: unknown, at = '', into: Shape = new Map()): Shape {
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  into.set(at, (into.get(at) ?? new Set()).add(type));
  if (Array.isArray(value)) for (const item of value.slice(0, 20)) shapeOf(item, `${at}[]`, into);
  else if (value && typeof value === 'object')
    for (const [key, child] of Object.entries(value)) shapeOf(child, `${at}.${key}`, into);
  return into;
}

const parentOf = (at: string) => at.replace(/(\[\]|\.[^.[\]]+)$/, '');

/** Mismatches between two shapes, top-most only (a missing object does not list its fields). */
function compare(real: Shape, fake: Shape): string[] {
  const found: string[] = [];
  const objectBoth = (at: string) =>
    Boolean(real.get(at)?.has('object') && fake.get(at)?.has('object'));
  for (const [at, types] of real) {
    if (at === '' || fake.has(at)) continue;
    if (objectBoth(parentOf(at))) found.push(`fake lacks ${at} (${[...types].join('|')})`);
  }
  for (const [at, types] of fake) {
    if (at === '' || real.has(at)) continue;
    if (objectBoth(parentOf(at))) found.push(`fake invents ${at} (${[...types].join('|')})`);
  }
  for (const [at, types] of real) {
    const other = fake.get(at);
    if (!other) continue;
    const solid = (set: Set<string>) => [...set].filter((type) => type !== 'null');
    const a = solid(types);
    const b = solid(other);
    if (a.length && b.length && !a.some((type) => b.includes(type)))
      found.push(`type of ${at}: real ${a.join('|')}, fake ${b.join('|')}`);
  }
  return found;
}

/** Fills a registry path's parameters from the first record of each parent list. */
async function resolvePath(
  template: string,
  list: (listPath: string) => Promise<Record<string, unknown> | null>,
): Promise<string | null> {
  let resolved = template;
  for (const match of template.matchAll(/\{([A-Za-z0-9_]+)\}/g)) {
    const [token, name] = match;
    const prefix = resolved.slice(0, resolved.indexOf(token));
    const row = await list(`${prefix.replace(/\/$/, '')}?page=1&limit=5`);
    const field = name === 'id' || name!.endsWith('Id') ? 'id' : name!;
    const value = row?.[field];
    if (value === undefined || value === null) return null;
    resolved = resolved.replace(token, encodeURIComponent(String(value)));
  }
  return resolved;
}

test('U6: the fake answers every read in the shape the API does @u6', async ({ page, context }) => {
  test.setTimeout(15 * 60_000);
  await page.goto('/login');
  await signInAsSuperAdmin(page);
  // Asked in-process only: never installed, so no request of this page reaches it.
  const fake = new FakeApi(context, 'http://fake.local');
  registerWorld(fake);

  const rows: { route: string; status: string; mismatches: string[] }[] = [];
  for (const def of fake.servedReads()) {
    if (def.base === 'root') continue;
    const label = `GET ${def.path}`;
    const realPath = await resolvePath(def.path, async (listPath) =>
      firstRow((await apiGet(page, listPath)).body),
    );
    const fakePath = await resolvePath(def.path, async (listPath) =>
      firstRow(fake.read(`/api/v1${listPath}`)),
    );
    if (!realPath || !fakePath) {
      rows.push({ route: label, status: 'no record to read', mismatches: [] });
      continue;
    }
    const query = def.path.includes('{') ? '' : '?page=1&limit=20';
    const real = await apiGet(page, `${realPath}${query}`);
    const fakeReply = fake.read(`/api/v1${fakePath}${query}`);
    if (real.status !== 200 || !fakeReply || (fakeReply.status ?? 200) >= 400) {
      rows.push({
        route: label,
        status: `real ${real.status}, fake ${fakeReply?.status ?? (fakeReply ? 200 : 'none')}`,
        mismatches: [],
      });
      continue;
    }
    const realBody = real.body as { data?: unknown; meta?: unknown };
    const mismatches = compare(
      shapeOf({ data: realBody.data, meta: realBody.meta ?? null }),
      shapeOf({ data: fakeReply.data, meta: fakeReply.meta ?? null }),
    );
    rows.push({ route: label, status: mismatches.length ? 'mismatch' : 'same', mismatches });
  }

  mkdirSync(REPORT_DIR, { recursive: true });
  writeFileSync(path.join(REPORT_DIR, 'fake-vs-real.json'), JSON.stringify(rows, null, 2));
  const counts = rows.reduce<Record<string, number>>((all, row) => {
    all[row.status] = (all[row.status] ?? 0) + 1;
    return all;
  }, {});
  console.log(`fake versus real: ${JSON.stringify(counts)}`);
  expect(
    rows
      .filter((row) => row.mismatches.length > 0)
      .map((row) => `${row.route}: ${row.mismatches.join('; ')}`),
  ).toEqual([]);
});
