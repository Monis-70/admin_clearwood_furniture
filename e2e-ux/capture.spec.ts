import fs from 'node:fs';
import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { readOnlyAdmin, settle, signIn, superAdmin, test, type FakeAccount } from '../e2e/fake-api';
import { NOW } from '../e2e/fixtures/kit';
import { SCREENS, screenSlug, type ScreenDef } from '../e2e/screens';
import { probePage, waitForScreen, type ProbeResult } from '../e2e/ux-probe';

/*
 * The UX capture: every screen × state × width into .artifacts/ux-admin/<screen>/, with the probe's
 * findings and axe results in audit.json. `node scripts/ux-gallery.mjs` turns it into index.html.
 */
const OUT = path.resolve('.artifacts', 'ux-admin');
const WIDTHS = [375, 768, 1280, 1920] as const;
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const ONLY = (process.env.UX_SCREENS ?? '').split(',').filter(Boolean);

type State = 'populated' | 'empty' | 'error' | 'loading' | 'read-only';

interface AxeFinding {
  id: string;
  impact: string | null;
  help: string;
  targets: string[];
}

interface StateAudit {
  route: string;
  settled: boolean;
  /** Responses that failed (status ≥ 400): method, path and status, to attribute console errors. */
  failed: string[];
  cls: number | null;
  consoleErrors: string[];
  axe: Record<string, AxeFinding[]>;
  widths: ProbeResult[];
}

function statesFor(screen: ScreenDef): State[] {
  if (screen.signedOut) return ['populated', 'error'];
  if (screen.forcedPasswordChange) return ['populated', 'error'];
  return ['populated', 'empty', 'error', 'loading', 'read-only'];
}

/** Axe where it says most: every state on desktop, and the populated screen on a phone. */
function auditsAxe(state: State, width: number): boolean {
  if (state === 'loading') return false;
  return width === 1280 || (state === 'populated' && width === 375);
}

async function signInAs(page: Page, account: FakeAccount) {
  await page.goto('/login');
  await signIn(page, account.email, account.password);
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60_000 });
}

const screens = SCREENS.filter(
  (screen) => ONLY.length === 0 || ONLY.includes(screen.route.split('?')[0]!),
);

for (const screen of screens) {
  test(`${screen.group} › ${screen.label} (${screen.route})`, async ({ page, api }) => {
    const dir = path.join(OUT, screenSlug(screen.route));
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });

    const admin = superAdmin();
    const reader = readOnlyAdmin();
    const temporary = superAdmin({
      email: 'rahul.khanna@clearwood.test',
      name: 'Rahul Khanna',
      roleCode: 'ADMIN',
      roleName: 'Admin',
      mustChangePassword: true,
    });
    api.accounts = [admin, reader, temporary];

    await page.clock.setFixedTime(NOW);
    await page.addInitScript(() => {
      const scope = window as unknown as { __cls: number };
      scope.__cls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as (PerformanceEntry & {
          value: number;
          hadRecentInput: boolean;
        })[]) {
          if (!entry.hadRecentInput) scope.__cls += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    let errors: string[] = [];
    let failed: string[] = [];
    page.on('response', (response) => {
      if (response.status() < 400) return;
      const url = new URL(response.url());
      failed.push(`${response.request().method()} ${url.pathname} ${response.status()}`);
    });
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text().slice(0, 200));
    });
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message.slice(0, 200)}`));

    const audit: {
      route: string;
      label: string;
      group: string;
      capturedAt: string;
      states: Record<string, StateAudit>;
    } = {
      route: screen.route,
      label: screen.label,
      group: screen.group,
      capturedAt: new Date().toISOString(),
      states: {},
    };

    if (screen.forcedPasswordChange) await signInAs(page, temporary);
    else if (!screen.signedOut) await signInAs(page, admin);

    for (const state of statesFor(screen)) {
      errors = [];
      failed = [];
      api.releaseReads();
      api.setVariant('populated');
      if (state === 'empty') api.setVariant('empty');
      if (state === 'error' && !screen.signedOut && !screen.forcedPasswordChange) {
        api.setVariant('error');
      }
      if (state === 'loading') api.holdReads();
      if (state === 'read-only') {
        await page.context().clearCookies();
        await signInAs(page, reader);
      }
      const route = state === 'empty' && screen.sparseRoute ? screen.sparseRoute : screen.route;
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(route);
      let settled = true;
      if (state === 'loading') {
        await page.waitForTimeout(1200);
      } else {
        settled = await waitForScreen(page);
      }
      if (state === 'error' && screen.signedOut) {
        await signIn(page, admin.email, 'Not-the-password-1');
        await page.getByRole('alert').first().waitFor({ timeout: 15_000 });
      }
      if (state === 'error' && screen.forcedPasswordChange) {
        // A wrong temporary password: the form's own refusal, the only error this screen has.
        await page.getByLabel(/^Current/).fill('Not-the-password-1');
        await page.getByLabel(/^New password/).fill('Gulmohar-Teak-2027');
        await page.getByLabel(/^Repeat new password/).fill('Gulmohar-Teak-2027');
        await page.locator('form button[type="submit"]').click();
        await page.getByRole('alert').first().waitFor({ timeout: 15_000 });
      }
      const cls = await page.evaluate(
        () => (window as unknown as { __cls?: number }).__cls ?? null,
      );

      const record: StateAudit = {
        route,
        settled,
        failed: [],
        cls,
        consoleErrors: [],
        axe: {},
        widths: [],
      };
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(250);
        if (state !== 'loading') await settle(page).catch(() => undefined);
        await page.screenshot({
          path: path.join(dir, `${state}-${width}.png`),
          fullPage: true,
          animations: 'disabled',
          caret: 'hide',
        });
        record.widths.push(await probePage(page, width));
        if (auditsAxe(state, width)) {
          const result = await new AxeBuilder({ page }).withTags(WCAG).analyze();
          record.axe[String(width)] = result.violations.map((violation) => ({
            id: violation.id,
            impact: violation.impact ?? null,
            help: violation.help,
            targets: violation.nodes.slice(0, 5).map((node) => node.target.join(' ')),
          }));
        }
      }
      record.consoleErrors = [...new Set(errors)];
      record.failed = [...new Set(failed)];
      audit.states[state] = record;
    }

    fs.writeFileSync(path.join(dir, 'audit.json'), JSON.stringify(audit, null, 2));
  });
}
