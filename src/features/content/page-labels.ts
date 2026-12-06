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
