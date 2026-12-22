import type { PageAction } from '@shared/enums';

import { errorDetail, errorDetailText, type ErrorRule } from '@/lib/api/error-messages';
import { formatDateTime } from '@/lib/format/datetime';

import { PAGE_STATUS } from './page-labels';

/** What each page action does to a page, for "it can't be {action} now" (b22a2d2). */
const PAGE_ACTION_WORDS: Readonly<Record<PageAction, string>> = {
  PUBLISH: 'published',
  SCHEDULE: 'scheduled',
  UNPUBLISH: 'unpublished',
  DISCARD_CHANGES: 'set back to its live version',
};

const typeWords = (type: unknown): string =>
  typeof type === 'string' ? type.replace(/_/g, ' ').toLowerCase() : 'unknown';

interface UnrestorableBlock {
  position: number;
  type: string;
}

const isBlock = (value: unknown): value is UnrestorableBlock =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as UnrestorableBlock).position === 'number';

/**
 * The content refusals of backend Part G (a504b51, d4a3eb0, ed45bb9, e0d3aa1, 04ea0b9, b22a2d2,
 * bb26a71, e82b718, 262c745, 2ba9067; B0, ADM-04), in the handoff's words. Where the API's
 * sentence already names the record ("Move or delete the sub-category “Weekends” first"), it is
 * shown as sent. The content API module registers them.
 */
export const CONTENT_ERRORS: Readonly<Record<string, ErrorRule>> = {
  NAVIGATION_CYCLE: {
    title: 'The parent is inside this item',
    useServerMessage: true,
    action: 'fix-input',
  },
  NAVIGATION_HAS_CHILDREN: {
    title: 'The item has sub-items',
    useServerMessage: true,
    fromDetails: (error) => {
      const sub = errorDetail(error, 'conflictsWith') as { name?: unknown } | undefined;
      return typeof sub?.name === 'string'
        ? `Move or delete the sub-item “${sub.name}” first.`
        : null;
    },
    tone: 'warning',
  },
  HELP_CATEGORY_CYCLE: {
    title: 'The parent is inside this category',
    useServerMessage: true,
    action: 'fix-input',
  },
  HELP_CATEGORY_HAS_CHILDREN: {
    title: 'The category has sub-categories',
    useServerMessage: true,
    tone: 'warning',
  },
  HELP_CATEGORY_HAS_ARTICLES: {
    title: 'The category has articles',
    useServerMessage: true,
    tone: 'warning',
  },
  FAQ_CATEGORY_HAS_FAQS: {
    title: 'The category has FAQs',
    useServerMessage: true,
    tone: 'warning',
  },
  INVALID_PAGE_TRANSITION: {
    title: 'Not possible from here',
    useServerMessage: true,
    fromDetails: (error) => {
      const from = errorDetailText(error, 'from');
      const action = PAGE_ACTION_WORDS[errorDetail(error, 'action') as PageAction];
      if (!from || !action) return null;
      const status = (PAGE_STATUS[from as keyof typeof PAGE_STATUS]?.label ?? from).toLowerCase();
      return `This page is ${status}, so it can't be ${action} now.`;
    },
    action: 'reload',
    tone: 'warning',
  },
  PAGE_CHANGED: {
    title: 'The page changed',
    message: 'This page changed while you were working on it. Reload it and try again.',
    action: 'reload',
    tone: 'warning',
  },
  PUBLISH_WINDOW_ENDED: {
    title: 'The end has passed',
    useServerMessage: true,
    fromDetails: (error) => {
      const endedAt = errorDetailText(error, 'endedAt');
      if (!endedAt) return null;
      const when = formatDateTime(endedAt);
      if (errorDetail(error, 'field') === 'expiresAt') {
        return `This page's end, ${when}, has passed. Clear it or choose a later one.`;
      }
      const record = /^This (banner|announcement)'s/i.exec(error.message)?.[1]?.toLowerCase();
      return record
        ? `This ${record}'s end, ${when}, has passed. Clear it, choose a later one, or switch it off.`
        : null;
    },
    action: 'fix-input',
    tone: 'warning',
  },
  NO_PUBLISHED_REVISION: {
    title: 'Never published',
    message: 'This page has never been published, so there is no published version to go back to.',
    tone: 'info',
  },
  REVISION_NOT_RESTORABLE: {
    title: "This version can't be restored",
    useServerMessage: true,
    fromDetails: (error) => {
      const version = errorDetail(error, 'version');
      const blocks = errorDetail(error, 'blocks');
      if (typeof version !== 'number' || !Array.isArray(blocks)) return null;
      const lines = blocks
        .filter(isBlock)
        .map(
          (block) =>
            `Version ${version} can't be restored: block ${block.position + 1} (${typeWords(block.type)}) isn't accepted any more.`,
        );
      return lines.length ? lines.join(' ') : null;
    },
    tone: 'warning',
  },
};
