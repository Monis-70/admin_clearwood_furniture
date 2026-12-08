import { endpoint, requires } from '../endpoint';

/**
 * A refund once raised (ADM-09): approved, then paid. Only cash-on-delivery refunds are paid from the
 * admin (their payout is recorded); an online refund waits for the payment gateway (lead decision
 * L3, pass 5).
 */
export const refundsRoutes = {
  approve: endpoint('POST', '/admin/refunds/{id}/approve', {
    access: requires('order.refund.approve'),
  }),
  execute: endpoint('POST', '/admin/refunds/{id}/execute', {
    access: requires('order.refund.approve'),
    idempotent: true,
  }),
  // ADM-50: one credit note per processed refund; asking again answers the one issued.
  creditNote: endpoint('POST', '/admin/refunds/{id}/credit-note', {
    access: requires('order.refund.approve'),
    idempotent: true,
  }),
} as const;
