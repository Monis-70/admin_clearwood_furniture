import { describe, expect, it } from 'vitest';

import { describeError } from '@/lib/api/error-messages';
import { ApiError } from '@/lib/api/errors';
import { formatDateTime } from '@/lib/format/datetime';

// The screens get these words through the content API module, and so does this test.
import './api';

const refusal = (status: number, code: string, message: string, details: unknown = null) =>
  new ApiError({ status, code, message, details, requestId: 'req-1', method: 'POST', path: '/x' });

const ENDED = '2026-12-08T13:00:00.000Z';

/** Backend Part G's content refusals (B0, ADM-04): [status, code, the API's sentence, details, title, words]. */
const PART_G: readonly (readonly [number, string, string, unknown, string, string])[] = [
  [
    409,
    'NAVIGATION_CYCLE',
    'The chosen parent is inside this item: move it out first',
    { id: 'nav_1', parentId: 'nav_2', field: 'parentId' },
    'The parent is inside this item',
    'The chosen parent is inside this item: move it out first',
  ],
  [
    409,
    'NAVIGATION_HAS_CHILDREN',
    'This item has sub-items.',
    { children: 2, conflictsWith: { id: 'nav_3', name: 'Dining chairs' } },
    'The item has sub-items',
    'Move or delete the sub-item “Dining chairs” first.',
  ],
  [
    409,
    'HELP_CATEGORY_CYCLE',
    'The chosen parent is inside this category: move it out first',
    { id: 'hc_1', parentId: 'hc_2', field: 'parentId' },
    'The parent is inside this category',
    'The chosen parent is inside this category: move it out first',
  ],
  [
    409,
    'HELP_CATEGORY_HAS_CHILDREN',
    'Move or delete the sub-category “Weekends” first',
    { children: 1, conflictsWith: { id: 'hc_3', name: 'Weekends' } },
    'The category has sub-categories',
    'Move or delete the sub-category “Weekends” first',
  ],
  [
    409,
    'HELP_CATEGORY_HAS_ARTICLES',
    'Move or delete its 4 articles first, starting with “Delivery days”',
    { articles: 4, conflictsWith: { id: 'ha_1', name: 'Delivery days' } },
    'The category has articles',
    'Move or delete its 4 articles first, starting with “Delivery days”',
  ],
  [
    409,
    'FAQ_CATEGORY_HAS_FAQS',
    'Move or delete the FAQ “Do you deliver on Sundays?” first',
    { faqs: 1, conflictsWith: { id: 'faq_1', name: 'Do you deliver on Sundays?' } },
    'The category has FAQs',
    'Move or delete the FAQ “Do you deliver on Sundays?” first',
  ],
  [
    409,
    'INVALID_PAGE_TRANSITION',
    'This page is archived: it cannot be scheduled from there',
    { id: 'pg_1', from: 'ARCHIVED', action: 'SCHEDULE', allowed: ['PUBLISH'] },
    'Not possible from here',
    "This page is archived, so it can't be scheduled now.",
  ],
  [
    409,
    'PAGE_CHANGED',
    'Page pg_1 changed: it is PUBLISHED now, not DRAFT.',
    { id: 'pg_1', from: 'DRAFT', to: 'PUBLISHED' },
    'The page changed',
    'This page changed while you were working on it. Reload it and try again.',
  ],
  [
    422,
    'PUBLISH_WINDOW_ENDED',
    "This page's end has passed: clear it or choose a later one",
    { field: 'expiresAt', endedAt: ENDED },
    'The end has passed',
    `This page's end, ${formatDateTime(ENDED)}, has passed. Clear it or choose a later one.`,
  ],
  [
    422,
    'PUBLISH_WINDOW_ENDED',
    "This banner's end, 08/12/2026 18:30 IST, has passed: clear the end or choose a later one",
    { field: 'endsAt', endedAt: ENDED },
    'The end has passed',
    `This banner's end, ${formatDateTime(ENDED)}, has passed. Clear it, choose a later one, or switch it off.`,
  ],
  [
    409,
    'NO_PUBLISHED_REVISION',
    'This page has no published version.',
    { id: 'pg_1', status: 'DRAFT' },
    'Never published',
    'This page has never been published, so there is no published version to go back to.',
  ],
  [
    422,
    'REVISION_NOT_RESTORABLE',
    'Version 3 cannot be restored.',
    { pageId: 'pg_1', version: 3, blocks: [{ position: 1, type: 'HERO_SLIDER', detail: 'x' }] },
    "This version can't be restored",
    "Version 3 can't be restored: block 2 (hero slider) isn't accepted any more.",
  ],
];

describe('Part G content refusals (B0, ADM-04)', () => {
  it.each(PART_G)('words %i %s for staff', (status, code, sentence, details, title, text) => {
    const shown = describeError(refusal(status, code, sentence, details));
    expect(shown.title).toBe(title);
    expect(shown.message).toBe(text);
  });
});
