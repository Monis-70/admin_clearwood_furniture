import type { Page } from '@playwright/test';

/** What one screen shows at one width: the facts the UX audit and the screen sweep check. */
export interface ProbeResult {
  width: number;
  title: string;
  h1: string[];
  headings: { level: number; text: string }[];
  /** A heading level skipped on the way down (h2 → h4). */
  headingSkips: string[];
  /** The page scrolls sideways, and the elements reaching past the viewport. */
  overflow: { scrollWidth: number; culprits: string[] } | null;
  /** Controls smaller than 44 px under 1024 px wide, 32 px above (ADMIN_COMPONENT_SYSTEM §8). */
  smallTargets: { count: number; examples: string[] };
  /** UPPER_SNAKE codes shown as text (design rule: plain language first, codes second). */
  rawCodes: string[];
  /** Dates not in the house style ("25 Sep 2026, 15:07 IST"), and times without IST. */
  dateIssues: string[];
  /** Rupee amounts not grouped the Indian way (₹12,34,567.00), "Rs"/"INR" spellings. */
  moneyIssues: string[];
  /** "undefined", "null", "NaN", "[object Object]", "Invalid Date" leaking into the page. */
  leaks: string[];
  buttons: string[];
  alerts: string[];
  statuses: string[];
  onHold: boolean;
}

/** Runs in the page. Self-contained: no closures over test code. */
function probe(width: number): ProbeResult {
  const viewport = document.documentElement.clientWidth;
  const visible = (el: Element) => {
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none') return false;
    // Visually hidden until focused (sr-only skip links, labels): not on screen.
    if (style.clip !== 'auto' && style.clip !== '' && style.position === 'absolute') return false;
    if (style.clipPath.startsWith('inset(50%')) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  };
  const text = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  const nameOf = (el: Element) =>
    (
      el.getAttribute('aria-label') ||
      text(el) ||
      el.getAttribute('title') ||
      el.getAttribute('placeholder') ||
      el.getAttribute('name') ||
      ''
    ).slice(0, 60);
  const describe = (el: Element) => {
    const rect = el.getBoundingClientRect();
    const cls =
      typeof el.className === 'string' ? el.className.split(/\s+/).slice(0, 3).join('.') : '';
    return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${cls ? `.${cls}` : ''} "${nameOf(el).slice(0, 30)}" ${Math.round(rect.left)}..${Math.round(rect.right)}`;
  };

  const scrollWidth = document.documentElement.scrollWidth;
  let overflow: ProbeResult['overflow'] = null;
  if (scrollWidth > viewport + 1) {
    const culprits = [...document.body.querySelectorAll('*')]
      .filter((el) => {
        if (!visible(el)) return false;
        const rect = el.getBoundingClientRect();
        if (rect.right <= viewport + 1) return false;
        // Inside something that scrolls or clips sideways on its own: not the page's problem.
        for (let parent = el.parentElement; parent; parent = parent.parentElement) {
          const overflowX = getComputedStyle(parent).overflowX;
          if (overflowX !== 'visible')
            return parent === document.body || parent === document.documentElement;
        }
        return true;
      })
      .slice(0, 6)
      .map(describe);
    overflow = { scrollWidth, culprits };
  }

  const headings = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')]
    .filter(visible)
    .map((h) => ({ level: Number(h.tagName[1]), text: text(h).slice(0, 80) }));
  const headingSkips = headings
    .filter((h, i) => i > 0 && h.level > headings[i - 1]!.level + 1)
    .map((h) => `h${h.level} "${h.text}"`);

  const min = viewport < 1024 ? 44 : 32;
  const interactive = [
    ...document.querySelectorAll(
      'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="combobox"]',
    ),
  ].filter((el) => visible(el) && !el.closest('[aria-hidden="true"]'));
  const small = interactive.filter((el) => {
    const rect = el.getBoundingClientRect();
    // Links inside running text are exempt (WCAG 2.5.8 inline exception).
    if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') return false;
    return rect.width < min || rect.height < min;
  });
  const smallTargets = {
    count: small.length,
    examples: small.slice(0, 12).map((el) => {
      const rect = el.getBoundingClientRect();
      return `${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[${el.getAttribute('role')}]` : ''} "${nameOf(el)}" ${Math.round(rect.width)}×${Math.round(rect.height)}`;
    }),
  };

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const chunks: { value: string; el: Element }[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    const value = (node.nodeValue ?? '').trim();
    if (!el || !value || !visible(el)) continue;
    if (el.closest('script, style, code, kbd, pre, [data-raw], details:not([open])')) continue;
    chunks.push({ value, el });
  }
  const unique = (values: string[]) => [...new Set(values)].slice(0, 15);
  const rawCodes = unique(
    chunks.flatMap(({ value }) => value.match(/\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b/g) ?? []),
  );
  const dateIssues = unique(
    chunks.flatMap(({ value }) => [
      ...(value.match(/\b\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?\b/g) ?? []),
      ...(value.match(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g) ?? []),
      ...(value.match(
        /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}, \d{4}\b/g,
      ) ?? []),
      ...(
        value.match(/\b\d{1,2} [A-Z][a-z]{2} \d{4},? \d{1,2}:\d{2}(?: ?[ap]m)?\b(?!\s?IST)/gi) ?? []
      ).map((match) => `${match} (no IST)`),
    ]),
  );
  const moneyIssues = unique(
    chunks.flatMap(({ value }) => {
      const found: string[] = [];
      for (const match of value.match(/₹\s?-?[\d,]+(?:\.\d+)?/g) ?? []) {
        const whole = match.replace(/[₹\s-]/g, '').split('.')[0]!;
        if (!/^(\d{1,3}|\d{1,2}(,\d{2})*,\d{3})$/.test(whole)) found.push(match);
      }
      found.push(...(value.match(/\b(?:Rs\.?|INR) ?\d[\d,.]*/g) ?? []));
      return found;
    }),
  );
  const leaks = unique(
    chunks
      .filter(({ value }) =>
        /\b(undefined|NaN|Invalid Date)\b|\[object Object\]|^null$/.test(value),
      )
      .map(({ value, el }) => `${value.slice(0, 40)} in ${el.tagName.toLowerCase()}`),
  );

  const buttons = unique(
    [...document.querySelectorAll('button, [role="button"], a[data-slot="button"]')]
      .filter(visible)
      .map(nameOf)
      .filter(Boolean),
  ).slice(0, 40);
  const alerts = [...document.querySelectorAll('[role="alert"]')]
    .filter(visible)
    .map((el) => text(el).slice(0, 160));
  const statuses = [...document.querySelectorAll('[role="status"]')]
    .filter(visible)
    .map((el) => text(el).slice(0, 120))
    .filter(Boolean);
  const onHold = /on hold|isn['’]t switched on|not switched on/i.test(document.body.innerText);

  return {
    width,
    title: document.title,
    h1: [...document.querySelectorAll('h1')].filter(visible).map((h) => text(h)),
    headings,
    headingSkips,
    overflow,
    smallTargets,
    rawCodes,
    dateIssues,
    moneyIssues,
    leaks,
    buttons,
    alerts,
    statuses: [...new Set(statuses)].slice(0, 10),
    onHold,
  };
}

export function probePage(page: Page, width: number): Promise<ProbeResult> {
  return page.evaluate(probe, width);
}

/**
 * Waits until the screen has finished loading: fonts in, no skeleton or spinner showing, and no API
 * read in flight for a moment. Bounded, so a screen that never settles is still captured.
 */
export async function waitForScreen(page: Page, timeout = 15_000): Promise<boolean> {
  await page.waitForLoadState('load');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const settled = await page
    .waitForFunction(
      () => {
        const busy = [...document.querySelectorAll('[data-slot="skeleton"], .animate-spin')].some(
          (el) => {
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
          },
        );
        return !busy && Boolean(document.querySelector('h1, [role="alert"], main'));
      },
      undefined,
      { timeout, polling: 100 },
    )
    .then(() => true)
    .catch(() => false);
  await page.waitForTimeout(300);
  return settled;
}
