'use client';

import type { AdminOrderDetailDto } from '@shared/types/order';

import { OnHoldNotice } from '@/components/patterns/on-hold-notice';
import { StatusBadge } from '@/components/patterns/status-badge';
import { formatDateTime } from '@/lib/format/datetime';

import { formatRupees } from '../catalog/model';

import {
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS,
  REFUND_REASON_LABELS,
  REFUND_STATUS,
} from './model';

type Payment = AdminOrderDetailDto['payments'][number];

const methodOf = (p: Payment) =>
  p.method ? (PAYMENT_METHOD_LABELS[p.method] ?? p.method) : p.provider;

/** The order's payments and refunds: what came in, what went back and what is still to go. */
export function OrderPayments({ order }: { order: AdminOrderDetailDto }) {
  const o = order.order;
  return (
    <div className="flex flex-col gap-6">
      {/* Refunds only matter once money was paid. */}
      {o.paidPaise > 0 || order.refunds.length > 0 ? <OnHoldNotice domain="refunds" /> : null}
      <section aria-labelledby="order-payment-list" className="flex flex-col gap-2">
        <h2 id="order-payment-list" className="text-base font-semibold">
          Payments
        </h2>
        {order.payments.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No payment recorded (cash on delivery is collected by the courier).
          </p>
        ) : (
          <ul aria-label="Payments" className="flex flex-col divide-y rounded-md border">
            {order.payments.map((p) => (
              <li key={p.id} className="flex flex-col gap-1 px-4 py-3 text-sm">
                <span className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={p.status} registry={PAYMENT_STATUS} />
                  <span className="tabular font-medium">{formatRupees(p.amountPaise)}</span>
                  <span>{methodOf(p)}</span>
                  {order.payments.length > 1 ? (
                    <span className="text-muted-foreground">Attempt {p.attemptNumber}</span>
                  ) : null}
                </span>
                {p.capturedAt ? (
                  <span className="text-muted-foreground">
                    Received {formatDateTime(p.capturedAt)}
                  </span>
                ) : null}
                {p.status === 'FAILED' && p.errorDescription ? (
                  <span>{p.errorDescription}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="order-refunds" className="flex flex-col gap-2">
        <h2 id="order-refunds" className="text-base font-semibold">
          Refunds
        </h2>
        {order.refunds.length === 0 ? (
          <p className="text-sm text-muted-foreground">No refund has been asked for.</p>
        ) : (
          <ul aria-label="Refunds" className="flex flex-col divide-y rounded-md border">
            {order.refunds.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 px-4 py-3 text-sm">
                <span className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={r.status} registry={REFUND_STATUS} />
                  <span className="tabular font-medium">{formatRupees(r.amountPaise)}</span>
                  <span className="font-mono text-xs">{r.refundNumber}</span>
                </span>
                <span className="text-muted-foreground">
                  {REFUND_REASON_LABELS[r.reason] ?? r.reason}
                  {r.createdAt ? ` · asked ${formatDateTime(r.createdAt)}` : ''}
                </span>
                {r.reasonNote ? <span className="whitespace-pre-wrap">{r.reasonNote}</span> : null}
                {r.errorDescription ? <span>{r.errorDescription}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
