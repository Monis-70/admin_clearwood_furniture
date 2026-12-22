'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Banknote, FileText, Undo2 } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useState } from 'react';

import type { AdminOrderDetailDto } from '@shared/types/order';

import { FormAlert } from '@/components/patterns/form/form-alert';
import { LazyConfirmDialog } from '@/components/patterns/lazy-confirm-dialog';
import { OnHoldNotice } from '@/components/patterns/on-hold-notice';
import { StatusBadge } from '@/components/patterns/status-badge';
import { Button } from '@/components/ui/button';
import { isApiError } from '@/lib/api/errors';
import { useIdempotencyKey } from '@/lib/api/idempotency';
import { ordersRoutes } from '@/lib/api/routes/orders';
import { refundsRoutes } from '@/lib/api/routes/refunds';
import { useSession } from '@/lib/auth/session';
import { formatDateTime } from '@/lib/format/datetime';
import { notifySuccess } from '@/lib/notify';
import { usePermissions } from '@/lib/permissions/use-permissions';

import { formatRupees } from '../catalog/model';

import { orderKeys, ordersApi } from './api';
import {
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS,
  PAYOUT_METHOD_LABELS,
  REFUND_REASON_LABELS,
  REFUND_STATUS,
  codCollectable,
  codCollectionText,
  codRefundable,
  orderAllows,
  deliveryRefundable,
  everyUnitRefunded,
  isCodRefund,
  refundDeliveryPaise,
} from './model';

const CodCollectedDialog = dynamic(
  () => import('./order-money-dialogs').then((m) => m.CodCollectedDialog),
  { ssr: false },
);
const RefundRequestDialog = dynamic(
  () => import('./order-money-dialogs').then((m) => m.RefundRequestDialog),
  { ssr: false },
);
const RefundPayoutDialog = dynamic(
  () => import('./order-money-dialogs').then((m) => m.RefundPayoutDialog),
  { ssr: false },
);

type Payment = AdminOrderDetailDto['payments'][number];
type Refund = AdminOrderDetailDto['refunds'][number];
type Open =
  | { kind: 'cod' }
  | { kind: 'refund'; deliveryOnly: boolean }
  | { kind: 'approve'; refund: Refund }
  | { kind: 'payout'; refund: Refund }
  | { kind: 'creditNote'; refund: Refund }
  | null;

const methodOf = (p: Payment) =>
  p.method ? (PAYMENT_METHOD_LABELS[p.method] ?? p.method) : p.provider;

/** The order's payments and refunds: what came in, what went back and what is still to go. */
export function OrderPayments({ order }: { order: AdminOrderDetailDto }) {
  const { canCall } = usePermissions();
  const { state } = useSession();
  const queryClient = useQueryClient();
  const myId = state.status === 'authenticated' ? state.me.user.id : null;
  const [open, setOpen] = useState<Open>(null);
  const keyFor = useIdempotencyKey();
  // ADM-50: a credit note refusal is kept on its refund and never retried from here.
  const [refused, setRefused] = useState<Record<string, unknown>>({});
  const approve = useMutation({
    mutationFn: (refund: Refund) => ordersApi.approveRefund(refund.id),
    onSuccess: (_, refund) => {
      notifySuccess(`Refund ${refund.refundNumber} approved`);
      void queryClient.invalidateQueries({ queryKey: orderKeys.all });
    },
  });
  const creditNote = useMutation({
    mutationFn: (refund: Refund) =>
      ordersApi.issueCreditNote(refund.id, keyFor({ creditNote: refund.id })),
    onSuccess: (document) => {
      notifySuccess(`Credit note ${document.documentNumber ?? ''} is on the order's documents`);
      void queryClient.invalidateQueries({ queryKey: orderKeys.documents(order.orderNumber) });
    },
  });
  // Online money goes back only through the payment gateway, which starts later (L3, UX-43).
  const online =
    order.payments.some((p) => p.provider !== 'COD' && p.capturedPaise > 0) ||
    order.refunds.some((r) => !isCodRefund(order, r));
  // L6 (1b65de5): only while the API lists REFUND; online refunds stay on hold (pass 5, L3).
  const mayRefund =
    canCall(ordersRoutes.requestRefund) && orderAllows(order, 'REFUND') && codRefundable(order);
  return (
    <div className="flex flex-col gap-6">
      {online ? <OnHoldNotice domain="refunds" /> : null}
      <section aria-labelledby="order-payment-list" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="order-payment-list" className="text-base font-semibold">
            Payments
          </h2>
          {canCall(ordersRoutes.codCollected) && codCollectable(order) ? (
            <Button onClick={() => setOpen({ kind: 'cod' })}>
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
                  {p.provider === 'COD' && p.capturedPaise > 0 ? (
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="order-refunds" className="text-base font-semibold">
            Refunds
          </h2>
          <div className="flex flex-wrap gap-2">
            {mayRefund && !everyUnitRefunded(order) ? (
              <Button onClick={() => setOpen({ kind: 'refund', deliveryOnly: false })}>
                <Undo2 aria-hidden />
                Raise a refund
              </Button>
            ) : null}
            {mayRefund && deliveryRefundable(order) ? (
              <Button
                variant="outline"
                onClick={() => setOpen({ kind: 'refund', deliveryOnly: true })}
              >
                Refund delivery charge
              </Button>
            ) : null}
          </div>
        </div>
        {order.refunds.length === 0 ? (
          <p className="text-sm text-muted-foreground">No refund has been asked for.</p>
        ) : (
          <ul aria-label="Refunds" className="flex flex-col divide-y rounded-md border">
            {order.refunds.map((r) => (
              <RefundRow
                key={r.id}
                order={order}
                refund={r}
                onApprove={
                  canCall(refundsRoutes.approve)
                    ? () => setOpen({ kind: 'approve', refund: r })
                    : null
                }
                onPay={
                  canCall(refundsRoutes.execute)
                    ? () => setOpen({ kind: 'payout', refund: r })
                    : null
                }
                onCreditNote={
                  canCall(refundsRoutes.creditNote) && !(r.id in refused)
                    ? () => setOpen({ kind: 'creditNote', refund: r })
                    : null
                }
                refusal={refused[r.id] ?? null}
              />
            ))}
          </ul>
        )}
      </section>
      {open?.kind === 'cod' ? (
        <CodCollectedDialog order={order} onClose={() => setOpen(null)} />
      ) : null}
      {open?.kind === 'refund' ? (
        <RefundRequestDialog
          order={order}
          deliveryOnly={open.deliveryOnly}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === 'payout' ? (
        <RefundPayoutDialog order={order} refund={open.refund} onClose={() => setOpen(null)} />
      ) : null}
      {open?.kind === 'approve' ? (
        <LazyConfirmDialog
          open
          onOpenChange={(next) => (next ? undefined : setOpen(null))}
          title={`Approve refund ${open.refund.refundNumber}?`}
          description={`Approving fixes ${formatRupees(open.refund.amountPaise)} for payout. It moves no money: pay the customer, then record the payout.`}
          confirmLabel="Approve refund"
          onConfirm={async () => {
            await approve.mutateAsync(open.refund);
          }}
        />
      ) : null}
      {open?.kind === 'creditNote' ? (
        <LazyConfirmDialog
          open
          onOpenChange={(next) => (next ? undefined : setOpen(null))}
          title={`Issue the credit note for refund ${open.refund.refundNumber}?`}
          description="It gets the next credit note number for good and states the goods, delivery and rounding the refund gave back, as booked. A refund has one credit note: if this one has it already, nothing new is issued."
          confirmLabel="Issue credit note"
          onConfirm={async () => {
            const refund = open.refund;
            try {
              await creditNote.mutateAsync(refund);
            } catch (error) {
              // Its refusals say what to check; asking again would only repeat them.
              if (isApiError(error) && error.code.startsWith('CREDIT_NOTE_')) {
                setRefused((all) => ({ ...all, [refund.id]: error }));
                return;
              }
              throw error;
            }
          }}
        />
      ) : null}
    </div>
  );
}

/** One refund: what goes back, its parts, how it was paid, and what can be done next. */
function RefundRow({
  order,
  refund: r,
  onApprove,
  onPay,
  onCreditNote,
  refusal,
}: {
  order: AdminOrderDetailDto;
  refund: Refund;
  onApprove: (() => void) | null;
  onPay: (() => void) | null;
  onCreditNote: (() => void) | null;
  refusal: unknown;
}) {
  const cod = isCodRefund(order, r);
  const delivery = refundDeliveryPaise(r);
  return (
    <li className="flex flex-col gap-1 px-4 py-3 text-sm">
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
      {delivery > 0 || r.roundingPaise !== 0 ? (
        <span className="text-muted-foreground">
          {[
            delivery > 0 ? `Delivery ${formatRupees(delivery)}` : null,
            r.roundingPaise !== 0 ? `Rounding ${formatRupees(r.roundingPaise)}` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      ) : null}
      {r.payoutMethod ? (
        <span>
          Paid by {PAYOUT_METHOD_LABELS[r.payoutMethod]}
          {r.payoutReference ? `, reference ${r.payoutReference}` : ''}
          {r.processedAt ? ` · recorded ${formatDateTime(r.processedAt)}` : ''}
        </span>
      ) : r.processedAt ? (
        <span className="text-muted-foreground">Paid out {formatDateTime(r.processedAt)}</span>
      ) : null}
      {r.errorDescription ? <span>{r.errorDescription}</span> : null}
      {cod && ((r.status === 'REQUESTED' && onApprove) || (CAN_PAY.has(r.status) && onPay)) ? (
        <span className="flex flex-wrap gap-2 pt-1">
          {r.status === 'REQUESTED' && onApprove ? (
            <Button
              size="sm"
              variant="outline"
              onClick={onApprove}
              aria-label={`Approve refund ${r.refundNumber}`}
            >
              Approve
            </Button>
          ) : null}
          {CAN_PAY.has(r.status) && onPay ? (
            <Button
              size="sm"
              onClick={onPay}
              aria-label={`Record payout of refund ${r.refundNumber}`}
            >
              <Banknote aria-hidden />
              Record payout
            </Button>
          ) : null}
        </span>
      ) : null}
      {!cod && r.status !== 'PROCESSED' && r.status !== 'REJECTED' && r.status !== 'CANCELLED' ? (
        <span className="text-muted-foreground">
          An online refund: it is paid once online payment starts.
        </span>
      ) : null}
      {r.status === 'PROCESSED' && onCreditNote ? (
        <span className="pt-1">
          <Button
            size="sm"
            variant="outline"
            onClick={onCreditNote}
            aria-label={`Issue credit note for refund ${r.refundNumber}`}
          >
            <FileText aria-hidden />
            Issue credit note
          </Button>
        </span>
      ) : null}
      {refusal ? <FormAlert error={refusal} /> : null}
    </li>
  );
}

/** A cash-on-delivery refund is paid once approved, or again after a failed attempt. */
const CAN_PAY: ReadonlySet<string> = new Set(['APPROVED', 'FAILED']);
