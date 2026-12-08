import type { ShipmentDto } from '@shared/types/fulfilment';
import type { AdminOrderDetailDto } from '@shared/types/order';
import type {
  CancelBlockedReason,
  CodPayoutMethod,
  NdrAction,
  PaymentMethodType,
  RefundStatus,
  ReservationStatus,
  ReturnStatus,
} from '@shared/enums';

import type { StatusRegistry } from '@/components/patterns/status-badge';
import { ApiError } from '@/lib/api/errors';
import { formatDateTime } from '@/lib/format/datetime';

import { formatRupees } from '../catalog/model';

export const ORDER_STATUS: StatusRegistry<string> = {
  DRAFT: { label: 'Draft', tone: 'neutral', description: 'Not placed yet.' },
  PENDING_PAYMENT: { label: 'Awaiting payment', tone: 'warning', description: 'Placed, not paid.' },
  PAYMENT_FAILED: {
    label: 'Payment failed',
    tone: 'danger',
    description: 'The payment did not go through.',
  },
  CONFIRMED: { label: 'Confirmed', tone: 'info', description: 'Accepted; ready to prepare.' },
  PROCESSING: { label: 'Processing', tone: 'info', description: 'Being prepared or made.' },
  READY_TO_SHIP: {
    label: 'Ready to ship',
    tone: 'brand',
    description: 'Packed and waiting for the courier.',
  },
  SHIPPED: { label: 'Shipped', tone: 'brand', description: 'With the courier.' },
  OUT_FOR_DELIVERY: { label: 'Out for delivery', tone: 'brand', description: 'Arriving today.' },
  DELIVERED: { label: 'Delivered', tone: 'success', description: 'Received by the customer.' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral', description: 'Stopped; stock returned.' },
  RETURN_REQUESTED: {
    label: 'Return requested',
    tone: 'warning',
    description: 'The customer asked to return it.',
  },
  RETURNED: { label: 'Returned', tone: 'neutral', description: 'Back with us.' },
  REFUNDED: { label: 'Refunded', tone: 'neutral', description: 'Money returned in full.' },
  PARTIALLY_REFUNDED: {
    label: 'Partly refunded',
    tone: 'neutral',
    description: 'Some money returned.',
  },
  EXPIRED: { label: 'Expired', tone: 'neutral', description: 'Never paid; closed automatically.' },
};

/**
 * Interim mirrors of two server rules at the pinned backend, so the order page does not offer a
 * control the API refuses every time (UX-03). The server still decides and refuses anything else;
 * these go once the order detail carries the actions it allows (an ask in docs/UX_AUDIT_ADMIN.md).
 * - `shipment.service.ts` SHIPPABLE_ORDER_STATUSES: a forward shipment only from these statuses
 *   (anything else is 422 ORDER_NOT_SHIPPABLE). Since A-078 a delivered or (legacy) partly refunded
 *   order may still owe a unit, and the quantities decide (nothing left is SHIPMENT_EMPTY).
 * - `orderStateMachine.ts`: CANCELLED, REFUNDED and EXPIRED move nowhere.
 */
export const SHIPPABLE_ORDER_STATUSES: ReadonlySet<string> = new Set([
  'CONFIRMED',
  'PROCESSING',
  'READY_TO_SHIP',
  'SHIPPED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'PARTIALLY_REFUNDED',
]);
export const FINAL_ORDER_STATUSES: ReadonlySet<string> = new Set([
  'CANCELLED',
  'REFUNDED',
  'EXPIRED',
]);

/**
 * "Ship items" applies: a shippable status, and the server's fulfilment status says some unit is
 * not shipped yet (a failed refund can give a delivered order a unit to ship again, A-078).
 */
export const canShipFrom = (order: { status: string; fulfillmentStatus: string }): boolean =>
  SHIPPABLE_ORDER_STATUSES.has(order.status) &&
  (order.fulfillmentStatus === 'UNFULFILLED' || order.fulfillmentStatus === 'PARTIALLY_FULFILLED');

/**
 * Interim mirror of the backend's `COD_COLLECTABLE_STATUSES` (codCollection.service.ts, A-038):
 * the cash is recorded once the order is out for delivery, delivered or coming back. The server
 * still decides and refuses anything else (409 COD_NOT_COLLECTABLE).
 */
export const COD_COLLECTABLE_STATUSES: ReadonlySet<string> = new Set([
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'RETURN_REQUESTED',
  'RETURNED',
]);

type OrderPayment = AdminOrderDetailDto['payments'][number];

/** The order's cash-on-delivery payment: checkout creates it with the order (A-026). */
export const codPaymentOf = (order: AdminOrderDetailDto): OrderPayment | null =>
  order.payments.find((p) => p.provider === 'COD') ?? null;

/** Whether "Record cash collected" applies: a COD payment still due on a collectable order. */
export const codCollectable = (order: AdminOrderDetailDto): boolean =>
  codPaymentOf(order)?.status === 'PENDING' &&
  COD_COLLECTABLE_STATUSES.has(order.status) &&
  order.order.duePaise > 0;

/**
 * A cash-on-delivery payment in words (UX-42): what was recorded, or what is still due. Null when
 * its status says it all (a cancelled payment, a closed order).
 */
export function codCollectionText(
  order: AdminOrderDetailDto,
  payment: OrderPayment,
): string | null {
  if (payment.provider !== 'COD') return null;
  // Collected cash stays collected when a refund later moves the payment's status.
  if (payment.capturedPaise > 0) {
    const at = payment.capturedAt ? `, recorded ${formatDateTime(payment.capturedAt)}` : '';
    const reference = payment.collectionReference
      ? ` (reference ${payment.collectionReference})`
      : '';
    return `Paid in cash: ${formatRupees(payment.capturedPaise)}${at}${reference}`;
  }
  if (payment.status !== 'PENDING' || FINAL_ORDER_STATUSES.has(order.status)) return null;
  return COD_COLLECTABLE_STATUSES.has(order.status)
    ? `Cash due ${formatRupees(order.order.duePaise)} — collection not recorded yet`
    : `To collect on delivery: ${formatRupees(order.order.duePaise)}`;
}

export const PAYMENT_STATUS: StatusRegistry<string> = {
  PENDING: { label: 'Unpaid', tone: 'warning', description: 'No payment received yet.' },
  AUTHORIZED: { label: 'Authorised', tone: 'info', description: 'Approved, not captured.' },
  CAPTURED: { label: 'Paid', tone: 'success', description: 'Money received.' },
  FAILED: { label: 'Failed', tone: 'danger', description: 'The payment failed.' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral', description: 'The payment was cancelled.' },
  REFUNDED: { label: 'Refunded', tone: 'neutral', description: 'Returned in full.' },
  PARTIALLY_REFUNDED: {
    label: 'Partly refunded',
    tone: 'neutral',
    description: 'Partly returned.',
  },
  EXPIRED: { label: 'Expired', tone: 'neutral', description: 'The payment window closed.' },
};

/** How a payment was made (`payments[].method`), typed by the pinned enum so a new one needs words. */
export const PAYMENT_METHOD_LABELS: Readonly<Record<PaymentMethodType, string>> = {
  CARD: 'Card',
  NETBANKING: 'Net banking',
  UPI: 'UPI',
  WALLET: 'Wallet',
  EMI: 'EMI',
  PAY_LATER: 'Pay later',
  COD: 'Cash on delivery',
  MANUAL: 'Recorded by hand',
  UNKNOWN: 'Method not known',
};

/** A refund request's status (`refunds[].status`), typed by the pinned enum. */
export const REFUND_STATUS: StatusRegistry<RefundStatus> = {
  REQUESTED: { label: 'Requested', tone: 'info', description: 'Asked for; not approved yet.' },
  APPROVED: { label: 'Approved', tone: 'info', description: 'Approved; not paid yet.' },
  PROCESSING: {
    label: 'Processing',
    tone: 'info',
    description: 'Being paid: with the payment provider, or its payout being recorded.',
  },
  PENDING_VERIFICATION: {
    label: 'Being checked',
    tone: 'warning',
    description: 'The provider did not confirm whether the money moved; reconciliation finds out.',
  },
  PROCESSED: { label: 'Paid out', tone: 'success', description: 'The money went back.' },
  FAILED: { label: 'Failed', tone: 'danger', description: 'Not paid; the refund says why.' },
  REJECTED: { label: 'Rejected', tone: 'neutral', description: 'Turned down by an admin.' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral', description: 'Withdrawn before it was paid.' },
};

/** How staff paid a cash-on-delivery refund (A-038), typed by the pinned enum. */
export const PAYOUT_METHOD_LABELS: Readonly<Record<CodPayoutMethod, string>> = {
  BANK_TRANSFER: 'Bank transfer',
  UPI: 'UPI',
};

type OrderRefund = AdminOrderDetailDto['refunds'][number];

/** Refunds that hold or moved money; failed, rejected and cancelled ones gave theirs back. */
const LIVE_REFUND: ReadonlySet<string> = new Set([
  'REQUESTED',
  'APPROVED',
  'PROCESSING',
  'PENDING_VERIFICATION',
  'PROCESSED',
]);

/** A refund of the cash collected on delivery: staff pay it and record the payout (A-038). */
export const isCodRefund = (order: AdminOrderDetailDto, refund: OrderRefund): boolean =>
  order.payments.find((p) => p.id === refund.paymentId)?.provider === 'COD';

/** The delivery charge a refund gives back, with its tax (A-036). */
export const refundDeliveryPaise = (refund: OrderRefund): number =>
  refund.shippingPaise + refund.shippingTaxPaise;

/**
 * Whether the admin offers a refund of this order (ADM-09's COD half): its cash was recorded and
 * not all of it went back. Online refunds wait for the payment gateway (lead decision L3). The
 * server still decides and its preview says what is refundable.
 */
export function codRefundable(order: AdminOrderDetailDto): boolean {
  const cod = codPaymentOf(order);
  return Boolean(cod && cod.capturedPaise > 0) && order.order.paidPaise > order.order.refundedPaise;
}

/** Every unit went back or was cancelled: what is left to refund is the delivery charge. */
export const everyUnitRefunded = (order: AdminOrderDetailDto): boolean =>
  order.order.items.every((item) => item.refundedQty + item.cancelledQty >= item.qty);

/**
 * "Refund delivery charge" (A-036): every unit went back, the order charged delivery, and no live
 * refund gave the charge back yet. The preview says what it comes to.
 */
export const deliveryRefundable = (order: AdminOrderDetailDto): boolean =>
  codRefundable(order) &&
  everyUnitRefunded(order) &&
  order.order.shippingPaise > 0 &&
  !order.refunds.some((r) => LIVE_REFUND.has(r.status) && r.shippingPaise > 0);

/** The order's GST with only the heads it was charged (CGST + SGST within the state, else IGST). */
export function gstText(o: {
  taxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
}): string {
  const heads = (
    [
      ['CGST', o.cgstPaise],
      ['SGST', o.sgstPaise],
      ['IGST', o.igstPaise],
    ] as const
  ).filter(([, paise]) => paise > 0);
  const total = formatRupees(o.taxPaise);
  return heads.length
    ? `${total} (${heads.map(([head, paise]) => `${head} ${formatRupees(paise)}`).join(', ')})`
    : total;
}

export const FULFILMENT_STATUS: Record<string, string> = {
  UNFULFILLED: 'Not shipped',
  PARTIALLY_FULFILLED: 'Partly shipped',
  FULFILLED: 'Shipped',
  CANCELLED: 'Cancelled',
};

/**
 * An order's stock holds (`reservations[].status`), typed by the pinned enum so a new status needs
 * words. RETURNED (backend 3fab82c): the sold units went back on sale when the order was cancelled.
 */
export const RESERVATION_STATUS: StatusRegistry<ReservationStatus> = {
  RESERVED: {
    label: 'On hold',
    tone: 'info',
    description: 'Set aside for this order; not taken off stock yet.',
  },
  CONSUMED: { label: 'Sold', tone: 'neutral', description: 'Taken off stock for this order.' },
  RELEASED: {
    label: 'Released',
    tone: 'neutral',
    description: 'Put back on sale before it was sold.',
  },
  EXPIRED: {
    label: 'Expired',
    tone: 'neutral',
    description: 'The hold ran out before the order went through.',
  },
  RETURNED: {
    label: 'Returned to stock (order cancelled)',
    tone: 'info',
    description: 'Sold, then put back on sale when the order was cancelled.',
  },
};

/** Why an order cannot be cancelled (`order.cancelBlockedReason`, backend 3fab82c): the lead's words. */
const CANCEL_BLOCKED: Readonly<Record<CancelBlockedReason, string>> = {
  NOT_PLACED: 'This order was never placed, so there is nothing to cancel.',
  PAYMENT_FAILED: 'The payment failed, so this order is already closed.',
  DISPATCHED:
    "This order is packed for dispatch or already with a courier, so it can't be cancelled.",
  DELIVERED: "This order has been delivered, so it can't be cancelled.",
  REFUNDED: "This order has been refunded, so it can't be cancelled.",
  CANCELLED: 'This order is already cancelled.',
  EXPIRED: 'This order expired before it was paid, so it is already closed.',
  // A-037: only the shopper's view applies the cancellation window; staff may cancel at any time.
  WINDOW_CLOSED: "The customer's own cancellation window has closed.",
};

export function cancelBlockedText(reason: string | null): string {
  return reason && Object.hasOwn(CANCEL_BLOCKED, reason)
    ? CANCEL_BLOCKED[reason as CancelBlockedReason]
    : "This order can't be cancelled now.";
}

export const SHIPMENT_STATUS: StatusRegistry<string> = {
  DRAFT: { label: 'Draft', tone: 'neutral', description: 'Created; nothing booked.' },
  READY: { label: 'Ready', tone: 'info', description: 'Packed.' },
  AWB_ASSIGNED: {
    label: 'Tracking number set',
    tone: 'info',
    description: 'Has a courier tracking number.',
  },
  PICKUP_SCHEDULED: {
    label: 'Pickup scheduled',
    tone: 'info',
    description: 'The courier will collect it.',
  },
  PICKED_UP: { label: 'Picked up', tone: 'brand', description: 'With the courier.' },
  IN_TRANSIT: { label: 'In transit', tone: 'brand', description: 'On its way.' },
  OUT_FOR_DELIVERY: { label: 'Out for delivery', tone: 'brand', description: 'Arriving today.' },
  DELIVERED: { label: 'Delivered', tone: 'success', description: 'Received.' },
  UNDELIVERED: {
    label: 'Not delivered',
    tone: 'warning',
    description: 'A delivery attempt failed.',
  },
  RTO_INITIATED: { label: 'Returning', tone: 'warning', description: 'Coming back to us.' },
  RTO_DELIVERED: { label: 'Returned to us', tone: 'neutral', description: 'Back with us.' },
  CANCELLATION_REQUESTED: {
    label: 'Cancelling',
    tone: 'warning',
    description: 'Cancellation asked.',
  },
  CANCELLED: { label: 'Cancelled', tone: 'neutral', description: 'Stopped.' },
  LOST: { label: 'Lost', tone: 'danger', description: 'The courier lost it.' },
};

/**
 * Interim mirror of the pinned backend's `shipmentStateMachine.ts`: these parcels move nowhere, so
 * their sheet offers no tracking number, status or cancel (UX-18). The server still decides.
 */
export const FINAL_SHIPMENT_STATUSES: ReadonlySet<string> = new Set([
  'DELIVERED',
  'RTO_DELIVERED',
  'CANCELLED',
  'LOST',
]);

/** A delivery problem's decision (`actionTaken`), typed by the pinned enum. */
export const NDR_ACTION_LABELS: Readonly<Record<NdrAction, string>> = {
  CONTACT_BUYER: 'Contact the customer',
  FAKE_ATTEMPT: 'Report a fake attempt',
  REATTEMPT: 'Ask for another delivery attempt',
  RETURN: 'Return it to us',
};

/** "850 g", "96 kg", "1.25 kg". */
export function formatWeight(grams: number | null | undefined): string {
  if (grams === null || grams === undefined) return '—';
  return grams < 1000
    ? `${grams} g`
    : `${(grams / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg`;
}

/**
 * Return requests, in the order a return moves (badges, labels and filter options read this). Typed
 * by the pinned `ReturnStatus`, so a re-pin that adds a status fails the typecheck until it has words.
 */
export const RETURN_STATUS: StatusRegistry<ReturnStatus> = {
  REQUESTED: {
    label: 'Requested',
    tone: 'warning',
    description: 'The customer asked to return items.',
  },
  APPROVED: { label: 'Approved', tone: 'info', description: 'Accepted; the items come back next.' },
  REJECTED: {
    label: 'Rejected',
    tone: 'neutral',
    description: 'Not accepted; nothing comes back.',
  },
  PICKUP_SCHEDULED: {
    label: 'Pickup scheduled',
    tone: 'info',
    description: 'The courier will collect the items.',
  },
  IN_TRANSIT: { label: 'On its way back', tone: 'brand', description: 'Travelling back to us.' },
  RECEIVED: { label: 'Received', tone: 'brand', description: 'The items are back with us.' },
  INSPECTED: { label: 'Inspected', tone: 'info', description: 'Checked; ready to be completed.' },
  COMPLETING: {
    label: 'Completing…',
    tone: 'info',
    description: 'Being closed out (restock, then the refund). Refresh in a moment.',
  },
  COMPLETED: { label: 'Completed', tone: 'success', description: 'Closed out.' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral', description: 'Withdrawn before completion.' },
};

export const REFUND_REASON_LABELS: Record<string, string> = {
  CUSTOMER_REQUEST: 'Customer asked',
  OUT_OF_STOCK: 'Out of stock',
  DAMAGED: 'Damaged',
  WRONG_ITEM: 'Wrong item',
  LATE_DELIVERY: 'Late delivery',
  DUPLICATE_PAYMENT: 'Duplicate payment',
  ORDER_CANCELLED: 'Order cancelled',
  PRICING_ERROR: 'Pricing error',
  GOODWILL: 'Goodwill',
  OTHER: 'Other',
};

export const DOCUMENT_LABELS: Record<string, string> = {
  TAX_INVOICE: 'Tax invoice',
  CREDIT_NOTE: 'Credit note',
  PACKING_SLIP: 'Packing slip',
  SHIPPING_LABEL: 'Shipping label',
  MANIFEST: 'Manifest',
  POD: 'Proof of delivery',
};

/** Where the latest read of a shipment stands: made on this screen and succeeded, under way, or failed. */
export type ShipmentRead = 'fresh' | 'checking' | 'failed';

/**
 * Only a read made while the shipment is on screen, finished and successful, is `fresh`. A failed
 * read keeps the earlier data in the cache, and `isFetchedAfterMount` is true after an error too, so
 * an error never counts as fresh.
 */
export function shipmentRead(query: {
  isFetchedAfterMount: boolean;
  isFetching: boolean;
  isError: boolean;
}): ShipmentRead {
  if (query.isFetching || !query.isFetchedAfterMount) return 'checking';
  return query.isError ? 'failed' : 'fresh';
}

/**
 * A parcel's cash on delivery, in words. The amount moves when another parcel of the order is
 * created, cancelled or gets a tracking number (backend A-007), so it is shown only from a fresh
 * read, never from the cache. A delivered or returning parcel keeps its amount and the server
 * records no collection yet (A-038), so neither is said to be collected or still to collect.
 */
export function codToCollect(
  shipment: Pick<ShipmentDto, 'isCod' | 'codAmountPaise' | 'status'>,
  read: ShipmentRead,
): string {
  if (!shipment.isCod) return 'No';
  if (read === 'checking') return 'Checking the amount…';
  if (read === 'failed') return "Couldn't check the amount";
  if (shipment.codAmountPaise === 0) return 'Nothing to collect';
  const amount = formatRupees(shipment.codAmountPaise);
  if (shipment.status === 'DELIVERED') return `${amount} was due on delivery`;
  if (shipment.status === 'RTO_INITIATED') return `${amount}, not collected: coming back to us`;
  return `${amount} to collect`;
}

/** `details.allowed` of a refused order or shipment transition, when the server sends it. */
export function allowedFrom(error: unknown): string[] | null {
  if (!(error instanceof ApiError)) return null;
  const allowed = (error.details as { allowed?: unknown } | null)?.allowed;
  return Array.isArray(allowed) ? allowed.filter((s): s is string => typeof s === 'string') : null;
}

export const viewHref = (id: string, tab?: string) =>
  `/orders/view?id=${encodeURIComponent(id)}${tab ? `&tab=${tab}` : ''}`;
