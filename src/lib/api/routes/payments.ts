import { endpoint, requires } from '../endpoint';

/**
 * The payments module. Wired: the needs-attention queue (its stock-hold entries matter while online
 * payments are off) and the payment settings (A-037: every field is in effect). Split accounts and
 * rules, webhooks and reversal retries stay on hold until online payment starts (lead decision L3).
 */
export const paymentsRoutes = {
  attention: endpoint('GET', '/admin/payments/attention', {
    access: requires('order.refund.read'),
  }),
  settings: endpoint('GET', '/admin/payments/settings', {
    access: requires('payment.settings.read'),
  }),
  updateSettings: endpoint('PUT', '/admin/payments/settings', {
    access: requires('payment.settings.update'),
  }),
} as const;
