import type { StatusRegistry } from '@/components/patterns/status-badge';

import type { CmsPageRow } from './api';

/**
 * Page status and type words. Their own module so the pages list does not load every content
 * label and the publish-gate copy of `model.ts` (which re-exports these for everything else).
 */
export const PAGE_STATUS: StatusRegistry<CmsPageRow['status']> = {
  DRAFT: { label: 'Draft', tone: 'neutral', description: 'Not visible on the storefront.' },
  SCHEDULED: { label: 'Scheduled', tone: 'info', description: 'Publishes at its scheduled time.' },
  PUBLISHED: { label: 'Published', tone: 'success', description: 'Live on the storefront.' },
  ARCHIVED: { label: 'Archived', tone: 'warning', description: 'Taken down; kept for reference.' },
};

export const PAGE_TYPE_LABELS: Record<string, string> = {
  STANDARD: 'Standard',
  LANDING: 'Landing page',
  POLICY: 'Policy',
  HOME: 'Homepage',
  CATEGORY_LANDING: 'Category landing',
  HELP: 'Help',
};

/**
 * Whether customers see the page now, by the backend's own rule (page.service `isLive`): a
 * published page until it expires; a scheduled one from its publish time until it expires. A
 * scheduled page past its time is live, and a published one past its end is not (UX-27).
 */
export function pageOnStorefront(
  row: Pick<CmsPageRow, 'status' | 'publishedAt' | 'scheduledAt' | 'expiresAt'>,
  format: { date(iso: string): string; dateTime(iso: string): string },
  now = Date.now(),
): string {
  if (row.status !== 'PUBLISHED' && row.status !== 'SCHEDULED') return 'Not on the storefront';
  const from = row.status === 'SCHEDULED' ? (row.publishedAt ?? row.scheduledAt) : row.publishedAt;
  if (row.status === 'SCHEDULED' && !from) return 'Not on the storefront';
  if (row.expiresAt && Date.parse(row.expiresAt) <= now)
    return `Ended ${format.date(row.expiresAt)}`;
  if (from && Date.parse(from) > now) return `From ${format.dateTime(from)}`;
  return row.expiresAt ? `Live until ${format.date(row.expiresAt)}` : 'Live';
}

/**
 * What "Publish" leads to. The backend's publish (page.service `publish`) keeps a stored
 * `publishedAt` and `expiresAt`, so a page scheduled for later still waits for its time, and a
 * page whose end date has passed stays off the storefront; anything else goes live now.
 */
export function publishOutcome(
  row: Pick<CmsPageRow, 'publishedAt' | 'expiresAt'>,
  now = Date.now(),
): { kind: 'live' } | { kind: 'later'; from: string } | { kind: 'ended'; at: string } {
  if (row.expiresAt && Date.parse(row.expiresAt) <= now)
    return { kind: 'ended', at: row.expiresAt };
  if (row.publishedAt && Date.parse(row.publishedAt) > now)
    return { kind: 'later', from: row.publishedAt };
  return { kind: 'live' };
}
