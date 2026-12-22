import type { ErrorRule } from '@/lib/api/error-messages';

/** The cart clean-up's refusal of backend Part E (e6f1fc7, df23e2b; B0, ADM-04). */
export const CART_ERRORS: Readonly<Record<string, ErrorRule>> = {
  CART_CLEANUP_RUNNING: {
    title: 'Clean-up already running',
    message: 'The cart clean-up is running right now. Try again in a few minutes.',
    action: 'wait',
    tone: 'info',
    ownWait: true,
  },
};
