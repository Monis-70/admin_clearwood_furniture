import type { CartIssueSeverity } from '@shared/enums';

import type { StatusRegistry } from '@/components/patterns/status-badge';

export const CART_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Active',
  ABANDONED: 'Abandoned',
  CONVERTED: 'Became an order',
  MERGED: 'Merged at sign-in',
  EXPIRED: 'Expired',
};

/** A cart issue's level in words (UX-65); only BLOCKING stops checkout. */
export const CART_ISSUE_SEVERITY: StatusRegistry<CartIssueSeverity> = {
  INFO: { label: 'Note', tone: 'info' },
  WARNING: { label: 'Warning', tone: 'warning' },
  BLOCKING: { label: 'Stops checkout', tone: 'danger' },
};

export const bpPercent = (bp: number) =>
  `${(bp / 100).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;
