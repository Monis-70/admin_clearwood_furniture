/**
 * Plain words for the server's money check (`GET /admin/orders/{id}/ledger-check`), one entry per
 * check the pinned backend emits. The server decides every result; this only names each check, says
 * whether its numbers are rupees or counts, and what to do when it fails. A name the admin does not
 * know yet (later backend phases add checks) falls back to the raw name and the server's sentence.
 */
export type CheckUnit = 'money' | 'count';

export interface CheckCopy {
  label: string;
  /** Shown when the check fails. */
  todo: string;
  unit: CheckUnit;
}

export type CheckDescription = (CheckCopy & { known: true }) | { known: false; label: string };

const REPORT = 'Report the order number to the developers and leave the order as it is meanwhile.';
const PROVIDER =
  "Compare the order's payouts with the payment provider's dashboard before any refund.";

const EXACT = new Map<string, CheckCopy>([
  [
    'lines_sum_to_grand_total',
    { label: 'The item lines add up to the order total', todo: REPORT, unit: 'money' },
  ],
  [
    'frozen_breakdown_matches_columns',
    {
      label: 'The price breakdown saved at checkout matches the order total',
      todo: REPORT,
      unit: 'money',
    },
  ],
  [
    'paid_equals_captured',
    {
      label: 'What the order says was paid matches the payments received',
      todo: "Compare the order's payments with the payment provider before shipping or refunding it.",
      unit: 'money',
    },
  ],
  [
    'refunded_within_paid',
    {
      label: 'No more is refunded than was paid',
      todo: "Raise no further refund. Compare the order's refunds with the payment provider.",
      unit: 'money',
    },
  ],
  [
    'at_most_one_captured_payment',
    {
      label: 'The customer paid once',
      todo: "The customer paid more than once. The extra payment must go back: check the order's refunds.",
      unit: 'count',
    },
  ],
  [
    'transfers_equal_transferable',
    { label: 'The payouts add up to the payment', todo: PROVIDER, unit: 'money' },
  ],
  [
    'allocations_match_transfers',
    { label: 'The payouts sent match the planned split', todo: PROVIDER, unit: 'money' },
  ],
  [
    'no_orphan_reservations',
    {
      label: 'A closed order holds no stock',
      todo: 'Units are still held for this closed order, so nobody else can buy them. The reconciliation sweep releases them; if they stay held, report the order number.',
      unit: 'count',
    },
  ],
  [
    'consumed_reservations_have_ledger_rows',
    {
      label: 'Every unit sold has a stock movement',
      todo: "Stock was marked as sold without a stock movement. Check the variant's stock against its history in Inventory; Needs attention lists the hold.",
      unit: 'count',
    },
  ],
  [
    'committed_order_consumed_its_stock',
    {
      label: 'The confirmed order has taken its stock off',
      todo: "Some units of this confirmed order were never taken off stock. The reconciliation sweep retries them; if this stays, check the variant's stock in Inventory.",
      unit: 'count',
    },
  ],
  [
    'closed_order_holds_no_money',
    {
      label: 'A closed order keeps no money',
      todo: "This cancelled, expired or failed order still holds the customer's money. It must be refunded in full: follow its refund in Needs attention.",
      unit: 'money',
    },
  ],
  [
    'processed_refunds_equal_order_refunded',
    {
      label: "The refunds paid add up to the order's refunded total",
      todo: "Compare the order's refunds with the payment provider before refunding again.",
      unit: 'money',
    },
  ],
  [
    'reversed_within_transferred',
    {
      label: 'No more is taken back from payouts than was paid out',
      todo: PROVIDER,
      unit: 'money',
    },
  ],
  [
    'no_silently_stuck_refunds',
    {
      label: 'No refund is stuck',
      todo: 'A refund has waited too long for the payment provider. Needs attention lists it and says why.',
      unit: 'count',
    },
  ],
  [
    'refunded_plus_reserved_within_paid',
    {
      label: 'Refunds, including those in progress, stay within what was paid',
      todo: 'Raise no further refund until the refunds in progress have finished.',
      unit: 'money',
    },
  ],
  [
    'reservation_is_not_orphaned',
    {
      label: 'Money set aside for a refund belongs to a refund in progress',
      todo: REPORT,
      unit: 'count',
    },
  ],
  [
    'no_foreign_shipment_items',
    {
      label: "The parcels carry only this order's items",
      todo: 'A parcel lists an item from another order. Stop it before it reaches the courier and report the order number.',
      unit: 'count',
    },
  ],
  [
    'cod_allocated_equals_due',
    {
      label: 'The cash to collect on its parcels equals what is due',
      todo: 'The cash-on-delivery amounts on the parcels do not add up to what the customer still owes. Hand no parcel to the courier until this is resolved; report the order number.',
      unit: 'money',
    },
  ],
  [
    'invoice_total_matches_order',
    {
      label: 'The tax invoice total matches the order',
      todo: 'Do not send this invoice; report the order number.',
      unit: 'money',
    },
  ],
  [
    'invoice_tax_matches_order',
    {
      label: 'The GST on the tax invoice matches the order',
      todo: 'Do not send this invoice; report the order number.',
      unit: 'money',
    },
  ],
  [
    'one_invoice_per_order',
    {
      label: 'The order has one tax invoice',
      todo: 'The order has more than one tax invoice. Send only the first and report the order number.',
      unit: 'count',
    },
  ],
]);

/** Checks the server repeats per payout, refund or SKU: the name ends with that reference. */
const BY_PREFIX: readonly (readonly [prefix: string, copy: (ref: string) => CheckCopy])[] = [
  [
    'reversals_match_transfer_',
    (ref) => ({ label: `The reversals of payout …${ref} add up`, todo: PROVIDER, unit: 'money' }),
  ],
  [
    'reversal_within_transfer_',
    (ref) => ({
      label: `No more is taken back than payout …${ref} holds`,
      todo: PROVIDER,
      unit: 'money',
    }),
  ],
  [
    'reversed_plus_reserved_within_transfer_',
    (ref) => ({
      label: `Reversals, including those in progress, stay within payout …${ref}`,
      todo: PROVIDER,
      unit: 'money',
    }),
  ],
  [
    'refund_reversals_within_amount_',
    (ref) => ({
      label: `Refund ${ref} takes back no more than its amount from payouts`,
      todo: PROVIDER,
      unit: 'money',
    }),
  ],
  [
    'refund_no_reversals_',
    (ref) => ({
      label: `Refund ${ref} takes nothing back from payouts (none were made)`,
      todo: PROVIDER,
      unit: 'money',
    }),
  ],
  [
    'shipped_within_ordered_',
    (ref) => ({
      label: `No more shipped than ordered (SKU ${ref})`,
      todo: 'Cancel the extra shipment before it reaches the courier.',
      unit: 'count',
    }),
  ],
  [
    'fulfilled_matches_dispatched_',
    (ref) => ({
      label: `The shipped count matches the parcels sent (SKU ${ref})`,
      todo: REPORT,
      unit: 'count',
    }),
  ],
  [
    'returned_within_delivered_',
    (ref) => ({
      label: `No more returned than delivered (SKU ${ref})`,
      todo: "Check the return request's quantities against the delivered parcels.",
      unit: 'count',
    }),
  ],
  [
    'credit_note_matches_refund_',
    (ref) => ({
      label: `The credit note matches refund ${ref}`,
      todo: 'Do not send this credit note; report the order number.',
      unit: 'money',
    }),
  ],
];

export function describeCheck(name: string): CheckDescription {
  const exact = EXACT.get(name);
  if (exact) return { ...exact, known: true };
  for (const [prefix, copy] of BY_PREFIX) {
    if (name.startsWith(prefix) && name.length > prefix.length) {
      return { ...copy(name.slice(prefix.length)), known: true };
    }
  }
  return { known: false, label: name };
}
