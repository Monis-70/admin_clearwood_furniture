'use client';

import { useQuery } from '@tanstack/react-query';
import { Ban } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { shipmentCreateBodySchema } from '@shared/schemas/fulfilment';
import type { AdminOrderDetailDto } from '@shared/types/order';

import {
  FieldRefusal,
  refusedControl,
  useRefusalFocus,
} from '@/components/patterns/form/field-refusal';
import { FormAlert } from '@/components/patterns/form/form-alert';
import { OnHoldNotice } from '@/components/patterns/on-hold-notice';
import { ErrorState, SectionLoader } from '@/components/patterns/states';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { shipmentCreateLimits } from '@/config/limits/fulfilment';
import { adminOrderStatusLimits, orderCancelLimits } from '@/config/limits/order';
import { ApiError } from '@/lib/api/errors';
import { useIdempotencyKey } from '@/lib/api/idempotency';
import { notifySuccess } from '@/lib/notify';
import { cachePolicy } from '@/lib/query/policies';
import { refusedRow, splitRefusal } from '@/lib/validation/server-errors';

import { orderKeys, ordersApi, type ShipmentRemainingLine } from './api';
import { Frame } from './dialog-frame';
import {
  ORDER_STATUS,
  REFUND_REASON_LABELS,
  allowedFrom,
  cancelBlockedText,
  codPaymentOf,
  orderStatusChoices,
  viewHref,
} from './model';

/** 86aab16: the parcel an order follows, when the status route refuses ORDER_FOLLOWS_PARCELS. */
function followedParcel(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.code !== 'ORDER_FOLLOWS_PARCELS') return null;
  const parcel = (error.details as { shipmentNumber?: unknown } | null)?.shipmentNumber;
  return typeof parcel === 'string' ? parcel : null;
}

/** `details.action` of a 422 STATUS_REQUIRES_ACTION: the action that sets that status. */
function requiredAction(error: unknown): 'CANCEL' | 'REFUND' | null {
  if (!(error instanceof ApiError) || error.code !== 'STATUS_REQUIRES_ACTION') return null;
  const action = (error.details as { action?: unknown } | null)?.action;
  return action === 'CANCEL' || action === 'REFUND' ? action : null;
}

/** Move an order to another status; the server's state machine decides what is allowed. */
export function OrderStatusDialog({
  order,
  onClose,
  onDone,
  onUseCancel,
}: {
  order: AdminOrderDetailDto;
  onClose(): void;
  onDone(): void;
  /** Swaps this dialog for Cancel order (a refusal says to use it); absent without that permission. */
  onUseCancel?: () => void;
}) {
  const [status, setStatus] = useState('');
  const [note, setNote] = useState('');
  const [showNote, setShowNote] = useState(false);
  const [hide, setHide] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [allowed, setAllowed] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setError(null);
    setBusy(true);
    try {
      await ordersApi.setStatus(order.id, {
        status,
        ...(note.trim() ? { note: note.trim() } : {}),
        // A-200: unticked sends nothing (the change shows, its note stays with the team).
        ...(hide ? { isCustomerVisible: false } : showNote ? { isCustomerVisible: true } : {}),
      });
      notifySuccess(`Order ${order.orderNumber} is now ${ORDER_STATUS[status]?.label ?? status}`);
      onDone();
    } catch (e) {
      setAllowed(allowedFrom(e));
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  // b5bd676: STATUS_REQUIRES_ACTION names `status`; it shows under the choice, with its way on.
  const refusal = splitRefusal(error, ['status']);
  useRefusalFocus(error, refusal.fields.status ? 'order-status' : null);
  return (
    <Frame
      title={`Change the status of ${order.orderNumber}`}
      description={`Now: ${ORDER_STATUS[order.status]?.label ?? order.status}. The server allows only the next steps of the order's life and records who changed it.`}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!status}>
            Change status
          </Button>
        </>
      }
    >
      <FormAlert error={refusal.top} messages={refusal.messages} />
      {allowed ? (
        <p className="text-sm">
          From {ORDER_STATUS[order.status]?.label ?? order.status} the order can move to:{' '}
          {allowed.length
            ? allowed.map((s) => ORDER_STATUS[s]?.label ?? s).join(', ')
            : 'nothing (it is final)'}
          .
        </p>
      ) : null}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="order-status">New status</Label>
          <NativeSelect
            id="order-status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            {...refusedControl('order-status-refusal', refusal.fields.status, 'order-status-help')}
          >
            <option value="">Choose…</option>
            {/* L6: only the statuses the API allows now (CHANGE_STATUS's toStatuses). */}
            {orderStatusChoices(order).map((value) => (
              <option key={value} value={value}>
                {ORDER_STATUS[value]?.label ?? value}
                {ORDER_STATUS[value]?.description ? `: ${ORDER_STATUS[value].description}` : ''}
              </option>
            ))}
          </NativeSelect>
          <p id="order-status-help" className="text-xs text-muted-foreground">
            Only the steps the server allows now are offered. Cancelling, refunds and returns have
            their own actions.
          </p>
          <FieldRefusal id="order-status-refusal" message={refusal.fields.status} />
          {followedParcel(error) ? (
            <Link
              href={`/orders/shipments?n=${encodeURIComponent(followedParcel(error)!)}`}
              onClick={onClose}
              className="justify-self-start text-sm font-medium underline underline-offset-4"
            >
              Open parcel {followedParcel(error)}
            </Link>
          ) : null}
          {requiredAction(error) === 'CANCEL' && onUseCancel ? (
            order.order.cancellable ? (
              <Button variant="outline" className="justify-self-start" onClick={onUseCancel}>
                <Ban aria-hidden />
                Open Cancel order
              </Button>
            ) : (
              <p className="text-sm">{cancelBlockedText(order.order.cancelBlockedReason)}</p>
            )
          ) : null}
          {requiredAction(error) === 'REFUND' ? (
            <Link
              href={viewHref(order.id, 'payments')}
              onClick={onClose}
              className="justify-self-start text-sm font-medium underline underline-offset-4"
            >
              Go to the order&apos;s refunds
            </Link>
          ) : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="order-note">Note (optional)</Label>
          <Textarea
            id="order-note"
            rows={2}
            maxLength={adminOrderStatusLimits.note}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <fieldset className="flex flex-col gap-1.5" aria-describedby="order-status-visibility">
          <legend className="sr-only">What the customer sees</legend>
          <p id="order-status-visibility" className="text-xs text-muted-foreground">
            The customer always sees the new status, never who changed it. Your note stays with the
            team unless you tick the box.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={showNote && !hide}
              disabled={hide}
              onChange={(e) => setShowNote(e.target.checked)}
            />
            Show this note to the customer
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={hide}
              onChange={(e) => setHide(e.target.checked)}
            />
            Hide this change from the customer
          </label>
        </fieldset>
      </div>
    </Frame>
  );
}

/**
 * Cancel an order: stock is released; a paid order gets a refund request (a cash-on-delivery one
 * staff pay and record; an online one waits for the payment gateway).
 */
export function CancelOrderDialog({
  order,
  onClose,
  onDone,
}: {
  order: AdminOrderDetailDto;
  onClose(): void;
  onDone(): void;
}) {
  const [reason, setReason] = useState('CUSTOMER_REQUEST');
  const [note, setNote] = useState('');
  const [showReason, setShowReason] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const paid = order.paidPaise > 0;
  const paidInCash = paid && (codPaymentOf(order)?.capturedPaise ?? 0) > 0;
  const run = async () => {
    setError(null);
    setBusy(true);
    try {
      await ordersApi.cancel(order.id, {
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
        // A-200: the reason and note reach the customer only when ticked.
        ...(showReason ? { isCustomerVisible: true } : {}),
      });
      notifySuccess(`Order ${order.orderNumber} cancelled`);
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Frame
      title={`Cancel ${order.orderNumber}?`}
      description="The order stops, its stock is released and the customer is told. This cannot be undone."
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Keep the order
          </Button>
          <Button
            variant="destructive"
            onClick={() => void run()}
            loading={busy}
            disabled={typed.trim() !== order.orderNumber}
          >
            Cancel order
          </Button>
        </>
      }
    >
      <FormAlert error={error} />
      {paid && !paidInCash ? <OnHoldNotice domain="refunds" /> : null}
      {paid ? (
        <p className="text-sm">
          {paidInCash
            ? "This order's cash was recorded, so cancelling asks for a refund of it: approve it, pay the customer, then record the payout under Payments."
            : 'This order was paid online, so cancelling asks for a refund of it. The refund waits until online payment starts.'}
        </p>
      ) : null}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cancel-reason">Reason</Label>
          <NativeSelect
            id="cancel-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          >
            {Object.entries(REFUND_REASON_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cancel-note">Note (optional)</Label>
          <Textarea
            id="cancel-note"
            rows={2}
            maxLength={orderCancelLimits.note}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={showReason}
              onChange={(e) => setShowReason(e.target.checked)}
              aria-describedby="cancel-visibility"
            />
            Show the reason and note to the customer
          </label>
          <p id="cancel-visibility" className="pl-6 text-xs text-muted-foreground">
            The customer always sees that the order was cancelled. Unless you tick this, the reason
            and note stay with the team.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cancel-confirm">Type {order.orderNumber} to confirm</Label>
          <Input
            id="cancel-confirm"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
          />
        </div>
      </div>
    </Frame>
  );
}

/** The fields that book a manual parcel in the same step (UX-46). */
const BOOKING_FIELDS = ['courierName', 'awbNumber', 'trackingUrl'] as const;
type BookingField = (typeof BOOKING_FIELDS)[number];
const isBookingField = (value: unknown): value is BookingField =>
  BOOKING_FIELDS.includes(value as BookingField);

/**
 * Ship by hand (UX-46): a manual shipment for some or all items still to ship, booked in the same
 * step when the courier and its tracking number are given (with an optional https tracking link),
 * else a draft that takes its tracking number later. Courier booking is on hold. What is left to
 * ship is the server's `remaining` (units already in a packed parcel count as shipped), never a
 * figure worked out here.
 */
export function CreateShipmentDialog({
  order,
  onClose,
  onDone,
}: {
  order: AdminOrderDetailDto;
  onClose(): void;
  onDone(shipmentNumber: string): void;
}) {
  const left = useQuery({
    queryKey: orderKeys.shipmentsFor(order.orderNumber),
    queryFn: ({ signal }) => ordersApi.shipmentsFor(order.orderNumber, signal),
    ...cachePolicy.live,
  });
  const lines = (left.data?.remaining ?? []).filter((l) => l.remaining > 0);
  const [qty, setQty] = useState<Record<string, string>>({});
  const qtyOf = (l: ShipmentRemainingLine) => qty[l.orderItemId] ?? String(l.remaining);
  const keyFor = useIdempotencyKey();
  const [pkg, setPkg] = useState({
    weightGrams: '',
    lengthMm: '',
    widthMm: '',
    heightMm: '',
    packageCount: '',
  });
  const [note, setNote] = useState('');
  const [carrier, setCarrier] = useState({ courierName: '', awbNumber: '', trackingUrl: '' });
  const [checks, setChecks] = useState<Partial<Record<BookingField, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [sent, setSent] = useState<{ orderItemId: string; qty: number }[]>([]);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setProblem(null);
    setChecks({});
    setError(null);
    const items: { orderItemId: string; qty: number }[] = [];
    for (const l of lines) {
      const raw = qtyOf(l).trim();
      if (!raw || raw === '0') continue;
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1)
        return setProblem(`${l.productName}: a whole number of items.`);
      items.push({ orderItemId: l.orderItemId, qty: n });
    }
    if (items.length === 0) return setProblem('Choose at least one item to ship.');
    const packageBody: Record<string, number> = {};
    for (const [k, v] of Object.entries(pkg)) {
      if (!v.trim()) continue;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1)
        return setProblem('Package sizes are whole numbers above zero.');
      packageBody[k] = n;
    }
    const booking = Object.fromEntries(
      BOOKING_FIELDS.filter((key) => carrier[key].trim()).map((key) => [key, carrier[key].trim()]),
    );
    const body = {
      manual: true,
      items,
      ...(Object.keys(packageBody).length ? { package: packageBody } : {}),
      ...booking,
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    // The API's own check (shipmentCreateBodySchema): a courier and its AWB together.
    const checked = shipmentCreateBodySchema.safeParse(body);
    if (!checked.success) {
      const onField: Partial<Record<BookingField, string>> = {};
      for (const issue of checked.error.issues) {
        const field = issue.path[0];
        if (isBookingField(field)) onField[field] ??= issue.message;
        else return setProblem(issue.message);
      }
      return setChecks(onField);
    }
    setBusy(true);
    try {
      const shipment = await ordersApi.createShipment(order.orderNumber, body, keyFor(body));
      notifySuccess(`Shipment ${shipment.shipmentNumber} created`);
      onDone(shipment.shipmentNumber);
    } catch (e) {
      setSent(items);
      setError(e);
      void left.refetch();
    } finally {
      setBusy(false);
    }
  };

  const nothingLeft = left.isSuccess && lines.length === 0;
  // b5bd676: `items.N` counts the items sent (an empty quantity is not sent), so it is read against
  // them; a row no longer listed after the re-read keeps the refusal at the top.
  const refusal = splitRefusal(error, [
    ...sent.flatMap((_, i) => [`items.${i}.qty`, `items.${i}.orderItemId`]),
    ...BOOKING_FIELDS,
  ]);
  const named = refusedRow(refusal.fields, 'items', sent);
  const onRow = named && lines.some((l) => l.orderItemId === named.row.orderItemId) ? named : null;
  // AWB_TAKEN and the booking's other refusals name their field (8e0b91c).
  const bookingRefusal = (field: BookingField) => checks[field] ?? refusal.fields[field] ?? null;
  const refusedBooking = BOOKING_FIELDS.find((field) => refusal.fields[field]);
  useRefusalFocus(
    error,
    onRow ? `ship-qty-${onRow.row.orderItemId}` : refusedBooking ? `ship-${refusedBooking}` : null,
  );
  return (
    <Frame
      wide
      title={`Ship items from ${order.orderNumber}`}
      description="Records a parcel you arranged yourself. Give its courier and tracking number to book it now, or add the tracking number on the parcel afterwards."
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {nothingLeft ? 'Close' : 'Cancel'}
          </Button>
          {left.isSuccess && !nothingLeft ? (
            <Button onClick={() => void run()} loading={busy}>
              Create shipment
            </Button>
          ) : null}
        </>
      }
    >
      <OnHoldNotice domain="shipping" />
      {left.isPending ? (
        <SectionLoader label="Loading what is left to ship…" />
      ) : left.error ? (
        <ErrorState error={left.error} onRetry={() => void left.refetch()} compact />
      ) : nothingLeft ? (
        <Alert tone="info" title="Nothing left to ship">
          Every item on this order is already in a parcel, was cancelled or was refunded before
          dispatch.
        </Alert>
      ) : (
        <>
          <FormAlert
            error={onRow || refusedBooking ? refusal.top : error}
            messages={[
              ...(problem ? [problem] : []),
              ...(onRow || refusedBooking ? refusal.messages : []),
            ]}
          />
          <table className="w-full text-sm">
            <caption className="sr-only">Items to ship</caption>
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-1 font-medium">Item</th>
                <th className="py-1 text-right font-medium">Still to ship</th>
                <th className="py-1 text-right font-medium">In this shipment</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const lineRefusal = onRow?.row.orderItemId === l.orderItemId ? onRow.message : null;
                return (
                  <tr key={l.orderItemId} className="border-t">
                    <td className="py-1.5">
                      {l.productName}
                      <span className="block text-xs text-muted-foreground">
                        {[l.variantName, l.sku].filter(Boolean).join(' · ')}
                      </span>
                      {l.withdrawn > 0 ? (
                        <span className="block text-xs text-muted-foreground">
                          Refunded before dispatch: {l.withdrawn}
                        </span>
                      ) : null}
                    </td>
                    <td className="tabular py-1.5 text-right">{l.remaining}</td>
                    <td className="py-1.5 text-right">
                      <Input
                        id={`ship-qty-${l.orderItemId}`}
                        aria-label={`Quantity of ${l.productName} to ship`}
                        inputMode="numeric"
                        className="ml-auto w-20 text-right"
                        value={qtyOf(l)}
                        onChange={(e) => setQty((q) => ({ ...q, [l.orderItemId]: e.target.value }))}
                        {...refusedControl(`ship-qty-${l.orderItemId}-refusal`, lineRefusal)}
                      />
                      <FieldRefusal
                        id={`ship-qty-${l.orderItemId}-refusal`}
                        message={lineRefusal}
                        className="mt-1"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <fieldset className="grid gap-3 rounded-md border p-3 sm:grid-cols-5">
            <legend className="px-1 text-sm font-medium">Package (optional)</legend>
            {(
              [
                ['weightGrams', 'Weight (g)'],
                ['lengthMm', 'Length (mm)'],
                ['widthMm', 'Width (mm)'],
                ['heightMm', 'Height (mm)'],
                ['packageCount', 'Boxes'],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="flex flex-col gap-1">
                <Label htmlFor={`pkg-${key}`} className="text-xs">
                  {label}
                </Label>
                <Input
                  id={`pkg-${key}`}
                  inputMode="numeric"
                  value={pkg[key]}
                  onChange={(e) => setPkg((p) => ({ ...p, [key]: e.target.value }))}
                />
              </div>
            ))}
          </fieldset>
          <fieldset className="grid gap-3 rounded-md border p-3 sm:grid-cols-3">
            <legend className="px-1 text-sm font-medium">Who carries it (optional)</legend>
            <p className="text-xs text-muted-foreground sm:col-span-3">
              The courier and its tracking number go together: with both, the parcel is booked now.
            </p>
            {(
              [
                ['courierName', 'Courier', 'text', shipmentCreateLimits.courierName],
                ['awbNumber', 'Tracking number (AWB)', 'text', shipmentCreateLimits.awbNumber],
                ['trackingUrl', 'Tracking link (https)', 'url', shipmentCreateLimits.trackingUrl],
              ] as const
            ).map(([key, label, type, max]) => (
              <div key={key} className="flex flex-col gap-1">
                <Label htmlFor={`ship-${key}`} className="text-xs">
                  {label}
                </Label>
                <Input
                  id={`ship-${key}`}
                  type={type}
                  maxLength={max}
                  value={carrier[key]}
                  onChange={(e) => setCarrier((c) => ({ ...c, [key]: e.target.value }))}
                  {...refusedControl(`ship-${key}-refusal`, bookingRefusal(key))}
                />
                <FieldRefusal id={`ship-${key}-refusal`} message={bookingRefusal(key)} />
              </div>
            ))}
          </fieldset>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="shipment-note">Note (optional)</Label>
            <Textarea
              id="shipment-note"
              rows={2}
              maxLength={shipmentCreateLimits.note}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </>
      )}
    </Frame>
  );
}
