import type { CustomerStatus } from '@shared/enums';
import type { AdminCustomerSummaryDto } from '@shared/types/auth';

import type { StatusRegistry } from '@/components/patterns/status-badge';

/** The words of backend handoff fc5f5e2 / 657f09d, in the order the filter lists them. */
export const CUSTOMER_STATUS: StatusRegistry<CustomerStatus> = {
  ACTIVE: { label: 'Active', tone: 'success' },
  BLOCKED: {
    label: 'Blocked',
    tone: 'danger',
    description: 'Signed out everywhere; can’t sign in or check out until unblocked.',
  },
  CLOSED: {
    label: 'Closed',
    tone: 'neutral',
    description: 'The customer closed the account: name and contact details removed, orders kept.',
  },
  GUEST: { label: 'Guest', tone: 'neutral' },
  PENDING_VERIFICATION: { label: 'Not verified', tone: 'warning' },
};

/** A closed account has no name or contact (BC-29); it always reads "Closed account". */
export function customerName(
  customer: Pick<AdminCustomerSummaryDto, 'name' | 'email' | 'phone' | 'status'>,
): string {
  if (customer.status === 'CLOSED') return 'Closed account';
  return customer.name?.trim() || customer.email || customer.phone || 'Unnamed customer';
}

/** Contact details are never shown for a closed account, whatever the response holds. */
export function contactOf(customer: Pick<AdminCustomerSummaryDto, 'email' | 'phone' | 'status'>): {
  email: string | null;
  phone: string | null;
} {
  return customer.status === 'CLOSED'
    ? { email: null, phone: null }
    : { email: customer.email, phone: customer.phone };
}

export function ordersHref(customerId: string): string {
  return `/orders?customerId=${encodeURIComponent(customerId)}`;
}

export function customerHref(customerId: string): string {
  return `/customers/view?id=${encodeURIComponent(customerId)}`;
}

/** The two refusals of `POST /admin/customers/{id}/status`, in the handoff's words. */
export const STATUS_REFUSALS: Readonly<Record<string, string>> = {
  STALE_RESOURCE: 'Someone else changed this customer. Reload to see the latest, then try again.',
  CUSTOMER_CLOSED: 'This customer closed their account, so it can’t be blocked or unblocked.',
};
