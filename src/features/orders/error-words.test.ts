import { describe, expect, it } from 'vitest';

import { describeError } from '@/lib/api/error-messages';
import { ApiError } from '@/lib/api/errors';

// The screens get these words through the orders API module, and so does this test.
import './api';

const refusal = (status: number, code: string, message: string, details: unknown = null) =>
  new ApiError({ status, code, message, details, requestId: 'req-1', method: 'POST', path: '/x' });

/** [status, code, the API's sentence at 4ef517f, details, title, what staff read]. */
const PHASE_3: readonly (readonly [number, string, string, unknown, string, string])[] = [
  [
    422,
    'STATUS_REQUIRES_ACTION',
    'Use Cancel order instead: it puts the stock back and starts any refund.',
    { action: 'CANCEL' },
    'Use its own action',
    'Use Cancel order instead: it puts the stock back and starts any refund.',
  ],
  [
    409,
    'COD_NOT_COLLECTABLE',
    'Cash is collected on delivery, and order CW-1042 is CONFIRMED: record the cash once the order is out for delivery or delivered.',
    { status: 'CONFIRMED' },
    'Not out for delivery yet',
    'Cash is recorded once the order is out for delivery or delivered.',
  ],
  [
    409,
    'COD_ALREADY_COLLECTED',
    'The cash for order CW-1042 is already recorded as collected.',
    { orderNumber: 'CW-1042', collectedAt: '2026-12-08T12:12:00.000Z' },
    'Already recorded',
    'Already recorded on 08 Dec 2026, 17:42\u00a0IST.',
  ],
  [
    409,
    'NOT_A_COD_ORDER',
    'Order CW-1042 was not placed for cash on delivery: there is no cash to record.',
    null,
    'Not a cash-on-delivery order',
    'This order was not placed for cash on delivery, so there is no cash to record.',
  ],
  [
    409,
    'COD_NOTHING_DUE',
    'Nothing is due on order CW-1042: there is no cash to record.',
    null,
    'Nothing due',
    'Nothing is due on this order, so there is no cash to record.',
  ],
  [
    422,
    'COD_AMOUNT_MISMATCH',
    'The cash collected is the amount due, ₹12,400.00. If the crew collected a different sum, settle it with the customer first: only the amount due can be recorded.',
    { duePaise: 1_240_000, amountPaise: 1_200_000 },
    'Not the amount due',
    'The cash collected is the amount due, ₹12,400.00. If the crew collected a different sum, settle it with the customer first: only the amount due can be recorded.',
  ],
  [
    422,
    'REFUND_NOT_POSSIBLE',
    'This order has no captured payment to refund against',
    null,
    'No refund possible',
    'This order has no captured payment to refund against',
  ],
  [
    422,
    'REFUND_CALCULATION_INVALID',
    'Only 1 unit(s) of OSLO-3 can still be refunded',
    { orderItemId: 'oi_1', requested: 2, available: 1 },
    "This refund doesn't work out",
    'Only 1 unit(s) of OSLO-3 can still be refunded',
  ],
  [
    409,
    'REFUND_NOT_APPROVABLE',
    'A refund in PROCESSED cannot be approved',
    null,
    'Cannot be approved now',
    'This refund has moved on since you opened it. Reload the order to see where it stands.',
  ],
  [
    409,
    'REFUND_NOT_EXECUTABLE',
    'A refund in REQUESTED cannot be executed',
    null,
    'Cannot be recorded now',
    'Only an approved refund, or one that failed, can be paid. Reload the order to see where this one stands.',
  ],
  [
    409,
    'REFUND_ALREADY_EXECUTING',
    'This refund is already being executed',
    { status: 'PROCESSING' },
    'Already being recorded',
    'This refund is already being paid. Reload the order in a moment to see the result.',
  ],
  [
    403,
    'REFUND_AWAITING_VERIFICATION',
    'This refund is awaiting verification with the provider and cannot be acted on',
    { refundNumber: 'CW-1042/R01' },
    'Waiting for the payment provider',
    'Nobody can act on this refund until reconciliation learns whether its money moved.',
  ],
  [
    422,
    'PAYOUT_REFERENCE_REQUIRED',
    'A cash-on-delivery refund is paid outside the system: pay the customer by bank transfer or UPI, then record how and the payment reference (the UTR).',
    { field: 'payout' },
    'Payment reference needed',
    'A cash-on-delivery refund is paid outside the system: pay the customer by bank transfer or UPI, then record how and the payment reference (the UTR).',
  ],
  [
    422,
    'PAYOUT_NOT_EXPECTED',
    'This order was paid online, so Razorpay refunds it: a payout reference is recorded only for a cash-on-delivery refund.',
    { field: 'payout' },
    'Refunded online',
    'This order was paid online, so Razorpay refunds it: a payout reference is recorded only for a cash-on-delivery refund.',
  ],
  [
    409,
    'REFUND_LINE_EXCEEDED',
    'Some of these units were put in a parcel after this refund was asked for. Reject it and refund what the customer has not received.',
    { refundNumber: 'CW-1042/R01', orderItemIds: ['oi_1'] },
    'This refund no longer fits',
    'Some of these units were put in a parcel after this refund was asked for. Reject it and refund what the customer has not received.',
  ],
  [
    409,
    'REFUND_EXCEEDS_PAID',
    'This refund would take back more than was paid for the order',
    null,
    'More than was paid',
    'This refund would take back more than was paid for the order',
  ],
  [
    409,
    'REFUND_EXCEEDS_SHIPPING',
    'Another refund has already given back this order’s delivery charge or rounding',
    null,
    'Delivery charge already refunded',
    'Another refund has already given back this order’s delivery charge or rounding',
  ],
  [
    409,
    'REFUND_EXCEEDS_LINE',
    'This refund would take back more of an order line than was ordered',
    null,
    'More than was ordered',
    'This refund would take back more of an order line than was ordered',
  ],
  [
    422,
    'CREDIT_NOTE_NOT_ISSUABLE',
    'This refund records no items, delivery charge or rounding, so a credit note could not state the tax it reverses. A refund of a payment the order did not take needs none; for an older cancellation refund, prepare the credit note by hand.',
    { status: 'PROCESSED', reason: 'NO_PARTS' },
    'No credit note for this refund',
    'This refund records no items, delivery charge or rounding, so a credit note could not state the tax it reverses. A refund of a payment the order did not take needs none; for an older cancellation refund, prepare the credit note by hand.',
  ],
  [
    409,
    'CREDIT_NOTE_MISMATCH',
    'This refund’s items, delivery and rounding do not add up to its amount, so a credit note would misstate it. Check this refund before issuing one.',
    { refundNumber: 'CW-1042/R01', amountPaise: 100, partsPaise: 99 },
    "The refund doesn't add up",
    'This refund’s items, delivery and rounding do not add up to its amount, so a credit note would misstate it. Check this refund before issuing one.',
  ],
  [
    422,
    'SETTING_NOT_AVAILABLE',
    "Confirming a guest's mobile number needs a working SMS provider: this server sends one-time codes only to its log (OTP_DRIVER=log), so no shopper would receive one. Set up SMS first, then switch this on.",
    { field: 'codGuestVerification' },
    'Not available on this server',
    "Confirming a guest's mobile number needs a working SMS provider: this server sends one-time codes only to its log (OTP_DRIVER=log), so no shopper would receive one. Set up SMS first, then switch this on.",
  ],
  [
    409,
    'RECONCILIATION_RUNNING',
    'Reconciliation is already running. Try again in a minute.',
    null,
    'Already running',
    'Reconciliation is already running. Try again in a minute.',
  ],
];

/** Backend Part B's parcel refusals (B0, ADM-04): [status, code, the API's sentence, details, title, words]. */
const PART_B: readonly (readonly [number, string, string, unknown, string, string])[] = [
  [
    409,
    'SHIPMENT_CHANGED',
    'Shipment CW-1042/S01 is IN_TRANSIT now, not PICKED_UP.',
    { shipmentNumber: 'CW-1042/S01', expected: 'PICKED_UP', actual: 'IN_TRANSIT' },
    'The parcel changed',
    'This parcel changed while you were working on it: it is in transit now. Reload and try again.',
  ],
  [
    409,
    'AWB_ALREADY_ASSIGNED',
    'Shipment CW-1042/S01 already has AWB SFX778812.',
    { awbNumber: 'SFX778812' },
    'Tracking number already on the parcel',
    'This parcel already has tracking number SFX778812.',
  ],
  [
    409,
    'PROVIDER_OPERATION_DUPLICATE',
    'A pickup is already scheduled for 2026-12-12.',
    null,
    'Pickup already booked',
    'This pickup is already booked for that day. Choose another day to move it.',
  ],
  [
    422,
    'NDR_NOT_ACTIONABLE',
    'Shipment CW-1042/S01 is DELIVERED; this NDR cannot be acted on.',
    { ndrId: 'ndr_1', shipmentNumber: 'CW-1042/S01', shipmentStatus: 'DELIVERED' },
    'Nothing left to decide',
    'This parcel is delivered now, so there is no failed delivery left to decide. Reload the order.',
  ],
  [
    409,
    'NDR_ALREADY_RESOLVED',
    'This failed delivery was already settled.',
    null,
    'Already decided',
    'This failed delivery was already settled.',
  ],
  [
    409,
    'RETURN_CHANGED',
    'Return CW-1042/R01 is RECEIVED now, not APPROVED.',
    { returnNumber: 'CW-1042/R01', from: 'APPROVED', to: 'RECEIVED', actual: 'RECEIVED' },
    'The return changed',
    'This return changed while you were working on it: it is received now. Reload and try again.',
  ],
  [
    409,
    'RETURN_TRANSITION_INVALID',
    'A return cannot go from COMPLETED to APPROVED.',
    { from: 'COMPLETED', to: 'APPROVED' },
    'The return moved on',
    'This return has already moved on. Reload it to see where it is.',
  ],
  [
    422,
    'SHIPPING_PROVIDER_DISABLED',
    'Shipping provider MOCK is disabled.',
    { provider: 'MOCK' },
    'Courier not available',
    "This courier can't be used here. Choose another, or ship it by hand.",
  ],
];

describe('Part B parcel refusals (B0, ADM-04)', () => {
  it.each(PART_B)('words %i %s for staff', (status, code, sentence, details, title, text) => {
    const shown = describeError(refusal(status, code, sentence, details));
    expect(shown.title).toBe(title);
    expect(shown.message).toBe(text);
  });
});
describe('Phase 3 money refusals (ADM-04)', () => {
  it.each(PHASE_3)('words %i %s for staff', (status, code, sentence, details, title, text) => {
    const shown = describeError(refusal(status, code, sentence, details));
    expect(shown.title).toBe(title);
    expect(shown.message).toBe(text);
    expect(shown.retryable).toBe(false);
  });

  it('says when the cash was recorded only when the API says so', () => {
    expect(
      describeError(refusal(409, 'COD_ALREADY_COLLECTED', 'Already.', { collectedAt: null }))
        .message,
    ).toBe('The cash for this order is already recorded. Reload the order to see it.');
  });

  it('reads a credit-note refusal without a reason as a refund not processed yet', () => {
    expect(
      describeError(
        refusal(422, 'CREDIT_NOTE_NOT_ISSUABLE', 'A credit note follows a processed refund', {
          status: 'APPROVED',
        }),
      ).message,
    ).toBe('A credit note follows a processed refund, and this refund is not processed yet.');
  });

  it('never reads a refund awaiting verification as a missing permission', () => {
    const shown = describeError(
      refusal(403, 'REFUND_AWAITING_VERIFICATION', 'This refund is awaiting verification'),
    );
    expect(`${shown.title} ${shown.message}`).not.toMatch(/permission/i);
  });
});

/** Backend Part C's order refusals (B0, ADM-04): [status, code, the API's sentence, details, title, words]. */
const PART_C: readonly (readonly [number, string, string, unknown, string, string])[] = [
  [
    409,
    'ORDER_FOLLOWS_PARCELS',
    'This order follows its parcel CW-1042/S01: move the parcel, and the order moves with it.',
    {
      from: 'SHIPPED',
      to: 'DELIVERED',
      shipmentNumber: 'CW-1042/S01',
      allowed: [],
      field: 'status',
    },
    'The order follows its parcel',
    'This order follows its parcel CW-1042/S01: move the parcel, and the order moves with it.',
  ],
  [
    409,
    'ORDER_NOT_CANCELLABLE',
    'This order has been dispatched and can no longer be cancelled.',
    { reason: 'DISPATCHED', shipmentId: 'shp_1', shipmentNumber: 'CW-1042/S01' },
    'The order cannot be cancelled',
    'Parcel CW-1042/S01 is already booked with a courier. Cancel the parcel first, then cancel the order.',
  ],
  [
    409,
    'RETURN_OPEN',
    'Return CW-1042/R01 is open: cancel or reject it first.',
    { returnNumber: 'CW-1042/R01', allowed: [], field: 'status' },
    'A return is open',
    'Return CW-1042/R01 is open: cancel or reject it first.',
  ],
  [
    409,
    'REFUND_UNITS_IN_RETURN',
    '1 unit of OAK-1 is coming back in return CW-1042/R01: refund it through that return, or cancel that return first. None can be refunded here.',
    { sku: 'OAK-1', returnNumber: 'CW-1042/R01' },
    'Units are coming back in a return',
    '1 unit of OAK-1 is coming back in return CW-1042/R01: refund it through that return, or cancel that return first. None can be refunded here.',
  ],
  [
    503,
    'DOCUMENT_NOT_READY',
    'The PDF is not ready.',
    null,
    'PDF still being prepared',
    "This document's PDF is still being prepared. Try again in a minute.",
  ],
];

describe('Part C order refusals (B0, ADM-04)', () => {
  it.each(PART_C)('words %i %s for staff', (status, code, sentence, details, title, text) => {
    const shown = describeError(refusal(status, code, sentence, details));
    expect(shown.title).toBe(title);
    expect(shown.message).toBe(text);
  });

  it('keeps the sentence when a refused cancel names no parcel', () => {
    expect(
      describeError(refusal(409, 'ORDER_NOT_CANCELLABLE', 'Too late to cancel.', { reason: 'X' }))
        .message,
    ).toBe('Too late to cancel.');
  });
});
