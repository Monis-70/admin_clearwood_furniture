import type {
  AuthRealm,
  PaymentAttentionKind,
  ReversalStatus,
  TransferStatus,
} from '@shared/enums';
import type { PaymentAttentionDto, ReconciliationReportDto } from '@shared/types/order';

import type { BadgeTone } from '@/components/ui/badge';
import type { Page } from '@/lib/api/client';
import { formatCount, formatDateTime } from '@/lib/format/datetime';

import { formatRupees } from '../catalog/model';

import { attentionApi } from './api';
import { ORDER_STATUS, PAYMENT_STATUS, REFUND_STATUS, RESERVATION_STATUS, viewHref } from './model';

/** The 18 kinds of entry (PAYMENT_ATTENTION_KINDS), typed so a new kind needs words (ADM-10). */
export const ATTENTION_KIND: Readonly<
  Record<PaymentAttentionKind, { label: string; tone: BadgeTone }>
> = {
  REFUND_UNVERIFIED: { label: 'Refund not confirmed', tone: 'danger' },
  REFUND_STUCK: { label: 'Refund stuck', tone: 'warning' },
  REFUND_NOT_BOOKED: { label: 'Refund not booked', tone: 'danger' },
  REFUND_FAILED: { label: 'Refund failed', tone: 'danger' },
  CAPTURE_ON_CLOSED_ORDER: { label: 'Money on a closed order', tone: 'danger' },
  REVERSAL_UNVERIFIED: { label: 'Payout reversal not confirmed', tone: 'warning' },
  REVERSAL_FAILED: { label: 'Payout reversal failed', tone: 'danger' },
  TRANSFER_FAILED: { label: 'Partner payout failed', tone: 'danger' },
  TRANSFER_AMBIGUOUS: { label: 'Partner payout not confirmed', tone: 'warning' },
  STOCK_NOT_TAKEN: { label: 'Stock never taken off', tone: 'warning' },
  STOCK_NOT_RECORDED: { label: 'Sale without a stock movement', tone: 'warning' },
  WEBHOOK_FAILED: { label: 'Payment event failed', tone: 'danger' },
  FOLLOW_UP_FAILING: { label: 'Steps after confirmation failing', tone: 'danger' },
  COD_UNCOLLECTED: { label: 'Cash not recorded', tone: 'warning' },
  OUTBOX_DEAD: { label: 'Background update failed', tone: 'danger' },
  // A-020 (86dba3f, 0f01162).
  SIGN_IN_MANY_CLIENTS: { label: 'Sign-in failures from many devices', tone: 'warning' },
  OTP_CEILING_REACHED: { label: 'One-time codes used up for the hour', tone: 'warning' },
  // A-165 (e7fd0e0, 3e9c85c): the money is back, some units are not on sale again yet.
  REFUND_NOT_RESTOCKED: { label: 'Refunded units not back on sale', tone: 'warning' },
};

/** The API's groups, in its order, each with a heading. */
export const ATTENTION_GROUPS = [
  ['refunds', 'Refunds'],
  ['reversals', 'Payout reversals'],
  ['stock', 'Stock'],
  ['transfers', 'Partner payouts'],
  ['webhooks', 'Payment events'],
  ['orders', 'Orders'],
  ['cod', 'Cash on delivery'],
  ['outbox', 'Background updates'],
  // A-020 (86dba3f, 0f01162): sign-in alarms and one-time codes at their hourly ceiling.
  ['signIns', 'Sign-ins'],
  ['oneTimeCodes', 'One-time codes'],
] as const;
export type AttentionGroup = (typeof ATTENTION_GROUPS)[number][0];

/** One entry of the queue, whatever its group. */
export interface AttentionEntry {
  key: string;
  group: AttentionGroup;
  kind: PaymentAttentionKind;
  /** BC-41: the order the entry is about; null only for an event no order was tied to. */
  orderId: string | null;
  orderNumber: string | null;
  /** The server's words: what happened and what to do. */
  reason: string;
  canRetry: boolean;
  /** Amount or quantity, reference and state. */
  detail: string;
  /** A-020: the admin user or customer a sign-in entry is about. */
  account: { realm: AuthRealm; id: string } | null;
}

/** A payout reversal's state; AWAITING_TRANSFER in the handoff's words (239c49a). */
const REVERSAL_STATE: Readonly<Record<ReversalStatus, string>> = {
  PENDING: 'planned',
  AWAITING_TRANSFER: "waits for the partner's transfer to be paid out",
  PROCESSED: 'taken back from the partner',
  FAILED: 'failed',
  PENDING_VERIFICATION: 'not confirmed',
  CANCELLED: 'cancelled',
};

/** A Route transfer's state. */
const TRANSFER_STATE: Readonly<Record<TransferStatus, string>> = {
  PENDING: 'waiting for Razorpay',
  PROCESSED: 'paid out',
  FAILED: 'failed',
  RETRYING: 'retrying',
  CANCELLED: 'not sent (refunded first)',
  PARTIALLY_REVERSED: 'partly taken back',
  REVERSED: 'taken back',
};

const labelOf = (registry: Readonly<Record<string, { label: string }>>, code: string) =>
  (registry[code]?.label ?? code.replace(/_/g, ' ')).toLowerCase();
const join = (parts: readonly (string | null)[]) => parts.filter(Boolean).join(' · ');

type Common = Pick<AttentionEntry, 'kind' | 'orderId' | 'orderNumber' | 'reason' | 'canRetry'>;
const entry = (group: AttentionGroup, key: string, e: Common, detail: string): AttentionEntry => ({
  key: `${group}:${key}`,
  group,
  kind: e.kind,
  orderId: e.orderId,
  orderNumber: e.orderNumber,
  reason: e.reason,
  canRetry: e.canRetry,
  detail,
  account: null,
});

/** Every entry, group by group in the API's order. */
export function attentionEntries(queue: PaymentAttentionDto): AttentionEntry[] {
  return [
    ...queue.refunds.map((r) =>
      entry(
        'refunds',
        r.id,
        r,
        join([formatRupees(r.amountPaise), r.refundNumber, labelOf(REFUND_STATUS, r.status)]),
      ),
    ),
    ...queue.reversals.map((v) =>
      entry(
        'reversals',
        v.id,
        v,
        join([
          formatRupees(v.amountPaise),
          v.refundNumber ? `refund ${v.refundNumber}` : null,
          REVERSAL_STATE[v.status as ReversalStatus] ?? v.status.toLowerCase(),
        ]),
      ),
    ),
    ...queue.stock.map((s) =>
      entry(
        'stock',
        s.id,
        s,
        join([
          formatCount(s.qty, 'unit'),
          labelOf(RESERVATION_STATUS, s.status),
          `order ${labelOf(ORDER_STATUS, s.orderStatus)}`,
        ]),
      ),
    ),
    ...queue.transfers.map((t) =>
      entry(
        'transfers',
        t.id,
        t,
        join([
          formatRupees(t.amountPaise),
          `to ${t.accountKey}`,
          TRANSFER_STATE[t.status] ?? t.status.toLowerCase(),
          t.sentAt ? `sent ${formatDateTime(t.sentAt)}` : null,
        ]),
      ),
    ),
    ...queue.webhooks.map((h) =>
      entry('webhooks', h.id, h, join([h.eventType, formatCount(h.attempts, 'attempt')])),
    ),
    ...queue.orders.map((o) =>
      entry(
        'orders',
        o.orderId ?? o.orderNumber ?? '',
        o,
        join([
          labelOf(ORDER_STATUS, o.status),
          labelOf(PAYMENT_STATUS, o.paymentStatus),
          formatCount(o.followUpAttempts, 'attempt'),
        ]),
      ),
    ),
    ...queue.cod.map((c) =>
      entry(
        'cod',
        c.orderId ?? c.orderNumber ?? '',
        c,
        join([
          `${formatRupees(c.duePaise)} due`,
          `delivered ${formatDateTime(c.deliveredAt)}`,
          `${formatCount(c.daysSinceDelivery, 'day')} ago`,
        ]),
      ),
    ),
    // A-129 (b275f69): updates that failed on every attempt, shown as the handoff asks: the topic,
    // the record, the attempts, when the last one failed and its error as recorded.
    ...queue.outbox.map((o) =>
      entry(
        'outbox',
        o.id,
        o,
        join([
          o.topic,
          `${o.aggregateType} ${o.aggregateId}`,
          formatCount(o.attempts, 'attempt'),
          `failed ${formatDateTime(o.failedAt)}`,
          o.error,
        ]),
      ),
    ),
    // A-020: an account failing to sign in from many devices; nobody is locked out.
    ...queue.signIns.map((n) => ({
      ...entry(
        'signIns',
        `${n.realm}:${n.accountId}`,
        n,
        join([
          n.account ?? (n.realm === 'ADMIN' ? 'an admin account' : 'a customer account'),
          n.realm === 'ADMIN' ? 'admin' : 'customer',
          `${formatCount(n.clients, 'device or network', 'devices or networks')}`,
          `last ${formatDateTime(n.raisedAt)}`,
        ]),
      ),
      account: { realm: n.realm, id: n.accountId },
    })),
    ...queue.oneTimeCodes.map((c) =>
      entry(
        'oneTimeCodes',
        c.destination,
        c,
        join([c.destination, `${formatCount(c.sent, 'code')} of ${c.ceiling} this hour`]),
      ),
    ),
  ];
}

/**
 * Who settles an entry (L6). Retrying reversals, payouts and events from the admin waits for online
 * payment (L3); a failed cash-on-delivery refund is paid again from the order's Payments tab. A
 * failed background update is retried by nothing: its reason says who acts, so no line is added.
 */
export function nextStep(entry: Pick<AttentionEntry, 'kind' | 'canRetry'>): string | null {
  // A failed background update, a sign-in alarm or a code ceiling: the reason says who acts.
  if (
    entry.kind === 'OUTBOX_DEAD' ||
    entry.kind === 'SIGN_IN_MANY_CLIENTS' ||
    entry.kind === 'OTP_CEILING_REACHED'
  )
    return null;
  if (!entry.canRetry) return 'Settled by the next check or by a person.';
  if (entry.kind === 'REFUND_FAILED') {
    return "Open the order's Payments tab: a cash-on-delivery refund is paid again there; an online refund waits until online payment starts.";
  }
  return 'Can be retried once the cause is fixed; retrying from the admin starts with online payment.';
}

/** The order an entry is about (BC-41), on the tab where it is dealt with. */
export function attentionHref(
  entry: Pick<AttentionEntry, 'group' | 'orderId'> & Partial<Pick<AttentionEntry, 'account'>>,
): string | null {
  // A-020: a sign-in entry opens the account it is about.
  if (entry.account) {
    return entry.account.realm === 'ADMIN'
      ? `/system/users?id=${encodeURIComponent(entry.account.id)}`
      : `/customers/view?id=${encodeURIComponent(entry.account.id)}`;
  }
  if (!entry.orderId) return null;
  return entry.group === 'stock' ||
    entry.group === 'orders' ||
    entry.group === 'webhooks' ||
    entry.group === 'outbox'
    ? viewHref(entry.orderId)
    : viewHref(entry.orderId, 'payments');
}

/** The first entries and the server's total, in the shape a dashboard work queue reads. */
export async function attentionPage(
  signal: AbortSignal,
  limit: number,
): Promise<Page<AttentionEntry>> {
  const queue = await attentionApi.get(signal);
  return {
    items: attentionEntries(queue).slice(0, limit),
    meta: { page: 1, limit, total: queue.total, totalPages: 1, hasNext: queue.total > limit },
  };
}

/** One line of a reconciliation report in words; `person` marks what a person has to look at. */
export interface ReportLine {
  key: string;
  text: string;
  hint?: string;
  person?: boolean;
}

/** The sweep's steps (reconciliation.service.ts `step()` names) in staff words. */
const STEP_WORDS: Readonly<Record<string, string>> = {
  'closed orders': 'Asking about late payments on closed orders',
  'cancellation refunds': 'Asking for the refunds cancelled orders still owe',
  transfers: 'Checking the partner payouts of captured payments',
  'orphan reservations': 'Giving back stock that closed orders still hold',
  'stale drafts': 'Closing checkouts that never finished',
  'reserved stock': 'Comparing reserved stock with its holds',
  holds: "Taking confirmed orders' stock off",
  refunds: 'Confirming refunds with the payment provider',
  'transfer legs': 'Confirming partner payouts with Razorpay',
  reversals: 'Confirming payout reversals with Razorpay',
};

/** A reconciliation report as the API sends it, in words: only what the run found or did. */
export function reportLines(report: ReconciliationReportDto): ReportLine[] {
  const lines: ReportLine[] = [];
  const add = (when: boolean, line: ReportLine) => {
    if (when) lines.push(line);
  };
  add(report.scanned > 0, {
    key: 'scanned',
    text: `Orders waiting for an online payment checked: ${formatCount(report.scanned, 'order')}. Confirmed: ${report.confirmed}. Closed unpaid, with their stock given back: ${report.expired}.`,
  });
  add(report.waiting > 0, {
    key: 'waiting',
    text: `Waiting for the bank: ${report.waiting}`,
    hint: 'A payment is authorised, or may still be confirmed late. The stock stays held until it’s captured or the bank gives up.',
  });
  add(report.unreachable > 0, {
    key: 'unreachable',
    text: `Couldn’t check: ${report.unreachable}`,
    hint: 'Razorpay couldn’t be reached. These orders are checked again on the next run.',
  });
  add(report.closedChecked > 0, {
    key: 'closed',
    text: `Closed orders asked about a late payment: ${report.closedChecked}`,
  });
  add(report.refundsRequested > 0, {
    key: 'refunds',
    text: `Refunds asked for: ${report.refundsRequested}`,
    hint: "Each appears in its order's refunds as Requested.",
  });
  add(report.transfersRepaired > 0, {
    key: 'repaired',
    text: `Partner payouts set up again: ${report.transfersRepaired}`,
  });
  add(report.capturedWithoutTransfers.length > 0, {
    key: 'untransferred',
    // f1d4597, c21c96e: the handoff's words.
    text: `Route transfers owed and not made: the worker makes them; check the order if it stays listed (${report.capturedWithoutTransfers.length})`,
  });
  add(report.allocationMismatches.length > 0, {
    key: 'allocations',
    text: `Payouts that don't match their planned split: ${report.allocationMismatches.length}`,
    hint: "Compare these orders' payouts with the Razorpay Dashboard.",
    person: true,
  });
  add(report.draftsExpired > 0, {
    key: 'drafts',
    text: `Checkouts that never finished, closed with their stock given back: ${report.draftsExpired}`,
  });
  add(report.orphanReservations > 0, {
    key: 'orphans',
    text: `Stock still held by closed orders: ${formatCount(report.orphanReservations, 'hold')}`,
    hint: "These could not be given back. Check the variants' stock in Inventory; the next run tries again.",
    person: true,
  });
  for (const m of report.reservedMismatches) {
    lines.push({
      key: `mismatch:${m.variantId}`,
      text: `Reserved stock doesn't add up for ${m.sku}: the variant says ${m.reservedQty} reserved, its holds add up to ${m.heldQty}.`,
      hint: "Check the variant's stock against its history in Inventory.",
      person: true,
    });
  }
  for (const step of report.stepsFailed) {
    lines.push({
      key: `step:${step}`,
      text: STEP_WORDS[step] ?? step,
      hint: 'This step failed and runs again on the next sweep.',
      person: true,
    });
  }
  return lines;
}
