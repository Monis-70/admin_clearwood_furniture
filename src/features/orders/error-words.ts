import type { ErrorRule } from '@/lib/api/error-messages';
import type { ApiError } from '@/lib/api/errors';
import { formatDateTime } from '@/lib/format/datetime';

import { SHIPMENT_STATUS } from './model';

const detail = (error: ApiError, key: string): unknown =>
  error.details && typeof error.details === 'object'
    ? (error.details as Record<string, unknown>)[key]
    : undefined;

/**
 * Words for the money refusals of backend Phase 3 (4ef517f, ADM-04): cash on delivery, refunds,
 * credit notes, payment settings, reconciliation and the status guard. Most keep the API's
 * sentence, which is written for staff and names the order or the amount; the title names the
 * situation. The orders API module registers them, so they load with the screens that can meet
 * them rather than with every page.
 */
export const ORDER_MONEY_ERRORS: Readonly<Record<string, ErrorRule>> = {
  STATUS_REQUIRES_ACTION: { title: 'Use its own action', useServerMessage: true, tone: 'warning' },
  COD_NOT_COLLECTABLE: {
    title: 'Not out for delivery yet',
    message: 'Cash is recorded once the order is out for delivery or delivered.',
    tone: 'warning',
  },
  COD_ALREADY_COLLECTED: {
    title: 'Already recorded',
    message: 'The cash for this order is already recorded. Reload the order to see it.',
    fromDetails: (error) => {
      const at = detail(error, 'collectedAt');
      return typeof at === 'string' ? `Already recorded on ${formatDateTime(at)}.` : null;
    },
    action: 'reload',
    tone: 'info',
  },
  NOT_A_COD_ORDER: {
    title: 'Not a cash-on-delivery order',
    message: 'This order was not placed for cash on delivery, so there is no cash to record.',
    tone: 'warning',
  },
  COD_NOTHING_DUE: {
    title: 'Nothing due',
    message: 'Nothing is due on this order, so there is no cash to record.',
    tone: 'info',
  },
  COD_AMOUNT_MISMATCH: {
    title: 'Not the amount due',
    useServerMessage: true,
    action: 'fix-input',
    tone: 'warning',
  },
  REFUND_NOT_POSSIBLE: { title: 'No refund possible', useServerMessage: true, tone: 'warning' },
  // The refund calculator's refusals (refundCalculator.ts): the sentence names the line or sum.
  REFUND_CALCULATION_INVALID: {
    title: "This refund doesn't work out",
    useServerMessage: true,
    action: 'fix-input',
    tone: 'warning',
  },
  REFUND_NOT_APPROVABLE: {
    title: 'Cannot be approved now',
    message:
      'This refund has moved on since you opened it. Reload the order to see where it stands.',
    action: 'reload',
    tone: 'warning',
  },
  REFUND_NOT_EXECUTABLE: {
    title: 'Cannot be recorded now',
    message:
      'Only an approved refund, or one that failed, can be paid. Reload the order to see where this one stands.',
    action: 'reload',
    tone: 'warning',
  },
  REFUND_ALREADY_EXECUTING: {
    title: 'Already being recorded',
    message: 'This refund is already being paid. Reload the order in a moment to see the result.',
    action: 'wait',
    tone: 'info',
  },
  // A 403 that is about the refund, not about permissions (ADM-05).
  REFUND_AWAITING_VERIFICATION: {
    title: 'Waiting for the payment provider',
    message: 'Nobody can act on this refund until reconciliation learns whether its money moved.',
    tone: 'warning',
  },
  PAYOUT_REFERENCE_REQUIRED: {
    title: 'Payment reference needed',
    useServerMessage: true,
    action: 'fix-input',
    tone: 'warning',
  },
  PAYOUT_NOT_EXPECTED: { title: 'Refunded online', useServerMessage: true, tone: 'warning' },
  // One code, three situations since A-078; the API's sentence says which.
  REFUND_LINE_EXCEEDED: {
    title: 'This refund no longer fits',
    message: "Another refund has already returned some of these items. Check the order's refunds.",
    useServerMessage: true,
    action: 'reload',
    tone: 'warning',
  },
  REFUND_EXCEEDS_PAID: {
    title: 'More than was paid',
    useServerMessage: true,
    action: 'reload',
    tone: 'warning',
  },
  REFUND_EXCEEDS_SHIPPING: {
    title: 'Delivery charge already refunded',
    useServerMessage: true,
    action: 'reload',
    tone: 'warning',
  },
  REFUND_EXCEEDS_LINE: {
    title: 'More than was ordered',
    useServerMessage: true,
    action: 'reload',
    tone: 'warning',
  },
  // Never retried (A-036): NO_PARTS keeps the API's sentence, which says to prepare it by hand.
  CREDIT_NOTE_NOT_ISSUABLE: {
    title: 'No credit note for this refund',
    message: 'A credit note follows a processed refund, and this refund is not processed yet.',
    fromDetails: (error) => (detail(error, 'reason') === 'NO_PARTS' ? error.message || null : null),
    tone: 'warning',
  },
  CREDIT_NOTE_MISMATCH: {
    title: "The refund doesn't add up",
    useServerMessage: true,
    tone: 'warning',
  },
  SETTING_NOT_AVAILABLE: {
    title: 'Not available on this server',
    useServerMessage: true,
    action: 'fix-input',
    tone: 'warning',
  },
  RECONCILIATION_RUNNING: {
    title: 'Already running',
    message: 'Reconciliation is already running. Try again in a minute.',
    action: 'wait',
    tone: 'info',
  },
};

const statusWords = (status: unknown): string | null =>
  typeof status === 'string' ? (SHIPMENT_STATUS[status]?.label ?? status).toLowerCase() : null;

/**
 * The parcel refusals of backend Part B (7368b77, a3f689c, cee0d24, 55d03fc, 63c8ac3, 332888c),
 * in the handoff's words. A parcel that moved under the operator, a tracking number or pickup
 * already booked, or a failed delivery already settled all say what it is now, then reload.
 */
export const PARCEL_ERRORS: Readonly<Record<string, ErrorRule>> = {
  SHIPMENT_CHANGED: {
    title: 'The parcel changed',
    message: 'This parcel changed while you were working on it. Reload and try again.',
    fromDetails: (error) => {
      const now = statusWords(detail(error, 'actual'));
      return now
        ? `This parcel changed while you were working on it: it is ${now} now. Reload and try again.`
        : null;
    },
    action: 'reload',
    tone: 'warning',
  },
  AWB_ALREADY_ASSIGNED: {
    title: 'Tracking number already on the parcel',
    message: 'This parcel already has a tracking number.',
    fromDetails: (error) => {
      const awb = detail(error, 'awbNumber');
      return typeof awb === 'string' ? `This parcel already has tracking number ${awb}.` : null;
    },
    action: 'reload',
    tone: 'info',
  },
  PROVIDER_OPERATION_DUPLICATE: {
    title: 'Pickup already booked',
    message: 'This pickup is already booked for that day. Choose another day to move it.',
    action: 'fix-input',
    tone: 'info',
  },
  NDR_NOT_ACTIONABLE: {
    title: 'Nothing left to decide',
    message: 'There is no failed delivery left to decide on this parcel. Reload the order.',
    fromDetails: (error) => {
      const now = statusWords(detail(error, 'shipmentStatus'));
      return now
        ? `This parcel is ${now} now, so there is no failed delivery left to decide. Reload the order.`
        : null;
    },
    action: 'reload',
    tone: 'info',
  },
  NDR_ALREADY_RESOLVED: {
    title: 'Already decided',
    useServerMessage: true,
    action: 'reload',
    tone: 'info',
  },
  SHIPPING_PROVIDER_DISABLED: {
    title: 'Courier not available',
    message: "This courier can't be used here. Choose another, or ship it by hand.",
    action: 'fix-input',
    tone: 'warning',
  },
  // 7368b77: a return step another step overtook; reload it.
  RETURN_CHANGED: {
    title: 'The return changed',
    message: 'This return changed while you were working on it. Reload and try again.',
    fromDetails: (error) => {
      const now = detail(error, 'actual');
      return typeof now === 'string'
        ? `This return changed while you were working on it: it is ${now.replace(/_/g, ' ').toLowerCase()} now. Reload and try again.`
        : null;
    },
    action: 'reload',
    tone: 'warning',
  },
  // cee0d24: a return step its status no longer allows.
  RETURN_TRANSITION_INVALID: {
    title: 'The return moved on',
    message: 'This return has already moved on. Reload it to see where it is.',
    action: 'reload',
    tone: 'warning',
  },
  // 8e0b91c (UX-46): the docket number is already on another parcel; shown on the AWB field.
  AWB_TAKEN: {
    title: 'Tracking number already used',
    useServerMessage: true,
    fromDetails: (error) => {
      const awb = detail(error, 'awbNumber');
      const parcel = detail(error, 'shipmentNumber');
      const order = detail(error, 'orderNumber');
      const courier = detail(error, 'courierName');
      if (typeof awb !== 'string' || typeof parcel !== 'string' || typeof order !== 'string') {
        return null;
      }
      const by = typeof courier === 'string' && courier ? ` (${courier})` : '';
      return `AWB ${awb} is already on parcel ${parcel} of order ${order}${by}. Check the number on the docket.`;
    },
    action: 'fix-input',
    tone: 'warning',
  },
};

/**
 * The order refusals of backend Part C (86aab16, 84cfcca, 5fde0d8, 07294dd, 748e84c, B0): an
 * order that follows its parcel, a cancel a booked parcel stops, an open return, units a return
 * holds, and a PDF still being prepared. The API's sentence names the parcel or the return; the
 * links to them come with their B items.
 */
export const ORDER_PART_C_ERRORS: Readonly<Record<string, ErrorRule>> = {
  ORDER_FOLLOWS_PARCELS: {
    title: 'The order follows its parcel',
    useServerMessage: true,
    tone: 'info',
  },
  ORDER_NOT_CANCELLABLE: {
    title: 'The order cannot be cancelled',
    useServerMessage: true,
    fromDetails: (error) => {
      const parcel = detail(error, 'shipmentNumber');
      return typeof parcel === 'string'
        ? `Parcel ${parcel} is already booked with a courier. Cancel the parcel first, then cancel the order.`
        : null;
    },
    tone: 'warning',
  },
  RETURN_OPEN: {
    title: 'A return is open',
    useServerMessage: true,
    tone: 'warning',
  },
  REFUND_UNITS_IN_RETURN: {
    title: 'Units are coming back in a return',
    useServerMessage: true,
    tone: 'warning',
  },
  DOCUMENT_NOT_READY: {
    title: 'PDF still being prepared',
    message: "This document's PDF is still being prepared. Try again in a minute.",
    retryable: true,
    action: 'retry',
    tone: 'info',
    ownWait: true,
  },
};
