import { endpoint, requires } from '../endpoint';

/**
 * The payments module. Only the read-only needs-attention queue is wired: its stock-hold entries
 * matter while online payments are off. Every other payments route stays on hold (ADM-09).
 */
export const paymentsRoutes = {
  attention: endpoint('GET', '/admin/payments/attention', {
    access: requires('order.refund.read'),
  }),
} as const;
