import { endpoints } from '../../src/lib/api/endpoints';
import type { FakeApi } from '../fake-api';

/** The fixture world for the orders, shipments and payments registry modules. */
export function registerOrders(api: FakeApi): void {
  api.serve(endpoints.payments.attention, ({ variant }) => ({
    data:
      variant === 'empty' ? { stock: [], refunds: [], reversals: [], total: 0 } : ATTENTION_QUEUE,
  }));
}

/** `GET /admin/payments/attention` as the backend answers it at the pinned commit. */
const ATTENTION_QUEUE = {
  stock: [
    {
      id: 'res_1',
      orderNumber: 'CW-260925-0001',
      orderStatus: 'CONFIRMED',
      variantId: 'var_1',
      qty: 2,
      status: 'RESERVED',
      reason:
        'The order is confirmed but this stock was never taken off. The reconciliation sweep retries it; if it keeps failing, check the variant.',
    },
  ],
  refunds: [
    {
      id: 'ref_1',
      refundNumber: 'CW-260925-0002/R01',
      orderNumber: 'CW-260925-0002',
      status: 'REQUESTED',
      amountPaise: 2_499_900,
      executionAttempt: 0,
      executionLockedAt: null,
      providerRefundId: null,
      capacityHeldPaise: 0,
      reason: 'The order is closed but still holds this money. Approve and execute the refund.',
      canRetry: false,
    },
  ],
  reversals: [
    {
      id: 'rev_1',
      refundNumber: null,
      status: 'FAILED',
      amountPaise: 50_000,
      error: null,
      canRetry: true,
    },
  ],
  total: 3,
};
