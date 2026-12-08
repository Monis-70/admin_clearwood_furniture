'use client';

import { Banknote } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useState } from 'react';

import type { AdminOrderDetailDto } from '@shared/types/order';

import { OnHoldNotice } from '@/components/patterns/on-hold-notice';
import { StatusBadge } from '@/components/patterns/status-badge';
import { Button } from '@/components/ui/button';
import { ordersRoutes } from '@/lib/api/routes/orders';
import { useSession } from '@/lib/auth/session';
import { formatDateTime } from '@/lib/format/datetime';
import { usePermissions } from '@/lib/permissions/use-permissions';

import { formatRupees } from '../catalog/model';

import {
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS,
  REFUND_REASON_LABELS,
  REFUND_STATUS,
  codCollectable,
  codCollectionText,
} from './model';

const CodCollectedDialog = dynamic(
  () => import('./order-money-dialogs').then((m) => m.CodCollectedDialog),
  { ssr: false },
);

type Payment = AdminOrderDetailDto['payments'][number];

const methodOf = (p: Payment) =>
  p.method ? (PAYMENT_METHOD_LABELS[p.method] ?? p.method) : p.provider;

/** The order's payments and refunds: what came in, what went back and what is still to go. */
export function OrderPayments({ order }: { order: AdminOrderDetailDto }) {
  const o = order.order;
  const { canCall } = usePermissions();
  const { state } = useSession();
  const myId = state.status === 'authenticated' ? state.me.user.id : null;
  const [dialog, setDialog] = useState<'cod' | null>(null);
  return (
    <div className="flex flex-col gap-6">
      {/* Refunds only matter once money was paid. */}
      {o.paidPaise > 0 || order.refunds.length > 0 ? <OnHoldNotice domain="refunds" /> : null}
      <section aria-labelledby="order-payment-list" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="order-payment-list" className="text-base font-semibold">
            Payments
          </h2>
          {canCall(ordersRoutes.codCollected) && codCollectable(order) ? (
            <Button onClick={() => setDialog('cod')}>
              <Banknote aria-hidden />
              Record cash collected
            </Button>
          ) : null}
        </div>
        {order.payments.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No payment recorded (cash on delivery is collected by the courier).
          </p>
        ) : (
          <ul aria-label="Payments" className="flex flex-col divide-y rounded-md border">
            {order.payments.map((p) => {
              const cod = codCollectionText(order, p);
              return (
                <li key={p.id} className="flex flex-col gap-1 px-4 py-3 text-sm">
                  <span className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={p.status} registry={PAYMENT_STATUS} />
                    <span className="tabular font-medium">{formatRupees(p.amountPaise)}</span>
                    <span>{methodOf(p)}</span>
                    {order.payments.length > 1 ? (
                      <span className="text-muted-foreground">Attempt {p.attemptNumber}</span>
                    ) : null}
                  </span>
                  {cod ? <span>{cod}</span> : null}
                  {p.provider === 'COD' && p.status === 'CAPTURED' ? (
                    <span className="text-muted-foreground">
                      {p.collectedById !== null && p.collectedById === myId
                        ? 'Recorded by you.'
                        : 'Recorded by another admin: History names them.'}
                    </span>
                  ) : p.capturedAt ? (
                    <span className="text-muted-foreground">
                      Received {formatDateTime(p.capturedAt)}
                    </span>
                  ) : null}
                  {p.status === 'FAILED' && p.errorDescription ? (
                    <span>{p.errorDescription}</span>
                  ) : null}
                </li>
              );
            })}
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
      {dialog === 'cod' ? (
        <CodCollectedDialog order={order} onClose={() => setDialog(null)} />
      ) : null}
    </div>
  );
}
