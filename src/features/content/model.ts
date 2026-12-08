import type { StatusRegistry } from '@/components/patterns/status-badge';
import { ApiError } from '@/lib/api/errors';
import { formatNumber } from '@/lib/format/datetime';

import type { HelpCategoryNode, PublishBlocker, StoreRow } from './api';

export { PAGE_STATUS, PAGE_TYPE_LABELS } from './page-labels';

/** Every help category with its nesting level, parents first. */
export function flattenHelp(
  nodes: readonly HelpCategoryNode[],
  level = 0,
): (HelpCategoryNode & { level: number })[] {
  return [...nodes]
    .sort((a, b) => a.position - b.position)
    .flatMap((n) => [{ ...n, level }, ...flattenHelp(n.children ?? [], level + 1)]);
}

/** A help category and every category below it (UX-60). */
export function helpSubtree(node: HelpCategoryNode): string[] {
  return [node.id, ...(node.children ?? []).flatMap(helpSubtree)];
}

export const PLACEMENT_LABELS: Record<string, string> = {
  HOME_HERO: 'Homepage hero',
  HOME_STRIP: 'Homepage strip',
  CATEGORY_TOP: 'Top of category pages',
  PDP_SIDEBAR: 'Product page sidebar',
  CART_PROMO: 'Cart',
  CHECKOUT: 'Checkout',
  ANNOUNCEMENT_BAR: 'Announcement bar',
  POPUP: 'Pop-up',
  FOOTER: 'Footer',
};

export const DEVICE_LABELS: Record<string, string> = {
  ALL: 'All devices',
  DESKTOP_ONLY: 'Computers only',
  MOBILE_ONLY: 'Phones only',
};

export const FAQ_VISIBILITY_LABELS: Record<string, string> = {
  GLOBAL: 'Everywhere',
  PRODUCT: 'Product pages',
  CATEGORY: 'Category pages',
  ORDER: 'Orders',
  SHIPPING: 'Shipping',
  PAYMENT: 'Payment',
  WARRANTY: 'Warranty',
  CARE: 'Care',
};

export const CONTENT_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  PUBLISHED: 'Published',
  ARCHIVED: 'Archived',
};

export const ITEM_TYPE_LABELS: Record<string, string> = {
  CATEGORY: 'Category',
  COLLECTION: 'Collection',
  PAGE: 'Content page',
  URL: 'Link',
  LEAD_FORM: 'Enquiry form',
};

export const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

/** A stored JSON id list (`...IdsJson`) to an array; anything unreadable is treated as empty. */
export function parseIds(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/** Positions 0..n-1 in the order shown, for the `{ order: [{ id, position }] }` reorder routes. */
export const reorderBody = (ids: readonly string[]) => ({
  order: ids.map((id, position) => ({ id, position })),
});

/** "Shown" wording for a starts/ends window. */
export function windowLabel(
  startsAt: string | null,
  endsAt: string | null,
  format: (iso: string) => string,
): string {
  if (!startsAt && !endsAt) return 'Always';
  return `${startsAt ? format(startsAt) : 'Now'} – ${endsAt ? format(endsAt) : 'no end'}`;
}

/** Banners and announcements: whether one is shown now, from its switch and its window. */
export const WINDOW_STATE: StatusRegistry<string> = {
  ON: { label: 'On', tone: 'success', description: 'Shown now.' },
  SCHEDULED: { label: 'Scheduled', tone: 'info', description: 'Shown from its start time.' },
  ENDED: { label: 'Ended', tone: 'neutral', description: 'Its end time has passed.' },
  OFF: { label: 'Off', tone: 'neutral', description: 'Switched off.' },
};

export function windowState(
  row: { isActive: boolean; startsAt: string | null; endsAt: string | null },
  now = Date.now(),
): string {
  if (!row.isActive) return 'OFF';
  if (row.endsAt && Date.parse(row.endsAt) <= now) return 'ENDED';
  if (row.startsAt && Date.parse(row.startsAt) > now) return 'SCHEDULED';
  return 'ON';
}

/* ------------------------------------------------------------ publish gate */

const BLOCKER_TEXT: Record<string, string> = {
  NO_BLOCKS: 'The page has no active blocks.',
  NO_TITLE: 'The page has no title.',
  BLOCK_INCOMPLETE: 'A block is not complete enough to show customers.',
  BLOCK_REFERENCE_MISSING: 'A block points at something that is switched off or no longer exists.',
};

/** The blockers of a 422 PAGE_NOT_PUBLISHABLE, or null for any other error. */
export function publishBlockers(error: unknown): PublishBlocker[] | null {
  if (!(error instanceof ApiError) || error.code !== 'PAGE_NOT_PUBLISHABLE') return null;
  const details = error.details as { blockers?: PublishBlocker[] } | undefined;
  return details?.blockers ?? [];
}

export const blockerText = (blocker: PublishBlocker) =>
  BLOCKER_TEXT[blocker.code] ?? blocker.code.replace(/_/g, ' ').toLowerCase();

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Block settings fields as an editor knows them. */
const FIELD_WORDS: Readonly<Record<string, string>> = {
  mediaId: 'image',
  mobileMediaId: 'mobile image',
  productIds: 'products',
  categoryIds: 'categories',
  collectionId: 'collection',
  categoryId: 'category',
  faqIds: 'questions',
  ctaUrl: 'button link',
  ctaLabel: 'button text',
};

/** A settings path ("slides.0.mediaId") in words ("Slide 1 image"). */
function fieldWords(path: string): string {
  const words: string[] = [];
  for (const segment of path.split('.').filter(Boolean)) {
    if (/^\d+$/.test(segment) && words.length > 0) {
      const list = words.pop()!.replace(/ies$/, 'y').replace(/s$/, '');
      words.push(`${list} ${Number(segment) + 1}`);
    } else {
      words.push(FIELD_WORDS[segment] ?? segment.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());
    }
  }
  return capitalise(words.join(' '));
}

/** zod's stock messages, which the backend's publish schemas give, in words. */
function issueWords(message: string): string {
  if (message === 'Required') return 'missing';
  const least = /^(Array|String) must contain at least (\d+) (?:element|character)\(s\)$/.exec(
    message,
  );
  if (least) {
    const [, kind, n] = least;
    if (n === '1') return kind === 'Array' ? 'add at least one' : 'missing';
    return `needs at least ${n} ${kind === 'Array' ? 'items' : 'characters'}`;
  }
  const most = /^(Array|String) must contain at most (\d+) (?:element|character)\(s\)$/.exec(
    message,
  );
  if (most) return `at most ${most[2]} ${most[1] === 'Array' ? 'items' : 'characters'}`;
  if (message === 'Invalid url') return 'not a valid link';
  return message;
}

const REFERENCE_NOUNS: Readonly<Record<string, readonly [string, string]>> = {
  categoryIds: ['category', 'categories'],
  collectionIds: ['collection', 'collections'],
  productIds: ['product', 'products'],
  faqIds: ['question', 'questions'],
};

/**
 * What a blocker's `detail` says, line by line. The backend sends the block's failed publish
 * checks (`{type, issues: [{path, message}]}`) or the references it could not find live
 * (`{missing: [{kind, blockType, ids}]}`); anything else is shown only if it is text.
 */
export function blockerDetails(blocker: PublishBlocker, blockLabel: (type: string) => string) {
  const detail = blocker.detail;
  if (typeof detail === 'string') return detail.trim() ? [detail] : [];
  if (!detail || typeof detail !== 'object') return [];
  const lines: string[] = [];
  const { issues, missing } = detail as {
    issues?: { path?: string; message?: string }[];
    missing?: { kind?: string; blockType?: string; ids?: string[] }[];
  };
  for (const issue of Array.isArray(issues) ? issues : []) {
    if (!issue.message) continue;
    lines.push(
      issue.path
        ? `${fieldWords(issue.path)}: ${issueWords(issue.message)}`
        : capitalise(issueWords(issue.message)),
    );
  }
  for (const gone of Array.isArray(missing) ? missing : []) {
    const ids = gone.ids ?? [];
    const [one, many] = REFERENCE_NOUNS[gone.kind ?? ''] ?? ['item', 'items'];
    const what = `${ids.length} ${ids.length === 1 ? one : many} switched off or deleted`;
    lines.push(
      `${gone.blockType ? `${blockLabel(gone.blockType)}: ` : ''}${what}${ids.length ? ` (${ids.join(', ')})` : ''}`,
    );
  }
  return lines;
}

/** "4.5 out of 5" (UX-61): `ratingBp` is stars × 10,000, at most 50,000. */
export const ratingText = (ratingBp: number) =>
  `${formatNumber(Math.round(ratingBp / 1_000) / 10)} out of 5`;

/** The store's whole address, its locality (address line 2) included (UX-61). */
export const storeAddress = (row: StoreRow) =>
  [row.addressLine1, row.addressLine2, row.city, `${row.state} ${row.pincode}`]
    .filter(Boolean)
    .join(', ');
