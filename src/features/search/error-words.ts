import type { ErrorRule } from '@/lib/api/error-messages';

/** Backend Part F (0d049ee; B0, ADM-04): a recompute asked for while one runs. */
export const SEARCH_ERRORS: Readonly<Record<string, ErrorRule>> = {
  POPULARITY_RECOMPUTE_RUNNING: {
    title: 'Already running',
    useServerMessage: true,
    action: 'wait',
    tone: 'info',
    ownWait: true,
  },
};
