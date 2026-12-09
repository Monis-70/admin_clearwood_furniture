'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import type { CodPayoutMethod, RefundReason } from '@shared/enums';
import type { AdminOrderDetailDto } from '@shared/types/order';

import { FormAlert } from '@/components/patterns/form/form-alert';
import { SectionLoader } from '@/components/patterns/states';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { refundExecuteLimits, refundRequestLimits } from '@/config/limits/fulfilment';
import { codCollectedLimits } from '@/config/limits/order';
import { useDebouncedValue } from '@/hooks/use-browser';
import { useIdempotencyKey } from '@/lib/api/idempotency';
import { notifySuccess } from '@/lib/notify';
import { mapServerErrors, refusedRow } from '@/lib/validation/server-errors';

import { formatRupees } from '../catalog/model';

import { orderKeys, ordersApi, type RefundPreview, type RefundRequestBody } from './api';
import { Frame } from './dialog-frame';
import { PAYOUT_METHOD_LABELS, REFUND_REASON_LABELS } from './model';

/**
 * "Record cash collected" (ADM-13, A-038): the crew or courier brought the cash. The amount is the
 * order's amount due, shown for confirmation and sent with the request, so the server refuses it
 * if the due changed meanwhile. One Idempotency-Key per attempt: a retry of the same input reuses
 * it, so the cash is recorded once.
 */
export function CodCollectedDialog({
  order,
  onClose,
}: {
  order: AdminOrderDetailDto;
  onClose(): void;
}) {
  const queryClient = useQueryClient();
  const keyFor = useIdempotencyKey();
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [typed, setTyped] = useState('');
  const due = order.order.duePaise;
  const record = useMutation({
    mutationFn: () => {
      const body = {
        amountPaise: due,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      };
      return ordersApi.codCollected(order.id, body, keyFor({ cod: order.id, ...body }));
    },
    onSuccess: (done) => {
      notifySuccess(`${formatRupees(done.amountPaise)} in cash recorded for ${done.orderNumber}`);
      void queryClient.invalidateQueries({ queryKey: orderKeys.all });
      onClose();
    },
  });
  const busy = record.isPending;
  return (
    <Frame
      title={`Record cash collected for ${order.orderNumber}`}
      description="The crew or courier handed over this order's cash. Recording it marks the order as paid; it changes no status or stock, and it cannot be undone here."
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            onClick={() => record.mutate()}
            loading={busy}
            disabled={typed.trim() !== order.orderNumber}
          >
            <Banknote aria-hidden />
            Record {formatRupees(due)} collected
          </Button>
        </>
      }
    >
      <FormAlert error={record.error} />
      <div className="flex flex-col gap-3">
        <p className="flex flex-col rounded-md border px-4 py-3">
          <span className="text-sm text-muted-foreground">Amount due, to be recorded</span>
          <span className="tabular text-2xl font-semibold">{formatRupees(due)}</span>
        </p>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cod-reference">Reference (optional)</Label>
          <Input
            id="cod-reference"
            maxLength={codCollectedLimits.reference}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            aria-describedby="cod-reference-help"
            autoComplete="off"
          />
          <p id="cod-reference-help" className="text-xs text-muted-foreground">
            Collection run, receipt or deposit slip number.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cod-note">Note (optional)</Label>
          <Textarea
            id="cod-note"
            rows={2}
            maxLength={codCollectedLimits.note}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cod-confirm">Type {order.orderNumber} to confirm</Label>
          <Input
            id="cod-confirm"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
          />
        </div>
      </div>
    </Frame>
  );
}

type OrderRefund = AdminOrderDetailDto['refunds'][number];

/** What a preview sends: what goes back, never the words around it (they move no money). */
const previewOf = (body: RefundRequestBody): RefundRequestBody => ({
  lines: body.lines,
  reason: 'CUSTOMER_REQUEST',
  ...(body.includeShipping ? { includeShipping: true } : {}),
});

/** The API's preview as it comes: each line, the delivery charge and rounding when they go back. */
function PreviewFigures({
  order,
  preview,
}: {
  order: AdminOrderDetailDto;
  preview: RefundPreview;
}) {
  const c = preview.computation;
  const delivery =
    c.shippingPaise + c.shippingCgstPaise + c.shippingSgstPaise + c.shippingIgstPaise;
  const nameOf = (id: string) => order.order.items.find((i) => i.id === id)?.productName ?? id;
  return (
    <section
      aria-label="What goes back"
      className="flex flex-col gap-2 rounded-md border px-4 py-3 text-sm"
    >
      <dl className="flex flex-col gap-1">
        {c.lines.map((line) => (
          <div key={line.orderItemId} className="flex justify-between gap-4">
            <dt>
              {nameOf(line.orderItemId)} × {line.qty}
            </dt>
            <dd className="tabular">{formatRupees(line.amountPaise)}</dd>
          </div>
        ))}
        {delivery > 0 ? (
          <div className="flex justify-between gap-4">
            <dt>Delivery charge</dt>
            <dd className="tabular">{formatRupees(delivery)}</dd>
          </div>
        ) : null}
        {c.roundingPaise !== 0 ? (
          <div className="flex justify-between gap-4">
            <dt>Rounding</dt>
            <dd className="tabular">{formatRupees(c.roundingPaise)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-4 border-t pt-1 font-semibold">
          <dt>Refund total</dt>
          <dd className="tabular">{formatRupees(c.totalPaise)}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">
        GST included: {formatRupees(c.taxPaise)}.
        {c.isFullRefund ? ' This refund closes out the order.' : ''}
      </p>
      {preview.blockedReason ? (
        <p>It can be asked for, but not paid yet: {preview.blockedReason}</p>
      ) : null}
    </section>
  );
}

/**
 * b6a8017: the line a refused refund names (`lines.N.qty`, `lines.N.orderItemId`). N counts the
 * lines sent (only those with units), so it is read against the body sent, never the table.
 */
function refusedLine(
  error: unknown,
  sent: readonly { orderItemId: string }[] | undefined,
): { itemId: string; message: string } | null {
  const found = refusedRow(mapServerErrors(error)?.fields ?? {}, 'lines', sent);
  return found ? { itemId: found.row.orderItemId, message: found.message } : null;
}

/**
 * Ask for a refund of a cash-on-delivery order (ADM-09). What goes back is chosen in units, and the
 * delivery charge; the money is the API's, previewed as the choice settles. Nothing is paid here:
 * the refund is approved, the customer paid, then the payout recorded.
 */
export function RefundRequestDialog({
  order,
  deliveryOnly = false,
  onClose,
}: {
  order: AdminOrderDetailDto;
  /** A-036: every unit went back; this refund returns the delivery charge (`lines: []`). */
  deliveryOnly?: boolean;
  onClose(): void;
}) {
  const queryClient = useQueryClient();
  const keyFor = useIdempotencyKey();
  const [qty, setQty] = useState<Record<string, string>>({});
  const [includeShipping, setIncludeShipping] = useState(deliveryOnly);
  const [reason, setReason] = useState<RefundReason>('CUSTOMER_REQUEST');
  const [note, setNote] = useState('');
  const raw = (id: string) => (qty[id] ?? '').trim();
  const wrong = order.order.items.filter((item) => {
    const n = Number(raw(item.id) || '0');
    return !Number.isInteger(n) || n < 0;
  });
  const lines = deliveryOnly
    ? []
    : order.order.items.flatMap((item) => {
        const n = Number(raw(item.id) || '0');
        return Number.isInteger(n) && n > 0 ? [{ orderItemId: item.id, qty: n }] : [];
      });
  const body: RefundRequestBody = {
    lines,
    reason,
    ...(note.trim() ? { note: note.trim() } : {}),
    ...(includeShipping ? { includeShipping: true } : {}),
  };
  const chosen = deliveryOnly || lines.length > 0;
  // Debounced as text: a fresh object each render would re-arm the timer for ever.
  const wantedKey = JSON.stringify(previewOf(body));
  const settledKey = useDebouncedValue(wantedKey, 400);
  const settled = useMemo(() => JSON.parse(settledKey) as RefundRequestBody, [settledKey]);
  const preview = useQuery({
    queryKey: orderKeys.refundPreview(order.orderNumber, settled),
    queryFn: ({ signal }) => ordersApi.refundPreview(order.orderNumber, settled, signal),
    enabled: wrong.length === 0 && (deliveryOnly || settled.lines.length > 0),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const upToDate =
    settledKey === wantedKey &&
    preview.isSuccess &&
    !preview.isPlaceholderData &&
    !preview.isFetching;
  const ask = useMutation({
    mutationFn: (sent: RefundRequestBody) =>
      ordersApi.requestRefund(order.orderNumber, sent, keyFor({ refund: order.id, ...sent })),
    onSuccess: (refund) => {
      notifySuccess(`Refund ${refund.refundNumber} asked for: ${formatRupees(refund.amountPaise)}`);
      void queryClient.invalidateQueries({ queryKey: orderKeys.all });
      onClose();
    },
  });
  const busy = ask.isPending;
  // L4: a refused line shows on its line; the request's refusal takes focus there.
  const askRefused = refusedLine(ask.error, ask.variables?.lines);
  const previewRefused = preview.isFetching ? null : refusedLine(preview.error, settled.lines);
  const refused = askRefused ?? previewRefused;
  const askRefusedId = askRefused?.itemId;
  useEffect(() => {
    if (askRefusedId) document.getElementById(`refund-qty-${askRefusedId}`)?.focus();
  }, [askRefusedId, ask.error]);
  return (
    <Frame
      wide
      title={
        deliveryOnly
          ? `Refund the delivery charge of ${order.orderNumber}`
          : `Refund ${order.orderNumber}`
      }
      description="Nothing is paid now: next, the refund is approved, the customer paid, and the payout recorded. A refund asked for cannot be withdrawn here."
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            onClick={() => ask.mutate(body)}
            loading={busy}
            disabled={!chosen || wrong.length > 0 || !upToDate}
          >
            <Undo2 aria-hidden />
            Ask for this refund
          </Button>
        </>
      }
    >
      <FormAlert error={askRefused ? null : ask.error} />
      <div className="flex flex-col gap-3">
        {deliveryOnly ? (
          <p className="text-sm">
            Every unit has gone back. This refund returns the delivery charge with its GST.
          </p>
        ) : (
          <table className="w-full text-sm">
            <caption className="sr-only">Units to refund</caption>
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-1 font-medium">Item</th>
                <th className="py-1 text-right font-medium">Refunded already</th>
                <th className="py-1 text-right font-medium">Units to refund</th>
              </tr>
            </thead>
            <tbody>
              {order.order.items.map((item) => {
                const refusal = refused?.itemId === item.id ? refused.message : null;
                return (
                  <tr key={item.id} className="border-t">
                    <td className="py-1.5">
                      {item.productName}
                      <span className="block text-xs text-muted-foreground">
                        {[item.variantName, item.sku].filter(Boolean).join(' · ')}
                      </span>
                    </td>
                    <td className="tabular py-1.5 text-right">
                      {item.refundedQty} of {item.qty}
                      {item.cancelledQty ? ` (${item.cancelledQty} cancelled)` : ''}
                    </td>
                    <td className="py-1.5 text-right">
                      <Input
                        id={`refund-qty-${item.id}`}
                        aria-label={`Units of ${item.productName} to refund`}
                        aria-invalid={refusal ? true : undefined}
                        aria-describedby={refusal ? `refund-qty-${item.id}-error` : undefined}
                        inputMode="numeric"
                        className="ml-auto w-20 text-right"
                        value={qty[item.id] ?? ''}
                        placeholder="0"
                        onChange={(e) => {
                          ask.reset();
                          setQty((q) => ({ ...q, [item.id]: e.target.value }));
                        }}
                      />
                      {refusal ? (
                        <p
                          id={`refund-qty-${item.id}-error`}
                          className="mt-1 text-xs font-medium text-destructive"
                        >
                          {refusal}
                        </p>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {wrong.length > 0 ? (
          <p className="text-sm text-destructive">Units are whole numbers.</p>
        ) : null}
        {deliveryOnly ? null : (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={includeShipping}
              onChange={(e) => setIncludeShipping(e.target.checked)}
            />
            <span>
              Include the delivery charge
              <span className="block text-xs text-muted-foreground">
                Left unticked, it goes back only with the refund that closes the order.
              </span>
            </span>
          </label>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="refund-reason">Reason</Label>
            <NativeSelect
              id="refund-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value as RefundReason)}
            >
              {Object.entries(REFUND_REASON_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="refund-note">Note (optional)</Label>
            <Textarea
              id="refund-note"
              rows={2}
              maxLength={refundRequestLimits.note}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>
        {!chosen ? (
          <p className="text-sm text-muted-foreground">
            Choose the units that go back to see what the refund comes to.
          </p>
        ) : previewRefused ? (
          <p className="text-sm text-muted-foreground">
            Fix the line marked above to see what the refund comes to.
          </p>
        ) : preview.error ? (
          <FormAlert error={preview.error} />
        ) : preview.data ? (
          <PreviewFigures order={order} preview={preview.data} />
        ) : (
          <SectionLoader label="Working out the refund…" />
        )}
      </div>
    </Frame>
  );
}

/** The shared schema's rule for a payout reference (refundExecuteSchema, A-038). */
const PAYOUT_REFERENCE = /^[A-Za-z0-9-]{6,35}$/;

/**
 * "Record payout" of a cash-on-delivery refund (A-038): staff pay the customer by bank transfer or
 * UPI outside the system, then record how and the payment reference (UTR). No bank detail is asked
 * for or kept. One Idempotency-Key per attempt.
 */
export function RefundPayoutDialog({
  order,
  refund,
  onClose,
}: {
  order: AdminOrderDetailDto;
  refund: OrderRefund;
  onClose(): void;
}) {
  const queryClient = useQueryClient();
  const keyFor = useIdempotencyKey();
  const [method, setMethod] = useState<CodPayoutMethod | null>(null);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [typed, setTyped] = useState('');
  const pay = useMutation({
    mutationFn: () => {
      const body = {
        payout: { method: method!, reference: reference.trim() },
        ...(note.trim() ? { note: note.trim() } : {}),
      };
      return ordersApi.payRefund(refund.id, body, keyFor({ pay: refund.id, ...body }));
    },
    onSuccess: () => {
      notifySuccess(
        `Payout of ${formatRupees(refund.amountPaise)} recorded for refund ${refund.refundNumber}`,
      );
      void queryClient.invalidateQueries({ queryKey: orderKeys.all });
      onClose();
    },
  });
  const busy = pay.isPending;
  const referenceOk = PAYOUT_REFERENCE.test(reference.trim());
  return (
    <Frame
      title={`Record the payout of refund ${refund.refundNumber}`}
      description="Pay the customer first, then record it here: the system does not move cash-on-delivery money."
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            onClick={() => pay.mutate()}
            loading={busy}
            disabled={!method || !referenceOk || typed.trim() !== order.orderNumber}
          >
            <Banknote aria-hidden />
            Record payout
          </Button>
        </>
      }
    >
      <FormAlert error={pay.error} />
      <div className="flex flex-col gap-3">
        <p className="flex flex-col rounded-md border px-4 py-3">
          <span className="text-sm text-muted-foreground">Paid back to the customer</span>
          <span className="tabular text-2xl font-semibold">{formatRupees(refund.amountPaise)}</span>
        </p>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">How did you pay the customer?</legend>
          {(Object.entries(PAYOUT_METHOD_LABELS) as [CodPayoutMethod, string][]).map(
            ([value, label]) => (
              <label key={value} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="payout-method"
                  className="size-4 accent-primary"
                  checked={method === value}
                  onChange={() => setMethod(value)}
                />
                {label}
              </label>
            ),
          )}
        </fieldset>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="payout-reference">Payment reference (UTR)</Label>
          <Input
            id="payout-reference"
            maxLength={35}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            aria-describedby="payout-reference-help"
            aria-invalid={reference.trim() !== '' && !referenceOk}
            autoComplete="off"
          />
          <p id="payout-reference-help" className="text-xs text-muted-foreground">
            6 to 35 letters, digits or dashes, as your bank or UPI app shows it. Record only the
            reference, never the customer&apos;s bank details.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="payout-note">Note (optional)</Label>
          <Textarea
            id="payout-note"
            rows={2}
            maxLength={refundExecuteLimits.note}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <Alert tone="warning" title="This cannot be undone">
          Recording the payout marks the refund paid and books it on the order.
        </Alert>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="payout-confirm">Type {order.orderNumber} to confirm</Label>
          <Input
            id="payout-confirm"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
          />
        </div>
      </div>
    </Frame>
  );
}
