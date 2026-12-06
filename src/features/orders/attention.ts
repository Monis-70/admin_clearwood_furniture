import type { BadgeTone } from '@/components/ui/badge';
import type { Page } from '@/lib/api/client';
import { formatCount } from '@/lib/format/datetime';

import { formatRupees } from '../catalog/model';

import { attentionApi, type AttentionQueue } from './api';
import { ORDER_STATUS } from './model';

export type AttentionKind = 'stock' | 'refund' | 'reversal';

/** One entry of the needs-attention queue, whatever its kind. */
export interface AttentionEntry {
  key: string;
  kind: AttentionKind;
  /** The order it belongs to; a payout reversal names only its refund. */
  orderNumber: string | null;
  /** The server's reason, word for word (a reversal without one says what its status means). */
  reason: string;
  /** Quantity or amount, reference and state. */
  detail: string;
}

export const ATTENTION_KIND: Readonly<Record<AttentionKind, { label: string; tone: BadgeTone }>> = {
  stock: { label: 'Stock hold', tone: 'warning' },
  refund: { label: 'Refund', tone: 'danger' },
  reversal: { label: 'Payout reversal', tone: 'danger' },
};

const HOLD_STATE: Readonly<Record<string, string>> = {
  RESERVED: 'still on hold',
  CONSUMED: 'sold without a stock movement',
};

const MONEY_STATE: Readonly<Record<string, string>> = {
  REQUESTED: 'requested',
  APPROVED: 'approved',
  PROCESSING: 'being sent',
  PENDING_VERIFICATION: 'waiting for the payment provider',
  FAILED: 'failed',
};

const REVERSAL_REASON: Readonly<Record<string, string>> = {
  PENDING_VERIFICATION: 'The payment provider has not confirmed this payout reversal.',
  FAILED: 'The payment provider refused this payout reversal.',
};

const words = (map: Readonly<Record<string, string>>, code: string) =>
  map[code] ?? code.replace(/_/g, ' ').toLowerCase();

/** Every entry of the queue: stock holds, then refunds, then payout reversals, in server order. */
export function attentionEntries(queue: AttentionQueue): AttentionEntry[] {
  return [
    ...queue.stock.map((s) => ({
      key: `stock:${s.id}`,
      kind: 'stock' as const,
      orderNumber: s.orderNumber,
      reason: s.reason,
      detail: [
        formatCount(s.qty, 'unit'),
        words(HOLD_STATE, s.status),
        `order ${(ORDER_STATUS[s.orderStatus]?.label ?? s.orderStatus).toLowerCase()}`,
      ].join(' · '),
    })),
    ...queue.refunds.map((r) => ({
      key: `refund:${r.id}`,
      kind: 'refund' as const,
      orderNumber: r.orderNumber,
      reason: r.reason,
      detail: [formatRupees(r.amountPaise), r.refundNumber, words(MONEY_STATE, r.status)].join(
        ' · ',
      ),
    })),
    ...queue.reversals.map((v) => ({
      key: `reversal:${v.id}`,
      kind: 'reversal' as const,
      orderNumber: null,
      reason: v.error ?? REVERSAL_REASON[v.status] ?? 'This payout reversal needs a decision.',
      detail: [
        formatRupees(v.amountPaise),
        v.refundNumber ? `refund ${v.refundNumber}` : null,
        words(MONEY_STATE, v.status),
      ]
        .filter(Boolean)
        .join(' · '),
    })),
  ];
}

/** The order list filtered to one order (the queue names orders by number, not by id). */
export const attentionHref = (orderNumber: string) =>
  `/orders?q=${encodeURIComponent(orderNumber)}`;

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
