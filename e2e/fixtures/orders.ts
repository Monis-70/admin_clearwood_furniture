import { findIndianState } from '../../src/contracts/shared/constants';
import {
  type CancelBlockedReason,
  isNdrAction,
  isNdrStatus,
  isNotificationChannel,
  isNotificationEvent,
  isNotificationStatus,
  isOrderStatus,
  isPackagingType,
  isPaymentStatus,
  isRefundReason,
  isShipmentStatus,
  type LedgerCheckUnit,
  NDR_ACTIONS,
  type NdrAction,
  type NotificationChannel,
  type NotificationEvent,
  type NotificationStatus,
  type OrderChannel,
  type OrderStatus,
  type PackagingType,
  type Permission,
  type RefundReason,
  type RefundStatus,
  type ShipmentStatus,
  TEMPLATED_NOTIFICATION_EVENTS,
} from '../../src/contracts/shared/enums';
import { formatINR } from '../../src/contracts/shared/money';
import {
  shipmentCreateBodySchema,
  type ReportQuery,
} from '../../src/contracts/shared/schemas/fulfilment';
import type {
  NdrAllowedAction,
  NdrRecordDto,
  NotificationLogDto,
  OrderDocumentDto,
  ShipmentAllowedAction,
  ShipmentDto,
  ShipmentPackageDto,
} from '../../src/contracts/shared/types/fulfilment';
import type {
  AdminOrderDetailDto,
  AdminOrderRowDto,
  CodCollectionDto,
  LedgerCheckDto,
  OrderAddressDto,
  OrderAllowedAction,
  PaymentAttentionCountsDto,
  OrderDto,
  OrderItemDto,
  OrderTimelineEntryDto,
  PaymentAttentionCodDto,
  PaymentAttentionDto,
  PaymentAttentionRefundDto,
  PaymentAttentionReversalDto,
  PaymentAttentionStockDto,
  PaymentAttentionTransferDto,
  PaymentDto,
  PaymentSettingsDto,
  PaymentTransferDto,
  ReconciliationReportDto,
  RefundDto,
  SplitAllocationDto,
  StockReservationDto,
} from '../../src/contracts/shared/types/order';
import type {
  LineBreakdown,
  PriceBreakdown,
  PriceComponent,
} from '../../src/contracts/shared/types/pricing';
import type { InvoiceIssued, ReportTotals } from '../../src/features/orders/api';
import { endpoints } from '../../src/lib/api/endpoints';
import type { FakeAccount, FakeApi, FakeReply, ServeCall } from '../fake-api';

import {
  ago,
  ahead,
  all,
  mediaUrl,
  narrow,
  notFound,
  NOW,
  paginate,
  rupees,
  type Paging,
} from './kit';
import {
  ADMINS,
  BRANDS,
  customerById,
  productById,
  type CustomerRef,
  type ProductRef,
} from './reference';

/**
 * The fixture world for the orders, shipments and payments registry modules: 42 orders (two from
 * before the CW/2026-27 series began, then CW/2026-27/000001 to 000040), their parcels, delivery
 * problems (NDR), GST documents, stock holds, payments and payouts, and the notification log.
 *
 * Each order is built by replaying what happened to it (placement, payment, staff steps, courier
 * scans, cancels, refunds) through the same functions the write routes use, so an order from the
 * fixtures and one a test moves along read alike: every write changes the world the next read sees.
 *
 * Rich order: ord_1 (CW/2026-27/000024, partly shipped). Sparse order: ord_new (CW/2026-27/000038,
 * cash on delivery, placed 12 minutes before NOW: nothing shipped, no documents).
 */

/* ------------------------------------------------------------------ time */

/** [days, hours, minutes] before NOW; negative values reach past it. */
type Age = readonly [days: number, hours?: number, minutes?: number];

const at = (age: Age): string => ago(age[0], age[1] ?? 0, age[2] ?? 0);

/** `days` calendar days before Monday 7 Dec 2026, at an IST clock time: on(1, '14:05'). */
function on(days: number, time: string): Age {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return [days, 0, 10 * 60 + 30 - (hours * 60 + minutes)];
}

const plus = (age: Age, minutes: number): Age => [age[0], age[1] ?? 0, (age[2] ?? 0) - minutes];

/** 19:00 IST, `days` after the day of `age`: a courier's promised delivery. */
const eveningAfter = (age: Age, days: number): string => at(on(age[0] - days, '19:00'));

/** Email went on hold (MAIL_DRIVER=log) on 1 November, after the soft launch: later mail is only logged. */
const EMAIL_HOLD_SINCE = at(on(36, '00:00'));
/** The shipped-order SMS template was registered on DLT on 15 November; before that operators rejected it. */
const SMS_TEMPLATE_SINCE = at(on(22, '12:00'));
/** Meta paused the WhatsApp order template for a week in mid-November. */
const WHATSAPP_PAUSED = [at(on(20, '00:00')), at(on(14, '00:00'))] as const;
/** The outbox worker has not picked up the last few minutes' messages yet. */
const QUEUED_SINCE = at(on(0, '10:25'));

/* ------------------------------------------------------------- the shop */

/** The GSTIN's state: Maharashtra buyers pay CGST + SGST, everyone else IGST. */
const SELLER_STATE = 'MH';
const GST_BP = 1_800;
/** How long an online payment may take before its stock hold and the order lapse. */
const HOLD_MINUTES = 30;
const WAREHOUSE = 'BHIWANDI_WH';
const WAREHOUSE_PLACE = 'Bhiwandi, Maharashtra';
const TEMPO = 'Shree Sai Transport (local tempo)';

interface Kind {
  hsn: string;
  grams: number;
  mm: readonly [length: number, width: number, height: number];
  boxes: number;
  packaging: PackagingType;
}

/** By the type code in the SKU (CW-SOF-…): HSN code, shipping weight, carton and packaging. */
const KINDS: Readonly<Record<string, Kind>> = {
  SOF: { hsn: '940161', grams: 62_000, mm: [2_150, 950, 880], boxes: 1, packaging: 'OTHER' },
  SEC: { hsn: '940161', grams: 118_000, mm: [2_800, 1_850, 900], boxes: 3, packaging: 'OTHER' },
  COF: { hsn: '940360', grams: 28_000, mm: [1_250, 700, 480], boxes: 1, packaging: 'BOX' },
  TVU: { hsn: '940360', grams: 46_000, mm: [1_850, 520, 560], boxes: 2, packaging: 'FLAT_PACK' },
  ARM: { hsn: '940161', grams: 19_000, mm: [850, 800, 900], boxes: 1, packaging: 'BOX' },
  KBD: { hsn: '940350', grams: 142_000, mm: [2_150, 1_950, 450], boxes: 4, packaging: 'FLAT_PACK' },
  QBD: { hsn: '940350', grams: 96_000, mm: [2_100, 1_650, 420], boxes: 3, packaging: 'FLAT_PACK' },
  WRD: { hsn: '940350', grams: 158_000, mm: [2_100, 1_200, 320], boxes: 4, packaging: 'FLAT_PACK' },
  BST: { hsn: '940350', grams: 14_000, mm: [550, 450, 600], boxes: 1, packaging: 'BOX' },
  DIN: { hsn: '940360', grams: 78_000, mm: [1_900, 1_000, 220], boxes: 2, packaging: 'CRATE' },
  DCH: { hsn: '940169', grams: 21_000, mm: [1_000, 560, 500], boxes: 1, packaging: 'BOX' },
  DSK: { hsn: '940330', grams: 32_000, mm: [1_250, 650, 180], boxes: 1, packaging: 'FLAT_PACK' },
  BKS: { hsn: '940360', grams: 48_000, mm: [1_900, 900, 260], boxes: 2, packaging: 'FLAT_PACK' },
  SWG: { hsn: '940179', grams: 38_000, mm: [1_200, 1_000, 420], boxes: 2, packaging: 'BOX' },
  MIR: { hsn: '700992', grams: 9_500, mm: [1_000, 760, 120], boxes: 1, packaging: 'CRATE' },
  LMP: { hsn: '940521', grams: 6_500, mm: [1_650, 360, 360], boxes: 1, packaging: 'BOX' },
};
const CARE_KIT: Kind = {
  hsn: '340520',
  grams: 450,
  mm: [220, 160, 90],
  boxes: 1,
  packaging: 'BAG',
};
/** The twelve-seater set travels in nine crates. */
const MAHARAJA: Kind = {
  hsn: '940360',
  grams: 410_000,
  mm: [3_600, 1_300, 300],
  boxes: 9,
  packaging: 'CRATE',
};

const HUBS: Readonly<Record<string, string>> = {
  Bengaluru: 'Bengaluru (Hoskote) hub',
  Mumbai: 'Mumbai (Andheri) cross-dock',
  'New Delhi': 'Delhi (Bilaspur) hub',
  Chennai: 'Chennai (Red Hills) hub',
  Hyderabad: 'Hyderabad (Medchal) hub',
  Pune: 'Pune (Chakan) hub',
  Kolkata: 'Kolkata (Dankuni) hub',
  Ahmedabad: 'Ahmedabad (Changodar) hub',
  Jaipur: 'Jaipur (Bagru) hub',
  Kochi: 'Kochi (Kalamassery) hub',
  Lucknow: 'Lucknow (Chinhat) hub',
  Chandigarh: 'Chandigarh (Zirakpur) hub',
  Indore: 'Indore (Sanwer Road) hub',
  Bhubaneswar: 'Bhubaneswar (Khurda) hub',
  Guwahati: 'Guwahati (Amingaon) hub',
  Mysuru: 'Mysuru (Hebbal) hub',
};

/** The Razorpay Route split (mock driver): the workshop's share, the shop keeps the rest. */
const WORKSHOP = {
  key: 'CLEARWOOD_WORKSHOP',
  name: 'ClearWood Woodcraft LLP (Jodhpur workshop)',
  account: 'acc_Mx7Q2nW9yZp4Lk',
  rule: 'workshop-share',
  bp: 6_000,
} as const;
const RETAIL = {
  key: 'CLEARWOOD_RETAIL',
  name: 'ClearWood Furnitures Pvt Ltd',
  account: 'acc_Mx7PzK4dT1qW8e',
  rule: 'retail-remainder',
} as const;

type Method = 'COD' | 'UPI' | 'CARD' | 'NETBANKING' | 'EMI';

const METHOD_WORDS: Readonly<Record<Method, string>> = {
  COD: 'cash on delivery',
  UPI: 'UPI',
  CARD: 'card',
  NETBANKING: 'net banking',
  EMI: 'card EMI',
};

const REASON_WORDS: Readonly<Record<RefundReason, string>> = {
  CUSTOMER_REQUEST: 'Cancelled at the customer’s request.',
  OUT_OF_STOCK: 'Cancelled: out of stock.',
  DAMAGED: 'Cancelled: damaged before dispatch.',
  WRONG_ITEM: 'Cancelled: wrong item.',
  LATE_DELIVERY: 'Cancelled: delivery too late.',
  DUPLICATE_PAYMENT: 'Cancelled: paid twice.',
  ORDER_CANCELLED: 'Cancelled.',
  PRICING_ERROR: 'Cancelled: pricing error.',
  GOODWILL: 'Cancelled as a goodwill gesture.',
  OTHER: 'Cancelled.',
};

/** The cancel route's refusals, by the rule `cancellable` states. */
const CANCEL_REFUSALS: Readonly<Record<CancelBlockedReason, string>> = {
  NOT_PLACED: 'Order cannot be cancelled: it was never placed',
  PAYMENT_FAILED: 'Order cannot be cancelled: its payment failed and it closes by itself',
  DISPATCHED: 'Order cannot be cancelled: it is packed for dispatch or with a courier',
  DELIVERED: 'Order cannot be cancelled: it is delivered or being returned',
  REFUNDED: 'Order cannot be cancelled: it is refunded',
  CANCELLED: 'Order is already cancelled',
  EXPIRED: 'Order cannot be cancelled: it expired unpaid',
  WINDOW_CLOSED: 'This order can no longer be cancelled online. Contact us and we will help.',
};

/* ---------------------------------------------------------------- seeds */

type AdminId = 'adm_1' | 'adm_2' | 'adm_4' | 'adm_6';
type Outcome = 'captured' | 'authorized' | 'pending' | 'failed' | 'expired' | 'draft';
/** [index of the order line, units]. */
type Lines = readonly (readonly [line: number, qty: number])[];

interface LineSeed {
  product: string;
  qty: number;
  /** Made to order: the days the workshop needs. */
  leadTimeDays?: number;
}

/** One thing that happened to an order after it was placed, replayed in time order. */
type Act =
  | { kind: 'status'; at: Age; to: OrderStatus; by: AdminId; note?: string; staffOnly?: boolean }
  | { kind: 'ship'; at: Age; by: AdminId; lines?: Lines; note?: string }
  | { kind: 'awb'; at: Age; parcel: number; courier: string; awb: string }
  | {
      kind: 'parcel';
      at: Age;
      parcel: number;
      to: ShipmentStatus;
      text?: string;
      where?: string;
      /** The courier's NDR reason code, for a failed attempt. */
      code?: string;
      pickup?: { at: Age; token: string };
    }
  | { kind: 'cancelParcel'; at: Age; parcel: number; reason: string }
  | { kind: 'ndr'; at: Age; parcel: number; action: NdrAction; by: AdminId; note: string }
  | { kind: 'invoice'; at: Age }
  | { kind: 'cancel'; at: Age; reason: RefundReason; by: AdminId | 'customer'; note: string }
  | {
      kind: 'refund';
      at: Age;
      done: Age;
      reason: RefundReason;
      by: AdminId;
      note: string;
      lines: Lines;
    }
  | { kind: 'settleRefund'; at: Age }
  /** A-038: staff recorded the cash the crew or courier collected. */
  | { kind: 'collect'; at: Age; by: AdminId; reference?: string };

type ParcelAct = Extract<Act, { kind: 'parcel' }>;

interface OrderSeed {
  id: string;
  /** Orders from before the CW/2026-27 series keep their number; the rest are numbered in order. */
  legacyNumber?: string;
  customer: string;
  /** Checked out without signing in: the order is not on the customer's account. */
  guest?: boolean;
  channel?: OrderChannel;
  placed: Age;
  method: Method;
  /** The UPI handle, card or bank the payment page reported. */
  detail?: string;
  /** What became of an online payment (default: captured). */
  outcome?: Outcome;
  lines: readonly LineSeed[];
  coupon?: { code: string; percent?: number; flatRupees?: number; maxRupees?: number };
  deliveryRupees?: number;
  acts?: readonly Act[];
  customerNote?: string;
  giftMessage?: string;
  instructions?: string;
  landmark?: string;
  /** The workshop's payout leg failed (a linked account not activated yet). */
  payoutFails?: boolean;
  /** A-010: confirmed, but the stock hold was never taken off (the attention queue lists it). */
  stockNeverTaken?: boolean;
}

const step = (when: Age, to: OrderStatus, by: AdminId, note?: string, staffOnly = false): Act => ({
  kind: 'status',
  at: when,
  to,
  by,
  ...(note ? { note } : {}),
  staffOnly,
});

const ship = (when: Age, by: AdminId, lines?: Lines, note?: string): Act => ({
  kind: 'ship',
  at: when,
  by,
  ...(lines ? { lines } : {}),
  ...(note ? { note } : {}),
});

const awb = (when: Age, parcel: number, courier: string, number: string): Act => ({
  kind: 'awb',
  at: when,
  parcel,
  courier,
  awb: number,
});

const move = (
  when: Age,
  parcel: number,
  to: ShipmentStatus,
  extra: Pick<ParcelAct, 'text' | 'where' | 'code' | 'pickup'> = {},
): Act => ({ kind: 'parcel', at: when, parcel, to, ...extra });

const ndr = (when: Age, parcel: number, action: NdrAction, by: AdminId, note: string): Act => ({
  kind: 'ndr',
  at: when,
  parcel,
  action,
  by,
  note,
});

const invoice = (when: Age): Act => ({ kind: 'invoice', at: when });

const collect = (when: Age, by: AdminId, reference?: string): Act => ({
  kind: 'collect',
  at: when,
  by,
  ...(reference ? { reference } : {}),
});

/** Every order, oldest first. Customers, addresses, SKUs and prices come from reference.ts. */
const SEEDS: readonly OrderSeed[] = [
  // Before the CW/2026-27 series: the needs-attention queue names both (e2e/orders.spec.ts).
  {
    id: 'ord_2',
    legacyNumber: 'CW-260925-0001',
    customer: 'cus_9',
    placed: on(73, '11:12'),
    method: 'COD',
    lines: [{ product: 'prd_1', qty: 2 }],
    customerNote:
      'Please hold the delivery until 15 December: we get the keys to our new flat in Malviya Nagar then.',
    stockNeverTaken: true,
  },
  {
    id: 'ord_3',
    legacyNumber: 'CW-260925-0002',
    customer: 'cus_3',
    placed: on(73, '16:40'),
    method: 'UPI',
    detail: 'kiran.shah@oksbi',
    lines: [{ product: 'prd_3', qty: 1 }],
    coupon: { code: 'FLAT2000', flatRupees: 2_000 },
    acts: [
      {
        kind: 'cancel',
        at: on(72, '09:25'),
        reason: 'CUSTOMER_REQUEST',
        by: 'customer',
        note: 'Ordered the teak finish by mistake; I wanted walnut.',
      },
    ],
  },
  {
    id: 'ord_4',
    customer: 'cus_4',
    placed: on(66, '07:18'),
    method: 'CARD',
    detail: 'Visa •••• 4417',
    lines: [
      { product: 'prd_7', qty: 1 },
      { product: 'prd_25', qty: 2 },
    ],
    giftMessage: 'Happy 35th anniversary, Amma and Appa! With love, Ananya.',
    customerNote: "It's a gift: please don't put the invoice in the box.",
    acts: [
      step(on(66, '12:40'), 'PROCESSING', 'adm_6'),
      ship(on(65, '15:10'), 'adm_6'),
      step(on(65, '15:30'), 'READY_TO_SHIP', 'adm_6'),
      awb(on(65, '16:05'), 0, 'Safexpress', '48216093'),
      invoice(on(65, '16:20')),
      move(on(65, '17:45'), 0, 'PICKED_UP'),
      move(on(64, '03:10'), 0, 'IN_TRANSIT', { where: 'Hyderabad (Medchal) hub' }),
      move(on(62, '22:40'), 0, 'IN_TRANSIT', { where: 'Chennai (Red Hills) hub' }),
      move(on(61, '09:05'), 0, 'OUT_FOR_DELIVERY'),
      move(on(61, '13:20'), 0, 'DELIVERED', { text: 'Delivered; received by Mr S. Iyer.' }),
    ],
  },
  {
    id: 'ord_5',
    customer: 'cus_1',
    placed: on(64, '21:50'),
    method: 'COD',
    lines: [{ product: 'prd_2', qty: 1 }],
    instructions: 'Gated society: ask security to call flat 402 before entry.',
    acts: [
      step(on(63, '11:00'), 'PROCESSING', 'adm_6'),
      ship(on(62, '14:30'), 'adm_6'),
      awb(on(62, '15:00'), 0, 'VRL Logistics', 'VRL-BWD-1124587'),
      invoice(on(62, '15:10')),
      move(on(62, '18:20'), 0, 'PICKED_UP'),
      move(on(60, '06:40'), 0, 'IN_TRANSIT'),
      move(on(59, '09:10'), 0, 'OUT_FOR_DELIVERY'),
      move(on(59, '12:35'), 0, 'UNDELIVERED', {
        text: 'Entry refused at the gate: the society needs a visitor pass.',
        code: 'ENTRY_RESTRICTED',
      }),
      ndr(
        on(59, '15:20'),
        0,
        'CONTACT_BUYER',
        'adm_4',
        'Called Aarav; he will leave a gate pass with security for tomorrow morning.',
      ),
      move(on(58, '08:50'), 0, 'OUT_FOR_DELIVERY'),
      move(on(58, '11:40'), 0, 'DELIVERED', { text: 'Delivered; received by Aarav.' }),
      collect(on(57, '18:30'), 'adm_4', 'RUN-0921'),
    ],
  },
  {
    id: 'ord_6',
    customer: 'cus_10',
    channel: 'MOBILE_WEB',
    placed: on(62, '08:25'),
    method: 'UPI',
    detail: 'meenakshi.s@okicici',
    lines: [
      { product: 'prd_15', qty: 1 },
      { product: 'prd_31', qty: 1 },
    ],
    acts: [
      step(on(62, '11:30'), 'PROCESSING', 'adm_6'),
      ship(on(61, '14:00'), 'adm_6'),
      step(on(61, '14:10'), 'READY_TO_SHIP', 'adm_6'),
      awb(on(61, '15:20'), 0, 'Blue Dart', '50493817264'),
      invoice(on(61, '15:30')),
      move(on(61, '18:05'), 0, 'PICKED_UP'),
      move(on(59, '23:50'), 0, 'IN_TRANSIT'),
      move(on(58, '09:20'), 0, 'OUT_FOR_DELIVERY'),
      move(on(58, '12:55'), 0, 'DELIVERED', { text: 'Delivered; received by Meenakshi.' }),
      {
        kind: 'refund',
        at: on(57, '11:15'),
        done: on(56, '16:30'),
        reason: 'DAMAGED',
        by: 'adm_4',
        note: 'The Chandni mirror arrived with cracked glass (photos on WhatsApp). The customer keeps the frame; no pickup.',
        lines: [[0, 1]],
      },
    ],
  },
  {
    id: 'ord_7',
    customer: 'cus_19',
    placed: on(61, '20:30'),
    method: 'NETBANKING',
    detail: 'HDFC Bank',
    lines: [
      { product: 'prd_49', qty: 1 },
      { product: 'prd_51', qty: 1 },
    ],
    acts: [
      {
        kind: 'cancel',
        at: on(60, '10:05'),
        reason: 'CUSTOMER_REQUEST',
        by: 'customer',
        note: 'Relocating to Pune next month; will order again after the move.',
      },
      { kind: 'settleRefund', at: on(59, '15:45') },
    ],
  },
  {
    id: 'ord_8',
    customer: 'cus_8',
    placed: on(57, '13:05'),
    method: 'EMI',
    detail: 'HDFC Bank credit card · 6-month EMI',
    lines: [{ product: 'prd_8', qty: 1 }],
    acts: [
      step(on(57, '16:40'), 'PROCESSING', 'adm_6'),
      ship(on(56, '14:20'), 'adm_6'),
      awb(on(56, '14:50'), 0, 'Safexpress', '48230517'),
      step(on(56, '15:00'), 'READY_TO_SHIP', 'adm_6'),
      invoice(on(56, '15:15')),
      move(on(56, '18:10'), 0, 'PICKED_UP'),
      move(on(55, '07:30'), 0, 'IN_TRANSIT'),
      move(on(54, '09:30'), 0, 'OUT_FOR_DELIVERY'),
      move(on(54, '14:10'), 0, 'DELIVERED', {
        text: 'Delivered and assembled; received by Fatima.',
      }),
      step(
        on(3, '17:20'),
        'RETURN_REQUESTED',
        'adm_4',
        'Customer called: the left door panel has a crack along the grain (photos on WhatsApp). Returns are switched off, so it is recorded here: arrange a carpenter visit or a replacement door.',
        true,
      ),
    ],
  },
  {
    id: 'ord_9',
    customer: 'cus_12',
    placed: on(55, '12:40'),
    method: 'COD',
    lines: [{ product: 'prd_13', qty: 1 }],
    acts: [
      step(on(55, '16:10'), 'PROCESSING', 'adm_6'),
      ship(on(54, '13:30'), 'adm_6'),
      awb(on(54, '14:00'), 0, 'Gati', '612384957'),
      move(on(54, '17:50'), 0, 'PICKED_UP'),
      move(on(52, '05:20'), 0, 'IN_TRANSIT'),
      move(on(51, '09:15'), 0, 'OUT_FOR_DELIVERY'),
      move(on(51, '13:40'), 0, 'UNDELIVERED', {
        text: 'Address not found: the courier could not locate House 1027.',
        code: 'ADDRESS_NOT_FOUND',
      }),
      move(on(50, '09:05'), 0, 'OUT_FOR_DELIVERY'),
      move(on(50, '15:20'), 0, 'UNDELIVERED', {
        text: 'Customer not reachable on the phone.',
        code: 'CONSIGNEE_UNAVAILABLE',
      }),
      move(on(49, '09:10'), 0, 'OUT_FOR_DELIVERY'),
      move(on(49, '16:45'), 0, 'UNDELIVERED', {
        text: 'Customer not reachable on the phone (third attempt).',
        code: 'CONSIGNEE_UNAVAILABLE',
      }),
      ndr(
        on(48, '11:30'),
        0,
        'RETURN',
        'adm_6',
        'Three attempts failed and the customer does not answer. Returning it to the warehouse.',
      ),
      move(on(43, '15:10'), 0, 'RTO_DELIVERED'),
    ],
  },
  {
    id: 'ord_10',
    customer: 'cus_6',
    channel: 'MOBILE_WEB',
    placed: on(52, '09:15'),
    method: 'UPI',
    detail: 'sneha.reddy@ybl',
    lines: [
      { product: 'prd_55', qty: 1 },
      { product: 'prd_57', qty: 2 },
      { product: 'prd_63', qty: 1 },
    ],
    coupon: { code: 'WELCOME10', percent: 10, maxRupees: 10_000 },
    acts: [
      step(on(52, '12:20'), 'PROCESSING', 'adm_6'),
      ship(on(51, '11:00'), 'adm_6'),
      awb(on(51, '11:20'), 0, TEMPO, 'SST-2611'),
      invoice(on(51, '11:30')),
      move(on(51, '13:00'), 0, 'PICKED_UP'),
      move(on(50, '08:30'), 0, 'OUT_FOR_DELIVERY'),
      move(on(50, '13:15'), 0, 'DELIVERED', {
        text: 'Delivered and assembled; received by Sneha.',
      }),
    ],
  },
  {
    id: 'ord_11',
    customer: 'cus_23',
    placed: on(50, '10:10'),
    method: 'CARD',
    detail: 'Mastercard •••• 9021',
    lines: [
      { product: 'prd_26', qty: 1 },
      { product: 'prd_27', qty: 3 },
    ],
    acts: [
      step(on(50, '14:30'), 'PROCESSING', 'adm_6'),
      ship(on(49, '12:00'), 'adm_6', [[0, 1]], 'The table travels in its own crate.'),
      ship(on(49, '12:10'), 'adm_6', [[1, 3]]),
      step(on(49, '12:30'), 'READY_TO_SHIP', 'adm_6'),
      awb(on(49, '13:00'), 0, 'Gati', '612390418'),
      awb(on(49, '13:05'), 1, 'Gati', '612390419'),
      invoice(on(49, '13:20')),
      move(on(49, '17:30'), 0, 'PICKED_UP'),
      move(on(49, '17:30'), 1, 'PICKED_UP'),
      move(on(47, '02:10'), 0, 'IN_TRANSIT', { where: 'Nagpur hub' }),
      move(on(47, '02:10'), 1, 'IN_TRANSIT', { where: 'Nagpur hub' }),
      move(on(45, '21:30'), 0, 'IN_TRANSIT'),
      move(on(45, '21:30'), 1, 'IN_TRANSIT'),
      move(on(44, '09:00'), 0, 'OUT_FOR_DELIVERY'),
      move(on(44, '09:00'), 1, 'OUT_FOR_DELIVERY'),
      move(on(44, '12:40'), 0, 'DELIVERED', { text: 'Delivered; received by Manish.' }),
      move(on(44, '15:30'), 1, 'UNDELIVERED', {
        text: 'The courier says the door was locked.',
        code: 'DOOR_LOCKED',
      }),
      ndr(
        on(44, '18:10'),
        1,
        'FAKE_ATTEMPT',
        'adm_4',
        'The customer was home all afternoon and nobody came. Raised with Gati.',
      ),
      move(on(43, '09:20'), 1, 'OUT_FOR_DELIVERY'),
      move(on(43, '12:05'), 1, 'DELIVERED', { text: 'Delivered; received by Manish.' }),
    ],
  },
  {
    id: 'ord_12',
    customer: 'cus_16',
    channel: 'MOBILE_WEB',
    placed: on(47, '22:05'),
    method: 'UPI',
    detail: 'pooja.d@okaxis',
    lines: [{ product: 'prd_63', qty: 1 }],
    acts: [
      ship(on(46, '11:10'), 'adm_4'),
      awb(on(46, '11:30'), 0, 'Delhivery', '1490811734521'),
      invoice(on(46, '11:40')),
      move(on(46, '17:15'), 0, 'PICKED_UP'),
      move(on(45, '04:30'), 0, 'IN_TRANSIT', { where: 'Bengaluru (Hoskote) hub' }),
      move(on(43, '09:40'), 0, 'OUT_FOR_DELIVERY'),
      move(on(43, '14:25'), 0, 'DELIVERED', { text: 'Delivered to the security desk.' }),
    ],
  },
  {
    id: 'ord_13',
    customer: 'cus_28',
    placed: on(45, '19:20'),
    method: 'COD',
    lines: [{ product: 'prd_21', qty: 2 }],
    acts: [
      step(on(44, '11:15'), 'PROCESSING', 'adm_4'),
      ship(on(44, '16:00'), 'adm_4'),
      {
        kind: 'cancelParcel',
        at: on(43, '10:40'),
        parcel: 0,
        reason: 'Customer cancelled before pickup.',
      },
      {
        kind: 'cancel',
        at: on(43, '10:45'),
        reason: 'CUSTOMER_REQUEST',
        by: 'adm_2',
        note: 'Customer found the armchairs too large for the living room.',
      },
    ],
  },
  {
    id: 'ord_14',
    customer: 'cus_7',
    placed: on(42, '13:00'),
    method: 'NETBANKING',
    detail: 'State Bank of India',
    lines: [{ product: 'prd_64', qty: 1, leadTimeDays: 60 }],
    customerNote: 'Please share photos of the carving before it is dispatched.',
    acts: [
      step(
        on(41, '12:30'),
        'PROCESSING',
        'adm_1',
        'The Jodhpur workshop has scheduled the carving; the bevelled glass top is ordered from Firozabad. Photos to the customer at each stage.',
        true,
      ),
    ],
  },
  {
    id: 'ord_15',
    customer: 'cus_33',
    placed: on(40, '17:40'),
    method: 'COD',
    lines: [
      { product: 'prd_45', qty: 1 },
      { product: 'prd_32', qty: 1 },
    ],
    acts: [
      step(on(39, '11:50'), 'PROCESSING', 'adm_4'),
      ship(on(39, '15:30'), 'adm_4', [[1, 1]]),
      ship(on(39, '15:40'), 'adm_4', [[0, 1]]),
      step(on(39, '16:00'), 'READY_TO_SHIP', 'adm_4'),
      awb(on(39, '16:20'), 0, 'DTDC', 'D71284563'),
      awb(on(39, '16:25'), 1, 'Safexpress', '48241166'),
      invoice(on(39, '16:40')),
      move(on(39, '18:00'), 0, 'PICKED_UP'),
      move(on(39, '18:30'), 1, 'PICKED_UP'),
      move(on(38, '06:10'), 0, 'IN_TRANSIT'),
      move(on(37, '03:40'), 1, 'IN_TRANSIT'),
      move(on(37, '09:30'), 0, 'OUT_FOR_DELIVERY'),
      move(on(37, '12:10'), 0, 'DELIVERED', { text: 'Delivered; received by Mohammed.' }),
      move(on(36, '09:00'), 1, 'OUT_FOR_DELIVERY'),
      move(on(36, '15:30'), 1, 'DELIVERED', {
        text: 'Delivered and assembled; received by Mohammed.',
      }),
      collect(on(36, '19:05'), 'adm_1', 'RUN-1007'),
    ],
  },
  {
    id: 'ord_16',
    customer: 'cus_30',
    guest: true,
    channel: 'MOBILE_WEB',
    placed: on(38, '20:45'),
    method: 'COD',
    lines: [{ product: 'prd_9', qty: 1 }],
    acts: [
      ship(on(37, '12:30'), 'adm_4'),
      awb(on(37, '12:45'), 0, 'Delhivery', '1490812290034'),
      move(on(37, '17:20'), 0, 'PICKED_UP'),
      move(on(35, '23:10'), 0, 'IN_TRANSIT'),
      move(on(33, '09:25'), 0, 'OUT_FOR_DELIVERY'),
      move(on(33, '13:50'), 0, 'DELIVERED', { text: 'Delivered; received by Zoya.' }),
      collect(on(32, '17:45'), 'adm_4'),
    ],
  },
  {
    id: 'ord_17',
    customer: 'cus_20',
    placed: on(35, '11:30'),
    method: 'CARD',
    detail: 'RuPay •••• 6604',
    lines: [
      { product: 'prd_33', qty: 1 },
      { product: 'prd_37', qty: 1 },
    ],
    coupon: { code: 'DIWALI2026', flatRupees: 3_000 },
    acts: [
      step(on(35, '15:00'), 'PROCESSING', 'adm_4'),
      ship(on(34, '12:10'), 'adm_4'),
      step(on(34, '12:20'), 'READY_TO_SHIP', 'adm_4'),
      awb(on(34, '13:00'), 0, 'Safexpress', '48250042'),
      invoice(on(34, '13:10')),
      move(on(34, '17:40'), 0, 'PICKED_UP'),
      move(on(32, '01:50'), 0, 'IN_TRANSIT'),
      move(on(30, '09:15'), 0, 'OUT_FOR_DELIVERY'),
      move(on(30, '15:05'), 0, 'DELIVERED', {
        text: 'Delivered and assembled; received by Shalini.',
      }),
    ],
  },
  {
    id: 'ord_18',
    customer: 'cus_29',
    placed: on(33, '09:50'),
    method: 'UPI',
    detail: 'venkatesh.pr@okhdfcbank',
    lines: [{ product: 'prd_38', qty: 1 }],
    acts: [
      step(on(33, '12:15'), 'PROCESSING', 'adm_4'),
      ship(on(32, '14:30'), 'adm_4'),
      awb(on(32, '15:00'), 0, 'Blue Dart', '50493902218'),
      invoice(on(32, '15:10')),
      move(on(32, '18:00'), 0, 'PICKED_UP'),
      move(on(31, '05:40'), 0, 'IN_TRANSIT', { where: 'Nagpur hub' }),
      move(on(25, '16:20'), 0, 'LOST', {
        text: 'Blue Dart reports the consignment missing at the Nagpur hub; claim BD-CLM-77812 raised. A replacement bed is being made.',
      }),
    ],
  },
  {
    id: 'ord_19',
    customer: 'cus_11',
    placed: on(30, '18:30'),
    method: 'COD',
    lines: [{ product: 'prd_20', qty: 1 }],
    acts: [
      ship(on(29, '11:30'), 'adm_4'),
      awb(on(29, '12:00'), 0, 'Delhivery', '1490813348810'),
      invoice(on(29, '12:10')),
      move(on(29, '17:30'), 0, 'PICKED_UP'),
      move(on(28, '04:20'), 0, 'IN_TRANSIT'),
      move(on(26, '09:10'), 0, 'OUT_FOR_DELIVERY'),
      move(on(26, '13:30'), 0, 'DELIVERED', { text: 'Delivered; received by Gurpreet.' }),
    ],
  },
  {
    id: 'ord_20',
    customer: 'cus_31',
    placed: on(27, '14:10'),
    method: 'UPI',
    detail: 'tenzin.norbu@okicici',
    lines: [
      { product: 'prd_61', qty: 1 },
      { product: 'prd_32', qty: 2 },
    ],
    deliveryRupees: 1_499,
    payoutFails: true,
    acts: [
      step(on(27, '17:00'), 'PROCESSING', 'adm_4'),
      ship(on(26, '12:30'), 'adm_4'),
      awb(on(26, '13:00'), 0, 'Gati', '612401177'),
      invoice(on(26, '13:10')),
      move(on(26, '17:50'), 0, 'PICKED_UP'),
      move(on(23, '06:30'), 0, 'IN_TRANSIT'),
      move(on(19, '09:40'), 0, 'OUT_FOR_DELIVERY'),
      move(on(19, '14:15'), 0, 'DELIVERED', { text: 'Delivered; received by Tenzin.' }),
    ],
  },
  {
    id: 'ord_21',
    customer: 'cus_5',
    placed: on(21, '19:05'),
    method: 'COD',
    lines: [{ product: 'prd_39', qty: 1 }],
    acts: [
      step(on(20, '11:20'), 'PROCESSING', 'adm_4'),
      ship(on(20, '15:00'), 'adm_4'),
      awb(on(20, '15:30'), 0, 'VRL Logistics', 'VRL-BWD-1131942'),
      move(on(20, '18:40'), 0, 'PICKED_UP'),
      move(on(18, '07:50'), 0, 'IN_TRANSIT'),
      move(on(13, '09:30'), 0, 'OUT_FOR_DELIVERY'),
      move(on(13, '14:10'), 0, 'UNDELIVERED', {
        text: 'Customer refused delivery: says the order was cancelled by phone.',
        code: 'REFUSED',
      }),
      move(on(12, '09:20'), 0, 'OUT_FOR_DELIVERY'),
      move(on(12, '12:45'), 0, 'UNDELIVERED', {
        text: 'Customer refused delivery again; cash on delivery not paid.',
        code: 'REFUSED',
      }),
      ndr(
        on(11, '11:00'),
        0,
        'RETURN',
        'adm_2',
        'No cancellation request on record and the customer refuses to pay. Returning it to the warehouse.',
      ),
    ],
  },
  {
    id: 'ord_22',
    customer: 'cus_1',
    channel: 'MOBILE_WEB',
    placed: on(16, '21:15'),
    method: 'CARD',
    detail: 'Visa •••• 7731',
    lines: [
      { product: 'prd_43', qty: 2 },
      { product: 'prd_3', qty: 1 },
    ],
    acts: [
      step(on(15, '11:00'), 'PROCESSING', 'adm_4'),
      ship(on(15, '14:20'), 'adm_4'),
      step(on(15, '14:30'), 'READY_TO_SHIP', 'adm_4'),
      awb(on(15, '15:00'), 0, 'Delhivery', '1490814402211'),
      invoice(on(15, '15:10')),
      move(on(15, '18:10'), 0, 'PICKED_UP'),
      move(on(14, '05:30'), 0, 'IN_TRANSIT'),
      move(on(11, '09:00'), 0, 'OUT_FOR_DELIVERY'),
      move(on(11, '12:20'), 0, 'DELIVERED', { text: 'Delivered; received by Aarav.' }),
    ],
  },
  {
    id: 'ord_23',
    customer: 'cus_22',
    placed: on(13, '08:40'),
    method: 'COD',
    lines: [{ product: 'prd_56', qty: 1 }],
    instructions: '5th floor; the service lift takes pieces up to 2 m.',
    acts: [
      step(on(13, '11:30'), 'PROCESSING', 'adm_4'),
      ship(on(12, '11:00'), 'adm_4'),
      awb(on(12, '11:20'), 0, TEMPO, 'SST-2698'),
      invoice(on(12, '11:30')),
      move(on(12, '13:00'), 0, 'PICKED_UP'),
      move(on(11, '08:45'), 0, 'OUT_FOR_DELIVERY'),
      move(on(11, '13:20'), 0, 'DELIVERED', {
        text: 'Delivered and assembled; received by Divya.',
      }),
    ],
  },
  {
    id: 'ord_24',
    customer: 'cus_13',
    placed: on(9, '12:20'),
    method: 'UPI',
    detail: 'lakshmi.n@okaxis',
    lines: [{ product: 'prd_62', qty: 1 }],
    acts: [
      step(on(9, '15:40'), 'PROCESSING', 'adm_4'),
      ship(on(8, '12:00'), 'adm_4'),
      awb(on(8, '12:30'), 0, 'DTDC', 'D71305528'),
      invoice(on(8, '12:40')),
      move(on(8, '17:40'), 0, 'PICKED_UP'),
      move(on(7, '06:10'), 0, 'IN_TRANSIT'),
      {
        kind: 'cancelParcel',
        at: on(6, '11:25'),
        parcel: 0,
        reason:
          'The customer wants the teak finish instead; DTDC asked to hold the parcel at the Indore hub and send it back.',
      },
    ],
  },
  {
    id: 'ord_25',
    customer: 'cus_35',
    placed: on(7, '10:05'),
    method: 'CARD',
    detail: 'Visa •••• 2290',
    lines: [{ product: 'prd_50', qty: 1 }],
    acts: [
      step(on(7, '13:30'), 'PROCESSING', 'adm_4'),
      ship(on(6, '14:10'), 'adm_4'),
      awb(on(6, '14:40'), 0, 'Safexpress', '48266093'),
      invoice(on(6, '14:50')),
      move(on(6, '18:20'), 0, 'PICKED_UP'),
      move(on(4, '04:40'), 0, 'IN_TRANSIT'),
      move(on(1, '09:20'), 0, 'OUT_FOR_DELIVERY'),
      move(on(1, '15:40'), 0, 'UNDELIVERED', {
        text: 'Customer not available; phone switched off.',
        code: 'CONSIGNEE_UNAVAILABLE',
      }),
    ],
  },
  {
    id: 'ord_26',
    customer: 'cus_27',
    channel: 'MOBILE_WEB',
    placed: on(6, '08:10'),
    method: 'COD',
    lines: [{ product: 'prd_44', qty: 1 }],
    acts: [
      ship(on(5, '12:30'), 'adm_4'),
      awb(on(5, '13:00'), 0, 'Ecom Express', '7023456189'),
      invoice(on(5, '13:10')),
      move(on(5, '17:30'), 0, 'PICKED_UP'),
      move(on(4, '05:50'), 0, 'IN_TRANSIT'),
      move(on(3, '09:10'), 0, 'OUT_FOR_DELIVERY'),
      move(on(3, '13:30'), 0, 'UNDELIVERED', {
        text: 'Address not found: the courier could not locate the house in Vibhuti Khand.',
        code: 'ADDRESS_NOT_FOUND',
      }),
      move(on(2, '09:30'), 0, 'OUT_FOR_DELIVERY'),
      move(on(2, '12:15'), 0, 'UNDELIVERED', {
        text: 'Address not found again; the courier needs a landmark.',
        code: 'ADDRESS_NOT_FOUND',
      }),
    ],
  },
  // The rich order: five lines, one parcel on its way, an invoice, staff notes.
  {
    id: 'ord_1',
    customer: 'cus_2',
    placed: on(6, '09:40'),
    method: 'UPI',
    detail: 'priya.raghavan@okhdfcbank',
    lines: [
      { product: 'prd_1', qty: 1 },
      { product: 'prd_19', qty: 1 },
      { product: 'prd_63', qty: 2 },
      { product: 'prd_26', qty: 1, leadTimeDays: 21 },
      { product: 'prd_43', qty: 3 },
    ],
    coupon: { code: 'HOMEFEST5K', flatRupees: 5_000 },
    customerNote:
      'Please send the sofa and the coffee table first; the dining set can come together when it is ready. The lift is small, so the sofa may have to go up the stairs (3rd floor).',
    instructions: 'Call 30 minutes before arrival; security desk in the lobby.',
    landmark: 'Opposite Otters Club',
    acts: [
      step(
        on(6, '12:15'),
        'PROCESSING',
        'adm_4',
        'The dining table is made to order at the Jodhpur workshop (about 3 weeks). Sending the sofa, the coffee table and the care kits first, as the customer asked.',
        true,
      ),
      ship(
        on(2, '11:20'),
        'adm_4',
        [
          [0, 1],
          [1, 1],
          [2, 2],
        ],
        'First parcel: the sofa, the coffee table and the care kits.',
      ),
      awb(on(2, '11:45'), 0, TEMPO, 'SST-2741'),
      invoice(on(2, '12:00')),
      move(on(1, '10:30'), 0, 'PICKED_UP'),
      move(on(1, '16:10'), 0, 'IN_TRANSIT', {
        where: 'Mumbai (Andheri) cross-dock',
        text: 'At the Andheri cross-dock; delivery slot booked for 8 Dec, 10:00–12:00.',
      }),
    ],
  },
  {
    id: 'ord_27',
    customer: 'cus_14',
    placed: on(5, '16:20'),
    method: 'UPI',
    detail: 'neha.agarwal@paytm',
    lines: [{ product: 'prd_37', qty: 2 }],
    acts: [
      step(on(4, '11:00'), 'PROCESSING', 'adm_4'),
      ship(on(4, '14:30'), 'adm_4'),
      step(on(4, '14:40'), 'READY_TO_SHIP', 'adm_4'),
      awb(on(4, '15:00'), 0, 'Delhivery', '1490815563092'),
      invoice(on(4, '15:10')),
      move(on(4, '18:00'), 0, 'PICKED_UP'),
      move(on(3, '06:20'), 0, 'IN_TRANSIT'),
      move(on(1, '09:00'), 0, 'OUT_FOR_DELIVERY'),
      move(on(1, '13:20'), 0, 'UNDELIVERED', {
        text: 'Customer asked to deliver after 6 pm.',
        code: 'RESCHEDULE',
      }),
      ndr(
        on(1, '15:00'),
        0,
        'REATTEMPT',
        'adm_4',
        'Customer asked for an evening delivery; reattempt requested for 7 Dec after 6 pm.',
      ),
      move(on(0, '09:15'), 0, 'OUT_FOR_DELIVERY', {
        text: 'Out for delivery; evening slot after 18:00.',
      }),
    ],
  },
  {
    id: 'ord_28',
    customer: 'cus_24',
    placed: on(4, '08:20'),
    method: 'CARD',
    detail: 'Mastercard •••• 5168',
    lines: [{ product: 'prd_14', qty: 1 }],
    acts: [
      step(on(4, '11:10'), 'PROCESSING', 'adm_4'),
      ship(on(3, '15:20'), 'adm_4'),
      awb(on(3, '15:50'), 0, 'Blue Dart', '50494011736'),
      invoice(on(3, '16:00')),
      move(on(3, '17:30'), 0, 'PICKED_UP'),
      move(on(2, '03:40'), 0, 'IN_TRANSIT', { where: 'Vadodara hub' }),
    ],
  },
  {
    id: 'ord_29',
    customer: 'cus_32',
    channel: 'MOBILE_WEB',
    placed: on(4, '19:50'),
    method: 'COD',
    lines: [
      { product: 'prd_31', qty: 1 },
      { product: 'prd_63', qty: 1 },
    ],
    acts: [
      ship(on(2, '12:40'), 'adm_4'),
      awb(on(2, '13:10'), 0, 'Xpressbees', '14123407789012'),
      move(on(0, '09:40'), 0, 'PICKED_UP'),
    ],
  },
  {
    id: 'ord_30',
    customer: 'cus_18',
    placed: on(3, '15:30'),
    method: 'UPI',
    detail: 'kavya.hegde@okaxis',
    lines: [
      { product: 'prd_7', qty: 1 },
      { product: 'prd_9', qty: 2 },
    ],
    acts: [
      step(on(3, '17:45'), 'PROCESSING', 'adm_4'),
      ship(on(1, '11:00'), 'adm_4', [[0, 1]]),
      ship(on(1, '11:10'), 'adm_4', [[1, 2]]),
      step(on(1, '11:20'), 'READY_TO_SHIP', 'adm_4'),
      awb(on(1, '11:40'), 0, TEMPO, 'SST-2752'),
      awb(on(1, '11:50'), 1, 'Delhivery', '1490815870021'),
      move(on(0, '09:50'), 1, 'PICKUP_SCHEDULED', {
        text: 'Delhivery pickup booked for today, 15:00–17:00.',
        pickup: { at: on(0, '15:00'), token: 'PUP-883012' },
      }),
    ],
  },
  {
    id: 'ord_31',
    customer: 'cus_26',
    placed: on(3, '21:10'),
    method: 'COD',
    lines: [{ product: 'prd_21', qty: 1 }],
    acts: [
      step(on(2, '11:30'), 'PROCESSING', 'adm_4'),
      ship(on(1, '12:00'), 'adm_4'),
      move(on(1, '12:30'), 0, 'READY', {
        text: 'Packed at the Bhiwandi warehouse; waiting for a courier slot to Kochi.',
      }),
      step(on(1, '12:40'), 'READY_TO_SHIP', 'adm_4'),
    ],
  },
  {
    id: 'ord_32',
    customer: 'cus_25',
    placed: on(2, '09:30'),
    method: 'UPI',
    outcome: 'expired',
    lines: [{ product: 'prd_2', qty: 1 }],
  },
  {
    id: 'ord_33',
    customer: 'cus_21',
    placed: on(2, '11:30'),
    method: 'COD',
    lines: [
      { product: 'prd_39', qty: 1 },
      { product: 'prd_57', qty: 1 },
    ],
    acts: [
      step(
        on(1, '12:10'),
        'PROCESSING',
        'adm_4',
        'Re-polishing the headboard in the lighter walnut shade you asked for; it ships in about 2 days.',
      ),
    ],
  },
  {
    id: 'ord_34',
    customer: 'cus_15',
    placed: on(2, '14:00'),
    method: 'NETBANKING',
    detail: 'Axis Bank',
    lines: [
      { product: 'prd_25', qty: 2 },
      { product: 'prd_15', qty: 1 },
    ],
    deliveryRupees: 1_499,
    acts: [
      step(on(2, '16:30'), 'PROCESSING', 'adm_4'),
      step(on(0, '09:30'), 'READY_TO_SHIP', 'adm_4', 'Packed; booking a north-east courier.', true),
      ship(on(0, '09:45'), 'adm_4'),
    ],
  },
  {
    id: 'ord_35',
    customer: 'cus_34',
    channel: 'MOBILE_WEB',
    placed: on(1, '17:00'),
    method: 'CARD',
    detail: 'Visa •••• 0381',
    outcome: 'failed',
    lines: [{ product: 'prd_61', qty: 1 }],
  },
  {
    id: 'ord_36',
    customer: 'cus_11',
    guest: true,
    channel: 'MOBILE_WEB',
    placed: on(1, '20:30'),
    method: 'COD',
    lines: [
      { product: 'prd_9', qty: 1 },
      { product: 'prd_31', qty: 1 },
    ],
  },
  {
    id: 'ord_37',
    customer: 'cus_1',
    placed: on(1, '23:40'),
    method: 'CARD',
    detail: 'Visa •••• 7731',
    lines: [
      { product: 'prd_13', qty: 1 },
      { product: 'prd_63', qty: 2 },
    ],
  },
  {
    id: 'ord_38',
    customer: 'cus_4',
    placed: on(0, '07:05'),
    method: 'COD',
    lines: [{ product: 'prd_20', qty: 1 }],
    acts: [
      {
        kind: 'cancel',
        at: on(0, '09:20'),
        reason: 'CUSTOMER_REQUEST',
        by: 'customer',
        note: 'Changed my mind about the colour.',
      },
    ],
  },
  {
    id: 'ord_39',
    customer: 'cus_16',
    placed: on(0, '09:25'),
    method: 'UPI',
    outcome: 'draft',
    lines: [{ product: 'prd_49', qty: 1 }],
  },
  // The sparse order: cash on delivery, placed 12 minutes ago, nothing done yet.
  {
    id: 'ord_new',
    customer: 'cus_17',
    placed: on(0, '10:18'),
    method: 'COD',
    lines: [{ product: 'prd_37', qty: 1 }],
  },
  {
    id: 'ord_40',
    customer: 'cus_28',
    channel: 'MOBILE_WEB',
    placed: on(0, '10:21'),
    method: 'UPI',
    outcome: 'pending',
    lines: [{ product: 'prd_19', qty: 1 }],
  },
  {
    id: 'ord_41',
    customer: 'cus_10',
    placed: on(0, '10:26'),
    method: 'CARD',
    detail: 'Mastercard •••• 3318',
    outcome: 'authorized',
    lines: [{ product: 'prd_55', qty: 1 }],
  },
];

/* ---------------------------------------------------------------- world */

interface Actor {
  type: 'ADMIN' | 'SYSTEM' | 'CUSTOMER';
  name: string | null;
  id: string | null;
}

interface Line {
  item: OrderItemDto;
  qty: number;
}

interface OrderState {
  order: OrderDto;
  customer: CustomerRef;
  /** The list's name for the order: null for a guest checkout (the list says "Guest"). */
  customerName: string | null;
  method: Method;
  intraState: boolean;
  payments: PaymentDto[];
  transfers: PaymentTransferDto[];
  allocations: SplitAllocationDto[];
  reservations: StockReservationDto[];
  refunds: RefundDto[];
  timeline: OrderTimelineEntryDto[];
  documents: OrderDocumentDto[];
  /** The credit note issued for each refund (by refund id). */
  creditNotes: Map<string, string>;
  /** The units each refund gives back (by refund id): booked on the order lines when processed. */
  refundLines: Map<string, readonly Line[]>;
  /**
   * A-078: units a refund took off the shipping before any parcel held them. They count while the
   * refund is live; a failed, rejected or cancelled refund gives them back to the shipping.
   */
  withdrawals: { refundId: string; orderItemId: string; qty: number }[];
  whatsapp: boolean;
  stockNeverTaken: boolean;
  payoutFails: boolean;
}

interface World {
  orders: OrderState[];
  shipments: ShipmentDto[];
  ndrs: NdrRecordDto[];
  notifications: NotificationLogDto[];
  counters: Map<string, number>;
  /** Idempotent writes already answered, by path and Idempotency-Key. */
  replies: Map<string, { fingerprint: string; reply: FakeReply }>;
  /** GET/PUT /admin/payments/settings (A-037). */
  paymentSettings: PaymentSettingsDto;
  /** Writes so far: each is stamped one second after the previous, from NOW. */
  tick: number;
}

const SYSTEM: Actor = { type: 'SYSTEM', name: null, id: null };

const sum = (values: readonly number[]): number => values.reduce((total, n) => total + n, 0);
const pad = (n: number, width: number): string => String(n).padStart(width, '0');

function next(w: World, name: string): number {
  const n = (w.counters.get(name) ?? 0) + 1;
  w.counters.set(name, n);
  return n;
}

/** When a write happens: NOW, one second later per write, so the history keeps its order. */
function stamp(w: World): string {
  w.tick += 1;
  return ago(0, 0, -w.tick / 60);
}

function hash(text: string): number {
  let h = 2166136261;
  for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return h >>> 0;
}

const BASE62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const HEX = '0123456789abcdef';

/** Provider-style identifiers and checksums: the same seed always gives the same characters. */
function token(seed: string, length: number, alphabet = BASE62): string {
  let h = hash(seed) || 1;
  let out = '';
  while (out.length < length) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    h >>>= 0;
    out += alphabet.charAt(h % alphabet.length);
  }
  return out;
}

function product(id: string): ProductRef {
  const found = productById(id);
  if (!found) throw new Error(`orders fixture: no product ${id}`);
  return found;
}

function customer(id: string): CustomerRef {
  const found = customerById(id);
  if (!found) throw new Error(`orders fixture: no customer ${id}`);
  return found;
}

function kindOf(p: ProductRef): Kind {
  if (p.id === 'prd_64') return MAHARAJA;
  return KINDS[p.sku.split('-')[1] ?? ''] ?? CARE_KIT;
}

/** Every reference product is one sellable variant: var_7 is prd_7's. */
const variantOf = (p: ProductRef): string => `var_${p.id.slice('prd_'.length)}`;
/** The shared state code (INDIAN_STATES), looked up by the state's name. */
const stateCodeOf = (c: CustomerRef): string => findIndianState(c.state)?.code ?? c.stateCode;
const lineValue = (item: OrderItemDto, qty: number): number =>
  Math.round((item.lineTotalPaise * qty) / item.qty);
/** The GST inside a tax-inclusive amount. */
const gstIn = (gross: number): number => gross - Math.round((gross * 10_000) / (10_000 + GST_BP));

function splitTax(tax: number, intra: boolean) {
  const cgst = intra ? Math.floor(tax / 2) : 0;
  return { cgstPaise: cgst, sgstPaise: intra ? tax - cgst : 0, igstPaise: intra ? 0 : tax };
}

function adminActor(id: AdminId): Actor {
  return { type: 'ADMIN', name: ADMINS.find((a) => a.id === id)?.name ?? null, id };
}

function accountActor(account: FakeAccount): Actor {
  const known = ADMINS.find((a) => a.email === account.email);
  return { type: 'ADMIN', name: account.name, id: known?.id ?? null };
}

const customerActor = (s: OrderState): Actor => ({
  type: 'CUSTOMER',
  name: s.customer.name,
  id: s.order.customerId,
});

function address(c: CustomerRef, seed: OrderSeed): OrderAddressDto {
  return {
    type: 'SHIPPING',
    fullName: c.name,
    phone: c.phone,
    altPhone: null,
    line1: c.line1,
    line2: c.line2,
    landmark: seed.landmark ?? null,
    city: c.city,
    state: c.state,
    stateCode: stateCodeOf(c),
    pincode: c.pincode,
    country: 'IN',
    deliveryInstructions: seed.instructions ?? null,
  };
}

/** Days a courier needs from Bhiwandi: in Maharashtra, to the north-east, anywhere else. */
function transitDays(s: OrderState): number {
  if (s.intraState) return 2;
  return s.order.shippingAddress?.stateCode === 'AS' ? 8 : 5;
}

/* ------------------------------------------------------- placing orders */

/** Prices an order the way the engine froze it: tax-inclusive lines, the coupon spread over them. */
function priceLines(w: World, seed: OrderSeed, intra: boolean) {
  const products = seed.lines.map((line) => ({ line, p: product(line.product) }));
  const subtotals = products.map(({ line, p }) => p.pricePaise * line.qty);
  const subtotal = sum(subtotals);
  const coupon = seed.coupon;
  let discount = 0;
  if (coupon) {
    discount =
      coupon.percent !== undefined
        ? Math.round((subtotal * coupon.percent) / 100)
        : rupees(coupon.flatRupees ?? 0);
    if (coupon.maxRupees !== undefined) discount = Math.min(discount, rupees(coupon.maxRupees));
  }
  let spread = 0;
  const items = products.map(({ line, p }, index): OrderItemDto => {
    const lineSubtotal = subtotals[index] ?? 0;
    const lineDiscount =
      index === products.length - 1
        ? discount - spread
        : Math.floor((discount * lineSubtotal) / subtotal);
    spread += lineDiscount;
    const total = lineSubtotal - lineDiscount;
    const tax = gstIn(total);
    const components: PriceComponent[] = [
      {
        code: 'BASE',
        label: 'Price',
        kind: 'BASE',
        amountPaise: lineSubtotal,
        sourceType: 'BASE_PRICE',
        // pricing.engine.ts: the variant or product the price came from, and the per-unit figures.
        sourceId: variantOf(p) ?? p.id,
        meta: { unitPaise: p.pricePaise, qty: line.qty },
      },
    ];
    if (coupon && lineDiscount > 0) {
      components.push({
        code: `COUPON_${coupon.code}`,
        label: `Coupon ${coupon.code}`,
        kind: 'COUPON',
        amountPaise: -lineDiscount,
        sourceType: 'COUPON',
        sourceId: `cpn_${coupon.code.toLowerCase()}`,
        meta: { allocated: true },
      });
    }
    return {
      id: `oi_${next(w, 'oi')}`,
      productId: p.id,
      variantId: variantOf(p),
      sku: p.sku,
      productName: p.name,
      variantName: null,
      brandName: BRANDS.find((b) => b.id === p.brandId)?.name ?? null,
      imageUrl: mediaUrl(p.image, 400),
      optionLabels: [],
      qty: line.qty,
      unitPricePaise: p.pricePaise,
      baseUnitPricePaise: p.pricePaise,
      lineSubtotalPaise: lineSubtotal,
      lineDiscountPaise: lineDiscount,
      taxablePaise: total - tax,
      taxPaise: tax,
      taxRateBp: GST_BP,
      ...splitTax(tax, intra),
      hsnCode: kindOf(p).hsn,
      lineTotalPaise: total,
      components,
      isMadeToOrder: line.leadTimeDays !== undefined,
      leadTimeDays: line.leadTimeDays ?? null,
      fulfilledQty: 0,
      cancelledQty: 0,
      refundedQty: 0,
      refundedAmountPaise: 0,
      position: index,
    };
  });
  const savings =
    sum(products.map(({ line, p }) => ((p.mrpPaise ?? p.pricePaise) - p.pricePaise) * line.qty)) +
    discount;
  return { items, subtotal, discount, savings };
}

function breakdownLine(item: OrderItemDto): LineBreakdown {
  const list = product(item.productId).mrpPaise;
  const full = (list ?? item.unitPricePaise) * item.qty;
  const savings = full - item.lineTotalPaise;
  return {
    lineId: item.id,
    productId: item.productId,
    variantId: item.variantId,
    qty: item.qty,
    baseUnitPaise: item.baseUnitPricePaise,
    unitPricePaise: item.unitPricePaise,
    ...(list !== null ? { listPricePaise: list } : {}),
    components: item.components,
    subtotalPaise: item.lineSubtotalPaise,
    discountPaise: item.lineDiscountPaise,
    taxablePaise: item.taxablePaise,
    taxPaise: item.taxPaise,
    taxRateBp: item.taxRateBp,
    taxSplit: { cgstPaise: item.cgstPaise, sgstPaise: item.sgstPaise, igstPaise: item.igstPaise },
    ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
    totalPaise: item.lineTotalPaise,
    savingsPaise: savings,
    savingsPercentBp: Math.round((savings * 10_000) / full),
    isMadeToOrder: item.isMadeToOrder,
    ...(item.leadTimeDays !== null ? { leadTimeDays: item.leadTimeDays } : {}),
    // BC-78 (2e8739c): the fake's workshop pieces are its made-to-order ones.
    manufacturedInHouse: item.isMadeToOrder,
  };
}

function buildOrder(w: World, seed: OrderSeed, orderNumber: string): OrderState {
  const c = customer(seed.customer);
  const placedAt = at(seed.placed);
  const buyerState = stateCodeOf(c);
  const intra = buyerState === SELLER_STATE;
  const draft = seed.outcome === 'draft';
  const { items, subtotal, discount, savings } = priceLines(w, seed, intra);
  const shippingPaise = rupees(seed.deliveryRupees ?? 0);
  const shippingTax = gstIn(shippingPaise);
  const shippingSplit = splitTax(shippingTax, intra);
  const beforeRounding = sum(items.map((i) => i.lineTotalPaise)) + shippingPaise;
  const grandTotalPaise = Math.round(beforeRounding / 100) * 100;
  const roundingPaise = grandTotalPaise - beforeRounding;
  const taxPaise = sum(items.map((i) => i.taxPaise)) + shippingTax;
  const taxSplit = {
    cgstPaise: sum(items.map((i) => i.cgstPaise)) + shippingSplit.cgstPaise,
    sgstPaise: sum(items.map((i) => i.sgstPaise)) + shippingSplit.sgstPaise,
    igstPaise: sum(items.map((i) => i.igstPaise)) + shippingSplit.igstPaise,
  };
  const cartComponents: PriceComponent[] = [];
  if (shippingPaise > 0) {
    cartComponents.push({
      code: 'SHIPPING_NORTH_EAST',
      label: 'Delivery to the north-east',
      kind: 'SHIPPING',
      amountPaise: shippingPaise,
      sourceType: 'SHIPPING_RATE',
    });
  }
  if (roundingPaise !== 0) {
    cartComponents.push({
      code: 'ROUNDING',
      label: 'Rounding',
      kind: 'ROUNDING',
      amountPaise: roundingPaise,
      sourceType: 'ROUNDING',
    });
  }
  const breakdown: PriceBreakdown = {
    currency: 'INR',
    lines: items.map(breakdownLine),
    components: cartComponents,
    subtotalPaise: subtotal,
    discountPaise: discount,
    shippingPaise,
    taxPaise,
    taxSplit,
    roundingPaise,
    grandTotalPaise,
    totalSavingsPaise: savings,
    ...(seed.coupon ? { appliedCouponCode: seed.coupon.code } : {}),
    appliedRuleIds: [],
    placeOfSupply: {
      sellerStateCode: SELLER_STATE,
      buyerStateCode: buyerState,
      isIntraState: intra,
      isFallback: false,
    },
    pricesIncludeTax: true,
    calculatedAt: placedAt,
    engineVersion: 3,
    contextHash: token(`${orderNumber}:context`, 40, HEX),
  };
  const lead = Math.max(0, ...items.map((i) => i.leadTimeDays ?? 0));
  const [fastest, slowest]: readonly [number, number] = intra
    ? [3, 5]
    : buyerState === 'AS'
      ? [9, 14]
      : [6, 9];
  const shipping = address(c, seed);
  const order: OrderDto = {
    id: seed.id,
    orderNumber,
    status: draft ? 'DRAFT' : 'PENDING_PAYMENT',
    paymentStatus: 'PENDING',
    fulfillmentStatus: 'UNFULFILLED',
    channel: seed.channel ?? 'WEB',
    currency: 'INR',
    isGuest: Boolean(seed.guest),
    customerId: seed.guest ? null : c.id,
    contactEmail: c.email,
    contactPhone: c.phone,
    items,
    shippingAddress: shipping,
    billingAddress: { ...shipping, type: 'BILLING', landmark: null, deliveryInstructions: null },
    subtotalPaise: subtotal,
    discountPaise: discount,
    shippingPaise,
    taxPaise,
    ...taxSplit,
    roundingPaise,
    grandTotalPaise,
    totalSavingsPaise: savings,
    paidPaise: 0,
    refundedPaise: 0,
    duePaise: grandTotalPaise,
    couponCode: seed.coupon?.code ?? null,
    placeOfSupply: buyerState,
    breakdown,
    pricingEngineVersion: '3',
    customerNote: seed.customerNote ?? null,
    giftMessage: seed.giftMessage ?? null,
    estimatedDeliveryMinDays: lead + fastest,
    estimatedDeliveryMaxDays: lead + slowest,
    placedAt: draft ? null : placedAt,
    confirmedAt: null,
    cancelledAt: null,
    cancelReason: null,
    cancellable: !draft,
    cancelBlockedReason: draft ? 'NOT_PLACED' : null,
    // Staff reads pass no cancellation window (A-037).
    cancellableUntil: null,
    refund: null,
    expiresAt: draft || seed.method === 'COD' ? null : at(plus(seed.placed, HOLD_MINUTES)),
    createdAt: placedAt,
    version: 1,
  };
  const s: OrderState = {
    order,
    customer: c,
    customerName: seed.guest ? null : c.name,
    method: seed.method,
    intraState: intra,
    payments: [],
    transfers: [],
    allocations: [],
    reservations: [],
    refunds: [],
    timeline: [],
    documents: [],
    creditNotes: new Map(),
    refundLines: new Map(),
    withdrawals: [],
    whatsapp: Number(c.id.slice('cus_'.length)) % 3 !== 0,
    stockNeverTaken: Boolean(seed.stockNeverTaken),
    payoutFails: Boolean(seed.payoutFails),
  };
  w.orders.push(s);
  // A draft has not been placed: it holds no stock and has no history yet.
  if (draft) return s;

  s.timeline.push({
    id: `tl_${next(w, 'tl')}`,
    fromStatus: null,
    toStatus: 'PENDING_PAYMENT',
    note: order.channel === 'MOBILE_WEB' ? 'Placed on the mobile site.' : 'Placed on the website.',
    actorType: 'CUSTOMER',
    actorName: c.name,
    isCustomerVisible: true,
    createdAt: placedAt,
  });
  for (const item of items) {
    s.reservations.push({
      id: `res_${next(w, 'res')}`,
      variantId: item.variantId ?? item.productId,
      sku: item.sku,
      qty: item.qty,
      status: 'RESERVED',
      reservedAt: placedAt,
      expiresAt: at(plus(seed.placed, HOLD_MINUTES)),
      consumedAt: null,
      releasedAt: null,
      releaseReason: null,
    });
  }
  notify(w, s, 'ORDER_PLACED', placedAt);
  if (seed.method === 'COD') {
    // A-026 (checkout.service.ts): a COD order's payment row commits with the order.
    s.payments.push({
      id: `pay_${next(w, 'pay')}`,
      provider: 'COD',
      method: 'COD',
      methodDetail: null,
      status: 'PENDING',
      attemptNumber: 1,
      amountPaise: grandTotalPaise,
      capturedPaise: 0,
      refundedPaise: 0,
      feePaise: null,
      providerOrderId: null,
      providerPaymentId: null,
      authorizedAt: null,
      capturedAt: null,
      failedAt: null,
      errorCode: null,
      errorDescription: null,
      collectedById: null,
      collectionReference: null,
      createdAt: placedAt,
    });
    record(
      w,
      s,
      'CONFIRMED',
      at(plus(seed.placed, 1)),
      SYSTEM,
      'Cash on delivery: confirmed automatically.',
      true,
    );
  } else {
    s.payments.push({
      id: `pay_${next(w, 'pay')}`,
      provider: 'RAZORPAY',
      method: seed.method,
      methodDetail: seed.detail ?? null,
      status: 'PENDING',
      attemptNumber: 1,
      amountPaise: grandTotalPaise,
      capturedPaise: 0,
      refundedPaise: 0,
      feePaise: null,
      providerOrderId: `order_${token(`${orderNumber}:order`, 14)}`,
      providerPaymentId: null,
      authorizedAt: null,
      capturedAt: null,
      failedAt: null,
      errorCode: null,
      errorDescription: null,
      collectedById: null,
      collectionReference: null,
      createdAt: placedAt,
    });
    settlePayment(w, s, seed.outcome ?? 'captured', seed.placed);
  }
  const parcels: ShipmentDto[] = [];
  const acts = [...(seed.acts ?? [])].sort((a, b) => at(a.at).localeCompare(at(b.at)));
  for (const act of acts) replay(w, s, act, parcels);
  return s;
}

/** What the payment page reported, a few minutes after placing. */
function settlePayment(w: World, s: OrderState, outcome: Outcome, placed: Age): void {
  const pay = s.payments[0];
  if (!pay) return;
  if (outcome === 'captured') {
    const when = at(plus(placed, 2));
    pay.status = 'CAPTURED';
    pay.capturedPaise = pay.amountPaise;
    pay.authorizedAt = when;
    pay.capturedAt = when;
    pay.providerPaymentId = `pay_${token(`${s.order.orderNumber}:payment`, 14)}`;
    pay.feePaise = s.method === 'UPI' ? 0 : Math.round((pay.amountPaise * 236) / 10_000);
    s.order.paymentStatus = 'CAPTURED';
    planPayouts(w, s, pay, when);
    record(w, s, 'CONFIRMED', when, SYSTEM, `Payment received by ${METHOD_WORDS[s.method]}.`, true);
  } else if (outcome === 'authorized') {
    pay.status = 'AUTHORIZED';
    pay.authorizedAt = at(plus(placed, 1));
    pay.providerPaymentId = `pay_${token(`${s.order.orderNumber}:payment`, 14)}`;
    s.order.paymentStatus = 'AUTHORIZED';
  } else if (outcome === 'failed') {
    const when = at(plus(placed, 3));
    pay.status = 'FAILED';
    pay.failedAt = when;
    pay.providerPaymentId = `pay_${token(`${s.order.orderNumber}:payment`, 14)}`;
    pay.errorCode = 'BAD_REQUEST_ERROR';
    pay.errorDescription = 'Payment declined by the issuing bank: insufficient funds.';
    s.order.paymentStatus = 'FAILED';
    releaseHolds(s, 'RELEASED', when, 'PAYMENT_FAILED');
    record(w, s, 'PAYMENT_FAILED', when, SYSTEM, 'The bank declined the card payment.', true);
    notify(w, s, 'PAYMENT_FAILED', when);
  } else if (outcome === 'expired') {
    const when = at(plus(placed, HOLD_MINUTES));
    pay.status = 'EXPIRED';
    s.order.paymentStatus = 'EXPIRED';
    releaseHolds(s, 'EXPIRED', when, 'HOLD_EXPIRED');
    record(
      w,
      s,
      'EXPIRED',
      when,
      SYSTEM,
      'Not paid within 30 minutes; closed automatically.',
      true,
    );
  }
}

function releaseHolds(
  s: OrderState,
  status: 'RELEASED' | 'EXPIRED',
  when: string,
  reason: string,
): void {
  for (const hold of s.reservations) {
    if (hold.status !== 'RESERVED') continue;
    hold.status = status;
    hold.releasedAt = when;
    hold.releaseReason = reason;
  }
}

/** The split of a captured payment: the workshop's share, the shop keeps the remainder. */
function planPayouts(w: World, s: OrderState, pay: PaymentDto, when: string): void {
  const workshop = Math.round((pay.capturedPaise * WORKSHOP.bp) / 10_000);
  const legs = [
    { party: WORKSHOP, amount: workshop, mode: 'PERCENT' as const, remainder: false },
    {
      party: RETAIL,
      amount: pay.capturedPaise - workshop,
      mode: 'REMAINDER' as const,
      remainder: true,
    },
  ];
  legs.forEach((leg, index) => {
    s.allocations.push({
      id: `alc_${next(w, 'alc')}`,
      splitAccountKey: leg.party.key,
      splitAccountName: leg.party.name,
      providerAccountId: leg.party.account,
      splitRuleCode: leg.party.rule,
      orderItemId: null,
      amountPaise: leg.amount,
      basisAmountPaise: pay.capturedPaise,
      mode: leg.mode,
      sequence: index + 1,
      isRemainder: leg.remainder,
      note: null,
    });
    const failed = s.payoutFails && leg.party.key === WORKSHOP.key;
    // The workshop's leg is held until the customer has the furniture.
    const held = leg.party.key === WORKSHOP.key && !failed;
    s.transfers.push({
      id: `trf_${next(w, 'trf')}`,
      paymentId: pay.id,
      splitAccountKey: leg.party.key,
      splitAccountName: leg.party.name,
      providerTransferId: failed ? null : `trf_${token(`${pay.id}:${leg.party.key}`, 14)}`,
      providerRecipientId: leg.party.account,
      amountPaise: leg.amount,
      feePaise: null,
      status: failed ? 'FAILED' : 'PROCESSED',
      onHold: held,
      reversedPaise: 0,
      settlementStatus: failed ? null : held ? 'PENDING' : 'SETTLED',
      processedAt: failed ? null : when,
      errorCode: failed ? 'BAD_REQUEST_ERROR' : null,
      errorDescription: failed ? 'The linked account is not activated for transfers yet.' : null,
    });
  });
}

function itemAt(s: OrderState, index: number): OrderItemDto {
  const item = s.order.items[index];
  if (!item) throw new Error(`orders fixture: ${s.order.orderNumber} has no line ${index}`);
  return item;
}

/** One act of a seed, through the same functions the write routes use. */
function replay(w: World, s: OrderState, act: Act, parcels: ShipmentDto[]): void {
  const when = at(act.at);
  const parcel = (index: number): ShipmentDto => {
    const found = parcels[index];
    if (!found) throw new Error(`orders fixture: ${s.order.orderNumber} has no parcel ${index}`);
    return found;
  };
  switch (act.kind) {
    case 'status':
      // The seed's history: any move the system makes (a return or the courier included).
      if (!ORDER_TRANSITIONS[s.order.status].includes(act.to)) {
        throw new Error(`orders fixture: ${s.order.orderNumber} ${s.order.status} → ${act.to}`);
      }
      record(w, s, act.to, when, adminActor(act.by), act.note ?? null, !act.staffOnly);
      return;
    case 'ship': {
      const lines = act.lines
        ? act.lines.map(([line, qty]) => ({ item: itemAt(s, line), qty }))
        : openLines(w, s);
      parcels.push(createParcel(w, s, lines, when, adminActor(act.by), act.note ?? null, {}));
      return;
    }
    case 'awb':
      setAwb(
        w,
        s,
        parcel(act.parcel),
        act.courier,
        act.awb,
        when,
        eveningAfter(act.at, transitDays(s)),
      );
      return;
    case 'parcel': {
      const p = parcel(act.parcel);
      // A courier's scan may keep the status (an event, not a move).
      if (act.to !== p.status && !SHIPMENT_TRANSITIONS[p.status].includes(act.to)) {
        throw new Error(`orders fixture: ${p.shipmentNumber} ${p.status} → ${act.to}`);
      }
      if (act.pickup) {
        p.pickupScheduledAt = at(act.pickup.at);
        p.pickupTokenNumber = act.pickup.token;
      }
      moveParcel(w, s, p, act.to, when, act.text ?? null, act.where ?? null, act.code ?? null);
      return;
    }
    case 'cancelParcel':
      cancelParcel(w, s, parcel(act.parcel), act.reason, false, when);
      return;
    case 'ndr': {
      const open = activeNdr(w, parcel(act.parcel));
      if (!open) throw new Error(`orders fixture: no open NDR on ${s.order.orderNumber}`);
      decideNdr(w, s, open, act.action, act.note, when, adminActor(act.by));
      return;
    }
    case 'invoice':
      issueInvoice(w, s, when);
      return;
    case 'cancel':
      cancelOrder(
        w,
        s,
        when,
        act.reason,
        act.note,
        act.by === 'customer' ? customerActor(s) : adminActor(act.by),
      );
      return;
    case 'refund': {
      const lines = act.lines.map(([line, qty]) => ({ item: itemAt(s, line), qty }));
      const amount = sum(lines.map((l) => lineValue(l.item, l.qty)));
      const refund = requestRefund(
        w,
        s,
        when,
        amount,
        act.reason,
        act.note,
        adminActor(act.by),
        false,
      );
      s.refundLines.set(refund.id, lines);
      processRefund(w, s, refund, at(act.done), lines);
      return;
    }
    case 'settleRefund': {
      const open = s.refunds.find((r) => IN_FLIGHT.has(r.status));
      if (!open) throw new Error(`orders fixture: no refund to settle on ${s.order.orderNumber}`);
      processRefund(w, s, open, when, null);
      return;
    }
    case 'collect':
      if (codRefusal(w, s) || !collectCod(w, s, when, act.by, act.reference ?? null)) {
        throw new Error(`orders fixture: no cash to record on ${s.order.orderNumber}`);
      }
      return;
  }
}

/** codCollection.service.ts COD_COLLECTABLE_STATUSES (A-038): at the door, or recorded after it. */
const COD_COLLECTABLE: readonly OrderStatus[] = [
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'RETURN_REQUESTED',
  'RETURNED',
];

/** Why "COD collected" is refused now, in the backend's order of checks; null when it may run. */
function codRefusal(w: World, s: OrderState): FakeReply | null {
  settle(w, s);
  const n = s.order.orderNumber;
  const pay = s.payments.find((p) => p.provider === 'COD');
  if (!pay) {
    return conflict(
      'NOT_A_COD_ORDER',
      `Order ${n} was not placed for cash on delivery: there is no cash to record.`,
      { orderNumber: n },
    );
  }
  if (pay.status === 'CAPTURED') {
    return conflict(
      'COD_ALREADY_COLLECTED',
      `The cash for order ${n} is already recorded as collected.`,
      { orderNumber: n, collectedAt: pay.capturedAt },
    );
  }
  if (!COD_COLLECTABLE.includes(s.order.status)) {
    return conflict(
      'COD_NOT_COLLECTABLE',
      `Cash is collected on delivery, and order ${n} is ${s.order.status}: record the cash once the order is out for delivery or delivered.`,
      { status: s.order.status, collectable: COD_COLLECTABLE },
    );
  }
  if (s.order.duePaise <= 0) {
    return conflict(
      'COD_NOTHING_DUE',
      `Nothing is due on order ${n}: there is no cash to record.`,
      {
        orderNumber: n,
      },
    );
  }
  return null;
}

/**
 * A-038: the COD payment moves PENDING -> CAPTURED with who and the reference, and the order's
 * amount due becomes paid. Nothing else moves: no status, stock or transfer.
 */
function collectCod(
  w: World,
  s: OrderState,
  when: string,
  by: string | null,
  reference: string | null,
): PaymentDto | null {
  const pay = s.payments.find((p) => p.provider === 'COD' && p.status === 'PENDING');
  if (!pay) return null;
  pay.status = 'CAPTURED';
  pay.capturedPaise = s.order.duePaise;
  pay.capturedAt = when;
  pay.collectedById = by;
  pay.collectionReference = reference;
  s.order.paymentStatus = 'CAPTURED';
  s.order.version += 1;
  settle(w, s);
  return pay;
}

/* --------------------------------------------------------- state rules */

/** backend orderStateMachine `ORDER_TRANSITIONS` (9f690aa1). */
const ORDER_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  DRAFT: ['PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED', 'EXPIRED'],
  PENDING_PAYMENT: ['CONFIRMED', 'PAYMENT_FAILED', 'CANCELLED', 'EXPIRED'],
  PAYMENT_FAILED: ['PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED', 'EXPIRED'],
  CONFIRMED: ['PROCESSING', 'READY_TO_SHIP', 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED'],
  PROCESSING: ['READY_TO_SHIP', 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED'],
  READY_TO_SHIP: ['SHIPPED', 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'PROCESSING'],
  SHIPPED: [
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'RETURN_REQUESTED',
    'PARTIALLY_REFUNDED',
    'READY_TO_SHIP',
    'PROCESSING',
  ],
  OUT_FOR_DELIVERY: ['DELIVERED', 'RETURN_REQUESTED', 'SHIPPED', 'READY_TO_SHIP', 'PROCESSING'],
  DELIVERED: ['RETURN_REQUESTED', 'PARTIALLY_REFUNDED', 'REFUNDED'],
  RETURN_REQUESTED: ['RETURNED', 'DELIVERED'],
  RETURNED: ['REFUNDED', 'PARTIALLY_REFUNDED', 'RETURN_REQUESTED'],
  PARTIALLY_REFUNDED: [
    'PROCESSING',
    'READY_TO_SHIP',
    'SHIPPED',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'RETURN_REQUESTED',
    'REFUNDED',
  ],
  CANCELLED: [],
  REFUNDED: [],
  EXPIRED: [],
};

/** A-043: the edges back an order takes only when its parcels do. */
const PARCEL_ONLY_EDGES: Partial<Record<OrderStatus, readonly OrderStatus[]>> = {
  READY_TO_SHIP: ['PROCESSING'],
  SHIPPED: ['READY_TO_SHIP', 'PROCESSING'],
  OUT_FOR_DELIVERY: ['SHIPPED', 'READY_TO_SHIP', 'PROCESSING'],
};

/**
 * What `POST /admin/orders/{id}/status` accepts now (backend `settableNow`): the next statuses,
 * less those only their own action sets (A-030) and the edges back only parcels take; CONFIRMED
 * only once the money is in (cash on delivery is confirmed by the checkout, never by hand).
 */
function orderSteps(s: OrderState): readonly OrderStatus[] {
  const from = s.order.status;
  return ORDER_TRANSITIONS[from].filter(
    (to) =>
      !ACTION_ONLY[to] &&
      !PARCEL_ONLY_EDGES[from]?.includes(to) &&
      (to !== 'CONFIRMED' || s.order.paymentStatus === 'CAPTURED' || s.order.grandTotalPaise === 0),
  );
}

/** A-030 (`orderStateMachine.ts`): statuses only their own action sets, with its words. */
const ACTION_ONLY: Partial<Record<OrderStatus, 'CANCEL' | 'REFUND' | 'RETURN'>> = {
  CANCELLED: 'CANCEL',
  EXPIRED: 'CANCEL',
  PAYMENT_FAILED: 'CANCEL',
  REFUNDED: 'REFUND',
  PARTIALLY_REFUNDED: 'REFUND',
  RETURN_REQUESTED: 'RETURN',
  RETURNED: 'RETURN',
};
const ACTION_WORDS = {
  CANCEL: 'Use Cancel order instead: it puts the stock back and starts any refund.',
  REFUND: 'Refunds are made from the order’s refunds, not by changing its status.',
  // 0354807: a return's own steps move the order.
  RETURN: 'Raise a return instead: the return’s steps move the order.',
} as const;

/** Handed to the courier: these units count as shipped (OrderItem.fulfilledQty). */
const DISPATCHED: ReadonlySet<ShipmentStatus> = new Set<ShipmentStatus>([
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'UNDELIVERED',
  'RTO_INITIATED',
  'RTO_DELIVERED',
  'CANCELLATION_REQUESTED',
  'LOST',
]);
const BEFORE_PICKUP: ReadonlySet<ShipmentStatus> = new Set<ShipmentStatus>([
  'DRAFT',
  'READY',
  'AWB_ASSIGNED',
  'PICKUP_SCHEDULED',
]);
/** A parcel can still be stopped: before pickup at once, afterwards by asking the courier. */
const CANCELLABLE_PARCEL: ReadonlySet<ShipmentStatus> = new Set<ShipmentStatus>([
  ...BEFORE_PICKUP,
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'UNDELIVERED',
  'CANCELLATION_REQUESTED',
]);
const CUSTOMER_SEES: ReadonlySet<ShipmentStatus> = new Set<ShipmentStatus>([
  'AWB_ASSIGNED',
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'UNDELIVERED',
]);
/** Confirmed and not closed unpaid: the stock should be taken off. */
const COMMITTED: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'CONFIRMED',
  'PROCESSING',
  'READY_TO_SHIP',
  'SHIPPED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'RETURN_REQUESTED',
  'RETURNED',
  'PARTIALLY_REFUNDED',
]);
/** Closed before delivery: any money captured must go back. */
const CLOSED_UNSHIPPED: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'CANCELLED',
  'EXPIRED',
  'PAYMENT_FAILED',
]);
/** Nothing more is owed on these. */
const CLOSED: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'CANCELLED',
  'EXPIRED',
  'PAYMENT_FAILED',
  'RETURNED',
  'REFUNDED',
]);
const SHIPPABLE: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'CONFIRMED',
  'PROCESSING',
  'READY_TO_SHIP',
  'SHIPPED',
  'OUT_FOR_DELIVERY',
  // A-078: the quantities decide what may still go.
  'DELIVERED',
  'PARTIALLY_REFUNDED',
]);
const INVOICEABLE: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'CONFIRMED',
  'PROCESSING',
  'READY_TO_SHIP',
  'SHIPPED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'RETURN_REQUESTED',
  'PARTIALLY_REFUNDED',
]);
const IN_FLIGHT: ReadonlySet<RefundStatus> = new Set<RefundStatus>([
  'REQUESTED',
  'APPROVED',
  'PROCESSING',
  'PENDING_VERIFICATION',
]);

/* ---------------------------------------------------------------- orders */

/** A status change with its history entry and what follows from it. */
function record(
  w: World,
  s: OrderState,
  to: OrderStatus,
  when: string,
  actor: Actor,
  note: string | null,
  visible: boolean,
  noteVisible = false,
): void {
  const from = s.order.status;
  s.timeline.push({
    id: `tl_${next(w, 'tl')}`,
    fromStatus: from,
    toStatus: to,
    note,
    actorType: actor.type,
    actorName: actor.name,
    isCustomerVisible: visible,
    noteIsCustomerVisible: noteVisible,
    createdAt: when,
  });
  s.order.status = to;
  s.order.version += 1;
  if (to === 'CONFIRMED') {
    s.order.confirmedAt = when;
    if (!s.stockNeverTaken) {
      for (const hold of s.reservations) {
        if (hold.status !== 'RESERVED') continue;
        hold.status = 'CONSUMED';
        hold.consumedAt = when;
      }
    }
    notify(w, s, 'ORDER_CONFIRMED', when);
  }
  if (
    to === 'SHIPPED' &&
    (from === 'CONFIRMED' || from === 'PROCESSING' || from === 'READY_TO_SHIP')
  ) {
    notify(w, s, 'ORDER_SHIPPED', when);
  }
  if (to === 'OUT_FOR_DELIVERY') notify(w, s, 'OUT_FOR_DELIVERY', when);
  if (to === 'DELIVERED' && from !== 'RETURN_REQUESTED') {
    notify(w, s, 'ORDER_DELIVERED', when);
    for (const leg of s.transfers) {
      if (!leg.onHold) continue;
      leg.onHold = false;
      leg.settlementStatus = 'SETTLED';
    }
  }
  if (to === 'CANCELLED') notify(w, s, 'ORDER_CANCELLED', when);
  if (to === 'RETURNED' && s.method === 'COD') s.order.paymentStatus = 'CANCELLED';
  settle(w, s);
}

const parcelsOf = (w: World, s: OrderState): ShipmentDto[] =>
  w.shipments.filter((p) => p.orderId === s.order.id);

const units = (parcels: readonly ShipmentDto[], itemId: string): number =>
  sum(
    parcels
      .flatMap((p) => p.items)
      .filter((i) => i.orderItemId === itemId)
      .map((i) => i.qty),
  );

/** Units of each line not in a live parcel yet (the server's over-shipping rule). */
/** A-078: units of an order line live refunds took off the shipping (`remaining[].withdrawn`). */
function withdrawnOf(s: OrderState, orderItemId: string): number {
  const live = new Set(
    s.refunds
      .filter((r) => r.status !== 'FAILED' && r.status !== 'REJECTED' && r.status !== 'CANCELLED')
      .map((r) => r.id),
  );
  return sum(
    s.withdrawals
      .filter((x) => x.orderItemId === orderItemId && live.has(x.refundId))
      .map((x) => x.qty),
  );
}

function remainingOf(w: World, s: OrderState): { orderItemId: string; qty: number }[] {
  const live = parcelsOf(w, s).filter((p) => p.status !== 'CANCELLED');
  return s.order.items.map((item) => ({
    orderItemId: item.id,
    qty: Math.max(0, item.qty - item.cancelledQty - withdrawnOf(s, item.id) - units(live, item.id)),
  }));
}

function openLines(w: World, s: OrderState): Line[] {
  const left = new Map(remainingOf(w, s).map((r) => [r.orderItemId, r.qty]));
  return s.order.items
    .filter((item) => (left.get(item.id) ?? 0) > 0)
    .map((item) => ({ item, qty: left.get(item.id) ?? 0 }));
}

function cancelBlocked(s: OrderState, parcels: readonly ShipmentDto[]): CancelBlockedReason | null {
  switch (s.order.status) {
    case 'DRAFT':
      return 'NOT_PLACED';
    case 'PAYMENT_FAILED':
      return 'PAYMENT_FAILED';
    case 'EXPIRED':
      return 'EXPIRED';
    case 'CANCELLED':
      return 'CANCELLED';
    case 'REFUNDED':
      return 'REFUNDED';
    case 'PARTIALLY_REFUNDED':
      return parcels.some((p) => p.status === 'DELIVERED') ? 'DELIVERED' : 'REFUNDED';
    case 'DELIVERED':
    case 'RETURN_REQUESTED':
    case 'RETURNED':
      return 'DELIVERED';
    case 'READY_TO_SHIP':
    case 'SHIPPED':
    case 'OUT_FOR_DELIVERY':
      return 'DISPATCHED';
    default:
      if (parcels.some((p) => p.status !== 'CANCELLED')) return 'DISPATCHED';
      // A-078 (cancelRule.ts): money already went back, so the order is settled refund by refund.
      return s.order.paymentStatus === 'PARTIALLY_REFUNDED' || s.order.paymentStatus === 'REFUNDED'
        ? 'REFUNDED'
        : null;
  }
}

/** Re-derives what the server computes from the rest: shipped units, money, cancellability. */
function settle(w: World, s: OrderState): void {
  const o = s.order;
  const parcels = parcelsOf(w, s);
  const sent = parcels.filter((p) => DISPATCHED.has(p.status));
  for (const item of o.items) item.fulfilledQty = units(sent, item.id);
  o.paidPaise = sum(s.payments.map((p) => p.capturedPaise));
  o.refundedPaise = sum(
    s.refunds.filter((r) => r.status === 'PROCESSED').map((r) => r.amountPaise),
  );
  o.duePaise = CLOSED.has(o.status) ? 0 : Math.max(0, o.grandTotalPaise - o.paidPaise);
  const open = sum(o.items.map((i) => i.qty - i.cancelledQty - withdrawnOf(s, i.id)));
  const shipped = sum(o.items.map((i) => i.fulfilledQty));
  o.fulfillmentStatus =
    open === 0
      ? 'CANCELLED'
      : shipped === 0
        ? 'UNFULFILLED'
        : shipped >= open
          ? 'FULFILLED'
          : 'PARTIALLY_FULFILLED';
  const blocked = cancelBlocked(s, parcels);
  o.cancellable = blocked === null;
  o.cancelBlockedReason = blocked;
  o.refund = shopperRefund(s.refunds);
}

/**
 * The backend's `shopperRefund` (order.service.ts): the least settled refund decides the state;
 * rejected and cancelled refunds never moved money and are left out.
 */
function shopperRefund(refunds: readonly RefundDto[]): OrderDto['refund'] {
  const counted = refunds.filter((r) => r.status !== 'REJECTED' && r.status !== 'CANCELLED');
  if (counted.length === 0) return null;
  const has = (...statuses: RefundStatus[]) => counted.some((r) => statuses.includes(r.status));
  const processed = counted.filter((r) => r.status === 'PROCESSED');
  const last = processed
    .map((r) => r.processedAt)
    .filter((t): t is string => t !== null)
    .sort()
    .at(-1);
  return {
    state: has('FAILED', 'PENDING_VERIFICATION')
      ? 'ATTENTION'
      : has('PROCESSING')
        ? 'PROCESSING'
        : has('REQUESTED', 'APPROVED')
          ? 'REQUESTED'
          : 'PROCESSED',
    pendingPaise: sum(counted.filter((r) => r.status !== 'PROCESSED').map((r) => r.amountPaise)),
    refundedPaise: sum(processed.map((r) => r.amountPaise)),
    lastProcessedAt: last ?? null,
  };
}

/** Cancels an order: lines, stock (sold units go back on sale), payments, a refund if paid. */
function cancelOrder(
  w: World,
  s: OrderState,
  when: string,
  reason: RefundReason,
  note: string | null,
  actor: Actor,
): void {
  settle(w, s);
  for (const item of s.order.items) item.cancelledQty = item.qty - item.fulfilledQty;
  for (const hold of s.reservations) {
    if (hold.status !== 'CONSUMED' && hold.status !== 'RESERVED') continue;
    hold.status = hold.status === 'CONSUMED' ? 'RETURNED' : 'RELEASED';
    hold.releasedAt = when;
    hold.releaseReason = 'ORDER_CANCELLED';
  }
  for (const pay of s.payments) {
    if (pay.status === 'PENDING' || pay.status === 'AUTHORIZED') pay.status = 'CANCELLED';
  }
  const held = s.order.paidPaise - s.order.refundedPaise;
  if (held <= 0) s.order.paymentStatus = 'CANCELLED';
  s.order.cancelledAt = when;
  s.order.cancelReason = reason;
  record(w, s, 'CANCELLED', when, actor, note ?? REASON_WORDS[reason], true);
  // Refunds are on hold: the request waits in the needs-attention queue.
  if (held > 0) requestRefund(w, s, when, held, reason, note, actor, true);
}

function requestRefund(
  w: World,
  s: OrderState,
  when: string,
  amount: number,
  reason: RefundReason,
  note: string | null,
  actor: Actor,
  full: boolean,
): RefundDto {
  const refund: RefundDto = {
    id: `ref_${next(w, 'ref')}`,
    refundNumber: `${s.order.orderNumber}/R${pad(s.refunds.length + 1, 2)}`,
    orderId: s.order.id,
    paymentId: s.payments.find((p) => p.capturedPaise > 0)?.id ?? '',
    amountPaise: amount,
    status: 'REQUESTED',
    reason,
    reasonNote: note,
    isFullRefund: full,
    providerRefundId: null,
    requestedByType: actor.type,
    approvedAt: null,
    processedAt: null,
    errorCode: null,
    errorDescription: null,
    payoutMethod: null,
    payoutReference: null,
    shippingPaise: 0,
    shippingTaxPaise: 0,
    roundingPaise: 0,
    createdAt: when,
  };
  s.refunds.push(refund);
  settle(w, s);
  return refund;
}

/** A refund the provider paid out (before refunds went on hold), with its payout reversals. */
function processRefund(
  w: World,
  s: OrderState,
  refund: RefundDto,
  when: string,
  lines: readonly Line[] | null,
): void {
  refund.providerRefundId = `rfnd_${token(refund.refundNumber, 14)}`;
  const refunded = lines ?? s.order.items.map((item) => ({ item, qty: item.qty }));
  bookRefund(w, s, refund, when, refunded);
  const legs = s.transfers.filter((t) => t.status !== 'FAILED');
  const paidOut = sum(legs.map((t) => t.amountPaise));
  let left = refund.amountPaise;
  legs.forEach((leg, index) => {
    const share =
      index === legs.length - 1
        ? left
        : Math.round((refund.amountPaise * leg.amountPaise) / paidOut);
    left -= share;
    leg.reversedPaise += share;
    leg.status = leg.reversedPaise >= leg.amountPaise ? 'REVERSED' : 'PARTIALLY_REVERSED';
  });
  if (s.documents.some((d) => d.type === 'TAX_INVOICE')) {
    const tax = sum(refunded.map(({ item, qty }) => Math.round((item.taxPaise * qty) / item.qty)));
    const note = addDocument(w, s, 'CREDIT_NOTE', when, refund.amountPaise, tax);
    s.creditNotes.set(refund.id, note.id);
  }
}

/**
 * A processed refund booked on the order (refund.service `settleProcessed`): its payment, the order
 * lines it gives back and the order's payment status. A-078: never the order's status.
 */
function bookRefund(
  w: World,
  s: OrderState,
  refund: RefundDto,
  when: string,
  lines: readonly Line[],
): void {
  refund.status = 'PROCESSED';
  refund.approvedAt ??= when;
  refund.processedAt = when;
  const pay = s.payments.find((p) => p.id === refund.paymentId);
  if (pay) {
    pay.refundedPaise += refund.amountPaise;
    pay.status = pay.refundedPaise >= pay.capturedPaise ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    s.order.paymentStatus = pay.status;
  }
  for (const { item, qty } of lines) {
    item.refundedQty += qty;
    item.refundedAmountPaise += lineValue(item, qty);
  }
  notify(w, s, 'REFUND_PROCESSED', when);
  settle(w, s);
}

/** Refunds that hold or moved money; failed, rejected and cancelled ones gave theirs back. */
const LIVE_REFUND: ReadonlySet<RefundStatus> = new Set<RefundStatus>([...IN_FLIGHT, 'PROCESSED']);

/** Units of a line that refunds still in flight claim (processed ones are on the line). */
function claimedUnits(s: OrderState, orderItemId: string): number {
  return sum(
    s.refunds
      .filter((r) => IN_FLIGHT.has(r.status))
      .flatMap((r) => s.refundLines.get(r.id) ?? [])
      .filter((line) => line.item.id === orderItemId)
      .map((line) => line.qty),
  );
}

const refundableUnits = (s: OrderState, item: OrderItemDto): number =>
  Math.max(item.qty - item.cancelledQty - item.refundedQty - claimedUnits(s, item.id), 0);

/** refund.service `blockedReason`: why no refund can be paid on this order now. */
function refundBlocked(s: OrderState): string | null {
  if (s.refunds.some((r) => r.status === 'PENDING_VERIFICATION')) {
    return 'A refund on this order is awaiting verification with the provider; its amount is held until that is resolved';
  }
  if (!s.payments.some((p) => p.capturedPaise > 0)) {
    return 'This order has no captured payment to refund against';
  }
  return null;
}

interface RefundComputation {
  lines: {
    orderItemId: string;
    sku: string;
    qty: number;
    taxablePaise: number;
    taxPaise: number;
    amountPaise: number;
    unitRefundPaise: number;
    isFinalUnit: boolean;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
  }[];
  goodsPaise: number;
  taxPaise: number;
  shippingPaise: number;
  shippingCgstPaise: number;
  shippingSgstPaise: number;
  shippingIgstPaise: number;
  roundingPaise: number;
  totalPaise: number;
  isFullRefund: boolean;
  maxRefundablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
}

/**
 * The backend's refund calculator as far as the fake needs it (refundCalculator.ts): its refusals
 * word for word, line money from the frozen lines, the delivery charge once (when asked, or with
 * the refund that closes the order) and the rounding with the closing refund. The delivery
 * charge's own tax is not split out here.
 */
function computeRefund(
  s: OrderState,
  body: Record<string, unknown>,
): { ok: true; value: RefundComputation; lines: Line[] } | { ok: false; reply: FakeReply } {
  const fail = (reply: FakeReply) => ({ ok: false as const, reply });
  const calc = (message: string, details: unknown) =>
    fail(refused('REFUND_CALCULATION_INVALID', message, details));
  const extra = strictKeys(body, [
    'lines',
    'reason',
    'note',
    'includeShipping',
    'restock',
    'reversalPolicy',
  ]);
  if (extra) return fail(extra);
  if (!Array.isArray(body.lines) || body.lines.length > 200) {
    return fail(invalid('body', 'lines', 'Expected an array of at most 200 lines'));
  }
  if (body.includeShipping !== undefined && typeof body.includeShipping !== 'boolean') {
    return fail(invalid('body', 'includeShipping', 'Expected boolean'));
  }
  const requested: { orderItemId: string; qty: number }[] = [];
  for (const [index, raw] of (body.lines as unknown[]).entries()) {
    const line = raw as { orderItemId?: unknown; qty?: unknown } | null;
    if (typeof line?.orderItemId !== 'string' || !Number.isInteger(line.qty)) {
      return fail(invalid('body', `lines.${index}`, 'Expected { orderItemId, qty }'));
    }
    requested.push({ orderItemId: line.orderItemId, qty: line.qty as number });
  }
  if (requested.length === 0 && s.order.items.some((item) => refundableUnits(s, item) > 0)) {
    return calc('A refund must include at least one line', {
      orderId: s.order.id,
      field: 'lines',
    });
  }
  const lines: Line[] = [];
  for (const [index, want] of requested.entries()) {
    if (lines.some((line) => line.item.id === want.orderItemId)) {
      return calc('The same line was listed twice', {
        orderItemId: want.orderItemId,
        field: `lines.${index}.orderItemId`,
      });
    }
    const item = s.order.items.find((candidate) => candidate.id === want.orderItemId);
    if (!item) {
      return calc('That line is not on this order', {
        orderItemId: want.orderItemId,
        field: `lines.${index}.orderItemId`,
      });
    }
    if (want.qty <= 0) {
      return calc('A refund quantity must be at least one', {
        orderItemId: want.orderItemId,
        qty: want.qty,
        field: `lines.${index}.qty`,
      });
    }
    const available = refundableUnits(s, item);
    if (want.qty > available) {
      return calc(`Only ${available} unit(s) of ${item.sku} can still be refunded`, {
        orderItemId: item.id,
        requested: want.qty,
        available,
        field: `lines.${index}.qty`,
      });
    }
    lines.push({ item, qty: want.qty });
  }
  const closes = s.order.items.every(
    (item) =>
      refundableUnits(s, item) - (lines.find((line) => line.item.id === item.id)?.qty ?? 0) <= 0,
  );
  const deliveryGone = s.refunds.some((r) => LIVE_REFUND.has(r.status) && r.shippingPaise > 0);
  const roundingGone = s.refunds.some((r) => LIVE_REFUND.has(r.status) && r.roundingPaise !== 0);
  const withDelivery = body.includeShipping === undefined ? closes : body.includeShipping === true;
  const shipping = withDelivery && !deliveryGone ? s.order.shippingPaise : 0;
  const rounding = closes && !roundingGone ? s.order.roundingPaise : 0;
  const computed = lines.map(({ item, qty }) => {
    const amount = lineValue(item, qty);
    const tax = Math.round((item.taxPaise * qty) / item.qty);
    return {
      orderItemId: item.id,
      sku: item.sku,
      qty,
      taxablePaise: amount - tax,
      taxPaise: tax,
      amountPaise: amount,
      unitRefundPaise: Math.round(amount / qty),
      isFinalUnit: refundableUnits(s, item) === qty,
      ...splitTax(tax, s.intraState),
    };
  });
  const total = sum(computed.map((c) => c.amountPaise)) + shipping + rounding;
  const held = sum(s.refunds.filter((r) => IN_FLIGHT.has(r.status)).map((r) => r.amountPaise));
  const max = Math.max(s.order.paidPaise - s.order.refundedPaise - held, 0);
  if (total <= 0) {
    return calc('That refund works out to nothing', { orderId: s.order.id, totalPaise: total });
  }
  if (total > max) {
    return calc(`That refund comes to ${total} paise but only ${max} paise is still refundable`, {
      orderId: s.order.id,
      totalPaise: total,
      maxRefundablePaise: max,
    });
  }
  const tax = sum(computed.map((c) => c.taxPaise));
  return {
    ok: true,
    lines,
    value: {
      lines: computed,
      goodsPaise: sum(computed.map((c) => c.taxablePaise)),
      taxPaise: tax,
      shippingPaise: shipping,
      shippingCgstPaise: 0,
      shippingSgstPaise: 0,
      shippingIgstPaise: 0,
      roundingPaise: rounding,
      totalPaise: total,
      isFullRefund: closes,
      maxRefundablePaise: max,
      ...splitTax(tax, s.intraState),
    },
  };
}

/* ------------------------------------------------------------- documents */

const DOCUMENT_PREFIX = { TAX_INVOICE: 'INV', PACKING_SLIP: 'PS', CREDIT_NOTE: 'CN' } as const;
type IssuedType = keyof typeof DOCUMENT_PREFIX;
const ISSUED_TYPES: readonly IssuedType[] = ['TAX_INVOICE', 'PACKING_SLIP', 'CREDIT_NOTE'];

/** A GST document number: at most 16 characters, one series per financial year. */
const documentNumber = (type: IssuedType, n: number): string =>
  `${DOCUMENT_PREFIX[type]}/26-27/${pad(n, 6)}`;

function addDocument(
  w: World,
  s: OrderState,
  type: IssuedType,
  when: string,
  totalPaise: number,
  taxPaise: number,
): OrderDocumentDto {
  const number = documentNumber(type, next(w, type));
  const doc: OrderDocumentDto = {
    id: `doc_${next(w, 'doc')}`,
    type,
    documentNumber: number,
    totalPaise,
    taxPaise,
    sizeBytes: (type === 'PACKING_SLIP' ? 18_000 : 38_000) + (hash(number) % 14_000),
    checksum: token(number, 64, HEX),
    issuedAt: when,
  };
  s.documents.push(doc);
  return doc;
}

function issueInvoice(w: World, s: OrderState, when: string): OrderDocumentDto {
  const doc = addDocument(w, s, 'TAX_INVOICE', when, s.order.grandTotalPaise, s.order.taxPaise);
  notify(w, s, 'INVOICE_ISSUED', when);
  return doc;
}

/** Numbers each series in the order its documents were issued, as GST requires. */
function renumberDocuments(w: World): void {
  const docs = w.orders.flatMap((s) => s.documents);
  for (const type of ISSUED_TYPES) {
    const series = docs
      .filter((d) => d.type === type)
      .sort((a, b) => a.issuedAt.localeCompare(b.issuedAt));
    series.forEach((doc, index) => {
      const number = documentNumber(type, index + 1);
      doc.documentNumber = number;
      doc.checksum = token(number, 64, HEX);
    });
    w.counters.set(type, series.length);
  }
}

/* --------------------------------------------------------------- parcels */

function packageFor(
  lines: readonly Line[],
  given: Partial<ShipmentPackageDto>,
): ShipmentPackageDto {
  const parts = lines.map(({ item, qty }) => ({
    kind: kindOf(product(item.productId)),
    qty,
    value: lineValue(item, qty),
  }));
  const biggest = parts.reduce<Kind>(
    (best, part) => (part.kind.grams > best.grams ? part.kind : best),
    CARE_KIT,
  );
  return {
    weightGrams: given.weightGrams ?? sum(parts.map((p) => p.kind.grams * p.qty)),
    lengthMm: given.lengthMm ?? biggest.mm[0],
    widthMm: given.widthMm ?? biggest.mm[1],
    heightMm: given.heightMm ?? biggest.mm[2],
    packageCount: given.packageCount ?? sum(parts.map((p) => p.kind.boxes * p.qty)),
    packagingType: given.packagingType ?? biggest.packaging,
    declaredValuePaise: sum(parts.map((p) => p.value)),
  };
}

function addEvent(
  w: World,
  p: ShipmentDto,
  status: ShipmentStatus | null,
  when: string,
  description: string,
  location: string | null,
  visible: boolean,
): void {
  p.events.push({
    id: `sev_${next(w, 'sev')}`,
    status,
    providerStatus: null,
    providerStatusCode: null,
    description,
    location,
    source: 'ADMIN',
    occurredAt: when,
    isCustomerVisible: visible,
  });
}

/** A manual shipment (courier booking is on hold): a draft parcel and its packing slip. */
function createParcel(
  w: World,
  s: OrderState,
  lines: readonly Line[],
  when: string,
  actor: Actor,
  note: string | null,
  given: Partial<ShipmentPackageDto>,
): ShipmentDto {
  const o = s.order;
  const parcelPackage = packageFor(lines, given);
  const kilos = parcelPackage.weightGrams / 1_000;
  const parcel: ShipmentDto = {
    id: `shp_${next(w, 'shp')}`,
    shipmentNumber: `${o.orderNumber}/S${pad(parcelsOf(w, s).length + 1, 2)}`,
    orderId: o.id,
    orderNumber: o.orderNumber,
    direction: 'FORWARD',
    status: 'DRAFT',
    providerCode: 'MANUAL',
    providerOrderId: null,
    providerShipmentId: null,
    providerCourierId: null,
    providerCourierName: null,
    awbNumber: null,
    providerStatus: null,
    providerStatusCode: null,
    isCod: s.method === 'COD',
    codAmountPaise: 0,
    shippingCostPaise: rupees(Math.round(s.intraState ? 600 + kilos * 10 : 250 + kilos * 22)),
    package: parcelPackage,
    pickupLocationCode: WAREHOUSE,
    pickupScheduledAt: null,
    pickupTokenNumber: null,
    estimatedDeliveryAt: null,
    shippedAt: null,
    deliveredAt: null,
    cancelledAt: null,
    cancelReason: null,
    labelDocumentId: null,
    manifestDocumentId: null,
    lastSyncedAt: null,
    items: lines.map(({ item, qty }) => ({
      id: `shpi_${next(w, 'shpi')}`,
      orderItemId: item.id,
      sku: item.sku,
      productName: item.productName,
      variantName: item.variantName,
      qty,
    })),
    events: [],
    version: 1,
    createdAt: when,
  };
  addEvent(
    w,
    parcel,
    'DRAFT',
    when,
    note ?? `Manual shipment created by ${actor.name ?? 'the team'}.`,
    WAREHOUSE_PLACE,
    false,
  );
  w.shipments.push(parcel);
  addDocument(w, s, 'PACKING_SLIP', when, 0, 0);
  notify(w, s, 'SHIPMENT_CREATED', when, parcel);
  allocateCod(w, s);
  settle(w, s);
  return parcel;
}

/** A live parcel already carrying this courier's docket number. */
function awbClash(
  w: World,
  except: string | null,
  courier: string,
  number: string,
): ShipmentDto | undefined {
  return w.shipments.find(
    (other) =>
      other.id !== except &&
      other.status !== 'CANCELLED' &&
      other.awbNumber === number.toUpperCase() &&
      other.providerCourierName?.toLowerCase() === courier.toLowerCase(),
  );
}

/** 8e0b91c: AWB_TAKEN names the parcel, its order and courier, on the field that sent it. */
function awbTaken(clash: ShipmentDto, field: string): FakeReply {
  return conflict(
    'AWB_TAKEN',
    `AWB ${clash.awbNumber} is already on shipment ${clash.shipmentNumber}`,
    {
      field,
      awbNumber: clash.awbNumber,
      shipmentNumber: clash.shipmentNumber,
      orderNumber: clash.orderNumber,
      courierName: clash.providerCourierName,
    },
  );
}

function setAwb(
  w: World,
  s: OrderState,
  p: ShipmentDto,
  courier: string,
  number: string,
  when: string,
  eta: string,
): void {
  const changed = p.awbNumber !== null;
  const assigns = p.status === 'DRAFT' || p.status === 'READY';
  p.awbNumber = number;
  p.providerCourierName = courier;
  p.estimatedDeliveryAt = eta;
  if (assigns) p.status = 'AWB_ASSIGNED';
  p.version += 1;
  addEvent(
    w,
    p,
    assigns ? 'AWB_ASSIGNED' : null,
    when,
    `${courier}: tracking number ${changed ? 'changed to ' : ''}${number}.`,
    null,
    true,
  );
  // A-007: a tracking number moves the cash on delivery between the order's parcels.
  allocateCod(w, s);
}

function describe(to: ShipmentStatus, p: ShipmentDto): string {
  const courier = p.providerCourierName ?? 'the courier';
  switch (to) {
    case 'DRAFT':
      return 'Manual shipment created.';
    case 'READY':
      return 'Packed at the Bhiwandi warehouse.';
    case 'AWB_ASSIGNED':
      return `${p.providerCourierName ?? 'Courier'}: tracking number ${p.awbNumber ?? ''}.`;
    case 'PICKUP_SCHEDULED':
      return `Pickup booked with ${courier}.`;
    case 'PICKED_UP':
      return `Handed to ${courier} at the Bhiwandi warehouse.`;
    case 'IN_TRANSIT':
      return 'In transit.';
    case 'OUT_FOR_DELIVERY':
      return 'Out for delivery.';
    case 'DELIVERED':
      return 'Delivered.';
    case 'UNDELIVERED':
      return 'Delivery attempt failed.';
    case 'RTO_INITIATED':
      return 'Coming back to the warehouse.';
    case 'RTO_DELIVERED':
      return 'Back at the Bhiwandi warehouse.';
    case 'CANCELLATION_REQUESTED':
      return `Cancellation asked of ${courier}.`;
    case 'CANCELLED':
      return 'Cancelled.';
    case 'LOST':
      return `${p.providerCourierName ?? 'The courier'} reports the parcel lost.`;
  }
}

function placeOf(to: ShipmentStatus, s: OrderState): string | null {
  const a = s.order.shippingAddress;
  if (!a) return null;
  if (to === 'READY' || to === 'PICKUP_SCHEDULED' || to === 'PICKED_UP' || to === 'RTO_DELIVERED') {
    return WAREHOUSE_PLACE;
  }
  if (to === 'IN_TRANSIT') return HUBS[a.city] ?? `${a.city} hub`;
  if (to === 'OUT_FOR_DELIVERY' || to === 'DELIVERED' || to === 'UNDELIVERED') {
    return `${a.city}, ${a.state}`;
  }
  return null;
}

/** A courier scan or a staff update; keeps the delivery problem and the order in step. */
function moveParcel(
  w: World,
  s: OrderState,
  p: ShipmentDto,
  to: ShipmentStatus,
  when: string,
  text: string | null,
  where: string | null,
  code: string | null,
  visible = CUSTOMER_SEES.has(to),
): void {
  p.status = to;
  p.version += 1;
  if (DISPATCHED.has(to) && !p.shippedAt) p.shippedAt = when;
  if (to === 'DELIVERED') p.deliveredAt = when;
  const description = text ?? describe(to, p);
  addEvent(w, p, to, when, description, where ?? placeOf(to, s), visible);
  const ndrs = w.ndrs.filter((n) => n.shipmentId === p.id);
  if (to === 'UNDELIVERED') raiseNdr(w, s, p, when, description, code);
  if (to === 'DELIVERED') {
    for (const n of ndrs) {
      if (n.status !== 'OPEN' && n.status !== 'ACTION_REQUESTED') continue;
      n.status = n.actionTaken === 'FAKE_ATTEMPT' ? 'CLOSED' : 'RESOLVED';
    }
  }
  if (to === 'RTO_INITIATED') {
    const last = ndrs.at(-1);
    if (last && last.status !== 'RESOLVED' && last.status !== 'CLOSED') {
      last.status = 'RTO';
      last.actionTaken = 'RETURN';
    }
    notify(w, s, 'RTO_INITIATED', when, p);
  }
  if (to === 'RTO_DELIVERED') {
    for (const n of ndrs) if (n.status === 'RTO') n.status = 'CLOSED';
  }
  syncOrder(w, s, when);
}

/** Before pickup a parcel is cancelled at once; after it only a request to the courier is recorded. */
function cancelParcel(
  w: World,
  s: OrderState,
  p: ShipmentDto,
  reason: string,
  force: boolean,
  when: string,
): void {
  const now = force || BEFORE_PICKUP.has(p.status);
  p.status = now ? 'CANCELLED' : 'CANCELLATION_REQUESTED';
  p.cancelReason = reason;
  if (now) p.cancelledAt = when;
  p.version += 1;
  addEvent(
    w,
    p,
    p.status,
    when,
    now
      ? `Cancelled: ${reason}`
      : `Cancellation asked of ${p.providerCourierName ?? 'the courier'}: ${reason}`,
    null,
    false,
  );
  allocateCod(w, s);
  syncOrder(w, s, when);
}

const activeNdr = (w: World, p: ShipmentDto): NdrRecordDto | undefined =>
  w.ndrs.find(
    (n) => n.shipmentId === p.id && (n.status === 'OPEN' || n.status === 'ACTION_REQUESTED'),
  );

function raiseNdr(
  w: World,
  s: OrderState,
  p: ShipmentDto,
  when: string,
  reason: string,
  code: string | null,
): void {
  const attempts = p.events.filter((e) => e.status === 'UNDELIVERED').length;
  const open = activeNdr(w, p);
  if (open) {
    open.attemptCount = attempts;
    open.reason = reason;
    open.reasonCode = code;
    open.status = 'OPEN';
    open.raisedAt = when;
  } else {
    w.ndrs.push({
      id: `ndr_${next(w, 'ndr')}`,
      shipmentId: p.id,
      shipmentNumber: p.shipmentNumber,
      orderNumber: p.orderNumber,
      awbNumber: p.awbNumber,
      reason,
      reasonCode: code,
      attemptCount: attempts,
      status: 'OPEN',
      actionTaken: null,
      actionNote: null,
      actedById: null,
      actedAt: null,
      raisedAt: when,
    });
  }
  notify(w, s, 'NDR_RAISED', when, p);
}

/** A decision on a failed delivery; with no courier integration it is recorded here. */
function decideNdr(
  w: World,
  s: OrderState,
  n: NdrRecordDto,
  action: NdrAction,
  note: string | null,
  when: string,
  actor: Actor,
): void {
  n.actionTaken = action;
  n.actionNote = note;
  n.actedById = actor.id;
  n.actedAt = when;
  n.status = action === 'RETURN' ? 'RTO' : 'ACTION_REQUESTED';
  const p = w.shipments.find((x) => x.id === n.shipmentId);
  if (action === 'RETURN' && p && SHIPMENT_TRANSITIONS[p.status].includes('RTO_INITIATED')) {
    moveParcel(
      w,
      s,
      p,
      'RTO_INITIATED',
      when,
      'Coming back to the warehouse, as decided.',
      null,
      null,
    );
  }
}

/** The order follows its parcels: shipped, out for delivery, delivered, or back with us. */
function syncOrder(w: World, s: OrderState, when: string): void {
  for (let round = 0; round < 4; round += 1) {
    settle(w, s);
    const live = parcelsOf(w, s).filter((p) => p.status !== 'CANCELLED');
    const open = sum(s.order.items.map((i) => i.qty - i.cancelledQty));
    const shipped = sum(s.order.items.map((i) => i.fulfilledQty));
    const everything = live.length > 0 && open > 0 && shipped >= open;
    const status = s.order.status;
    const onTheWay = status === 'SHIPPED' || status === 'OUT_FOR_DELIVERY';
    let to: OrderStatus | null = null;
    let note: string | null = null;
    if (everything && onTheWay && live.every((p) => p.status === 'RTO_DELIVERED')) {
      to = 'RETURNED';
      note = 'The parcel came back to the warehouse.';
    } else if (everything && onTheWay && live.every((p) => p.status === 'DELIVERED')) {
      to = 'DELIVERED';
      note = 'Every parcel has been delivered.';
    } else if (
      everything &&
      (status === 'CONFIRMED' || status === 'PROCESSING' || status === 'READY_TO_SHIP')
    ) {
      to = 'SHIPPED';
      note = 'Every item is with the courier.';
    } else if (status === 'SHIPPED' && live.some((p) => p.status === 'OUT_FOR_DELIVERY')) {
      to = 'OUT_FOR_DELIVERY';
    } else if (
      status === 'OUT_FOR_DELIVERY' &&
      !live.some((p) => p.status === 'OUT_FOR_DELIVERY')
    ) {
      to = 'SHIPPED';
      if (live.some((p) => p.status === 'UNDELIVERED')) {
        note = 'A delivery attempt failed; the courier will try again.';
      }
    }
    if (!to) return;
    record(w, s, to, when, SYSTEM, note, true);
  }
}

/**
 * A-007: the cash a cash-on-delivery order still owes is spread over its live parcels by the value
 * they carry. A closed order's parcels keep their amounts (A-038: no collection is recorded).
 */
function allocateCod(w: World, s: OrderState): void {
  if (s.method !== 'COD' || CLOSED.has(s.order.status)) return;
  const parcels = parcelsOf(w, s);
  for (const p of parcels) if (p.status === 'CANCELLED') p.codAmountPaise = 0;
  const live = parcels.filter((p) => p.status !== 'CANCELLED');
  const linesTotal = sum(s.order.items.map((i) => i.lineTotalPaise));
  const due = Math.max(0, s.order.grandTotalPaise - s.order.paidPaise);
  const complete = remainingOf(w, s).every((r) => r.qty === 0);
  let left = due;
  live.forEach((p, index) => {
    const value = sum(
      p.items.map((it) => {
        const item = s.order.items.find((i) => i.id === it.orderItemId);
        return item ? lineValue(item, it.qty) : 0;
      }),
    );
    const share =
      complete && index === live.length - 1 ? left : Math.round((due * value) / linesTotal);
    p.codAmountPaise = share;
    left -= share;
  });
}

/* --------------------------------------------------------- notifications */

const TEMPLATED: ReadonlySet<NotificationEvent> = new Set<NotificationEvent>(
  TEMPLATED_NOTIFICATION_EVENTS,
);
const EMAIL_EVENTS: ReadonlySet<NotificationEvent> = new Set<NotificationEvent>([
  'ORDER_PLACED',
  'ORDER_CONFIRMED',
  'PAYMENT_FAILED',
  'ORDER_SHIPPED',
  'ORDER_DELIVERED',
  'ORDER_CANCELLED',
  'INVOICE_ISSUED',
]);
const SMS_EVENTS: ReadonlySet<NotificationEvent> = new Set<NotificationEvent>([
  'ORDER_SHIPPED',
  'OUT_FOR_DELIVERY',
]);
const WHATSAPP_EVENTS: ReadonlySet<NotificationEvent> = new Set<NotificationEvent>([
  'ORDER_CONFIRMED',
  'OUT_FOR_DELIVERY',
]);
const IN_APP_EVENTS: ReadonlySet<NotificationEvent> = new Set<NotificationEvent>([
  'ORDER_SHIPPED',
  'OUT_FOR_DELIVERY',
  'ORDER_DELIVERED',
  'ORDER_CANCELLED',
]);

/** What the dispatcher logs for one event: one row per channel it tried, or skipped. */
function notify(
  w: World,
  s: OrderState,
  event: NotificationEvent,
  when: string,
  parcel: ShipmentDto | null = null,
): void {
  const o = s.order;
  const log = (
    channel: NotificationChannel,
    recipient: string,
    status: NotificationStatus,
    error: string | null = null,
  ): void => {
    w.notifications.push({
      id: `ntf_${next(w, 'ntf')}`,
      event,
      channel,
      recipient,
      status,
      orderId: o.id,
      shipmentId: parcel?.id ?? null,
      error,
      sentAt: status === 'SENT' ? when : null,
      createdAt: when,
    });
  };
  const queued = when >= QUEUED_SINCE;
  const email = o.contactEmail;
  const phone = o.contactPhone ? `+91${o.contactPhone}` : null;
  if (!TEMPLATED.has(event)) {
    if (email) log('EMAIL', email, 'SKIPPED', 'No template for this event.');
    return;
  }
  if (email && EMAIL_EVENTS.has(event)) {
    if (queued) log('EMAIL', email, 'QUEUED');
    else if (when < EMAIL_HOLD_SINCE) log('EMAIL', email, 'SENT');
    else {
      log(
        'EMAIL',
        email,
        'SKIPPED',
        'Email delivery is on hold (MAIL_DRIVER=log): the message was logged, not sent.',
      );
    }
  }
  if (phone && SMS_EVENTS.has(event)) {
    if (queued) log('SMS', phone, 'QUEUED');
    else if (event === 'ORDER_SHIPPED' && when < SMS_TEMPLATE_SINCE) {
      log(
        'SMS',
        phone,
        'FAILED',
        'DLT template not registered for this message; the operator rejected it.',
      );
    } else log('SMS', phone, 'SENT');
  }
  if (phone && WHATSAPP_EVENTS.has(event)) {
    if (!s.whatsapp) {
      log('WHATSAPP', phone, 'SKIPPED', 'The customer has not opted in to WhatsApp updates.');
    } else if (queued) log('WHATSAPP', phone, 'QUEUED');
    else if (when >= WHATSAPP_PAUSED[0] && when < WHATSAPP_PAUSED[1]) {
      log(
        'WHATSAPP',
        phone,
        'FAILED',
        'Template order_update_v2 is paused by Meta (quality rating low).',
      );
    } else log('WHATSAPP', phone, 'SENT');
  }
  if (o.customerId && IN_APP_EVENTS.has(event)) {
    log('IN_APP', o.customerId, queued ? 'QUEUED' : 'SENT');
  }
}

/* ----------------------------------------------------------------- reads */

function rowOf(s: OrderState): AdminOrderRowDto {
  const o = s.order;
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    paymentStatus: o.paymentStatus,
    fulfillmentStatus: o.fulfillmentStatus,
    customerName: s.customerName,
    customerEmail: o.contactEmail,
    isGuest: o.isGuest,
    itemCount: sum(o.items.map((i) => i.qty)),
    grandTotalPaise: o.grandTotalPaise,
    paidPaise: o.paidPaise,
    refundedPaise: o.refundedPaise,
    couponCode: o.couponCode,
    channel: o.channel,
    hasFailedTransfer: s.transfers.some((t) => t.status === 'FAILED'),
    placedAt: o.placedAt,
    createdAt: o.createdAt,
  };
}

/** The server's money check: every rule it runs for this order, with its figures. */
function ledgerOf(w: World, s: OrderState): LedgerCheckDto {
  settle(w, s);
  const o = s.order;
  const checks: LedgerCheckDto['checks'] = [];
  const check = (
    unit: LedgerCheckUnit,
    name: string,
    expected: number,
    actual: number,
    message: string,
    ok = expected === actual,
  ): void => {
    checks.push({ name, ok, expected, actual, message, unit });
  };
  const captured = s.payments.filter((p) => p.capturedPaise > 0);
  const lines = sum(o.items.map((i) => i.lineTotalPaise));
  check(
    'money',
    'lines_sum_to_grand_total',
    o.grandTotalPaise,
    lines + o.shippingPaise + o.roundingPaise,
    'sum(OrderItem.lineTotal) + shipping + rounding must equal grandTotal',
  );
  check(
    'money',
    'frozen_breakdown_matches_columns',
    o.grandTotalPaise,
    o.breakdown.grandTotalPaise,
    'the frozen breakdown must replay to the stored grand total',
  );
  check(
    'money',
    'paid_equals_captured',
    o.paidPaise,
    sum(captured.map((p) => p.capturedPaise)),
    'paidPaise must equal the captured payments',
  );
  check(
    'money',
    'refunded_within_paid',
    o.paidPaise,
    o.refundedPaise,
    'refundedPaise must never exceed paidPaise',
    o.refundedPaise <= o.paidPaise,
  );
  check(
    'count',
    'at_most_one_captured_payment',
    Math.min(1, captured.length),
    captured.length,
    'an order is paid once',
    captured.length <= 1,
  );
  check(
    'money',
    'processed_refunds_equal_order_refunded',
    o.refundedPaise,
    sum(s.refunds.filter((r) => r.status === 'PROCESSED').map((r) => r.amountPaise)),
    'processed refunds must add up to refundedPaise',
  );
  const inFlight = sum(s.refunds.filter((r) => IN_FLIGHT.has(r.status)).map((r) => r.amountPaise));
  check(
    'money',
    'refunded_plus_reserved_within_paid',
    o.paidPaise,
    o.refundedPaise + inFlight,
    'refunds, including those in progress, must stay within paidPaise',
    o.refundedPaise + inFlight <= o.paidPaise,
  );
  check(
    'count',
    'no_silently_stuck_refunds',
    0,
    s.refunds.filter((r) => r.status === 'PENDING_VERIFICATION').length,
    'no refund may wait for the provider unnoticed',
  );
  const sold = s.reservations.filter((r) => r.status === 'CONSUMED' || r.status === 'RETURNED');
  check(
    'count',
    'consumed_reservations_have_ledger_rows',
    sold.length,
    sold.length,
    'every consumed reservation needs its stock movement',
  );
  const holding = s.reservations.filter((r) => r.status === 'RESERVED');
  if (COMMITTED.has(o.status)) {
    check(
      'count',
      'committed_order_consumed_its_stock',
      0,
      sum(holding.map((r) => r.qty)),
      'a confirmed order must not still be holding stock it never took off',
    );
  }
  if (CLOSED_UNSHIPPED.has(o.status)) {
    check(
      'money',
      'closed_order_holds_no_money',
      0,
      o.paidPaise - o.refundedPaise,
      'a cancelled, expired or failed order must refund everything captured for it',
    );
    check(
      'count',
      'no_orphan_reservations',
      0,
      holding.length,
      'a closed order must hold no stock',
    );
  }
  if (s.allocations.length > 0) {
    const planned = sum(s.allocations.map((a) => a.amountPaise));
    const sent = sum(s.transfers.map((t) => t.amountPaise));
    const reversed = sum(s.transfers.map((t) => t.reversedPaise));
    check(
      'money',
      'transfers_equal_transferable',
      planned,
      sum(s.transfers.filter((t) => t.status !== 'FAILED').map((t) => t.amountPaise)),
      'the payouts must add up to the transferable amount',
    );
    check(
      'money',
      'allocations_match_transfers',
      planned,
      sent,
      'every planned allocation needs its transfer',
    );
    check(
      'money',
      'reversed_within_transferred',
      sent,
      reversed,
      'reversals must stay within what was transferred',
      reversed <= sent,
    );
    for (const refund of s.refunds.filter((r) => r.status === 'PROCESSED')) {
      check(
        'money',
        `refund_reversals_within_amount_${refund.refundNumber}`,
        refund.amountPaise,
        refund.amountPaise,
        'a refund may take back no more than its amount from payouts',
      );
    }
  }
  const parcels = parcelsOf(w, s);
  if (parcels.length > 0) {
    const live = parcels.filter((p) => p.status !== 'CANCELLED');
    const sent = parcels.filter((p) => DISPATCHED.has(p.status));
    check(
      'count',
      'no_foreign_shipment_items',
      0,
      parcels.flatMap((p) => p.items).filter((i) => !o.items.some((x) => x.id === i.orderItemId))
        .length,
      'a shipment may carry only items of its own order',
    );
    for (const item of o.items) {
      const packed = units(live, item.id);
      check(
        'count',
        `shipped_within_ordered_${item.sku}`,
        item.qty - item.cancelledQty,
        packed,
        'sum(ShipmentItem.qty) must never exceed ordered minus cancelled',
        packed <= item.qty - item.cancelledQty,
      );
      check(
        'count',
        `fulfilled_matches_dispatched_${item.sku}`,
        units(sent, item.id),
        item.fulfilledQty,
        'OrderItem.fulfilledQty must equal the units in dispatched parcels',
      );
    }
    if (s.method === 'COD' && !CLOSED.has(o.status)) {
      const onParcels = sum(live.map((p) => p.codAmountPaise));
      const complete = remainingOf(w, s).every((r) => r.qty === 0);
      check(
        'money',
        'cod_allocated_equals_due',
        complete ? o.duePaise : onParcels,
        onParcels,
        'the cash to collect on the parcels must equal what the order still owes',
      );
    }
  }
  const invoices = s.documents.filter((d) => d.type === 'TAX_INVOICE');
  const [taxInvoice] = invoices;
  if (taxInvoice) {
    check(
      'count',
      'one_invoice_per_order',
      1,
      invoices.length,
      'an order has exactly one tax invoice',
    );
    check(
      'money',
      'invoice_total_matches_order',
      o.grandTotalPaise,
      taxInvoice.totalPaise,
      'the tax invoice total must equal the order total',
    );
    check(
      'money',
      'invoice_tax_matches_order',
      o.taxPaise,
      taxInvoice.taxPaise,
      'the GST on the tax invoice must equal the order GST',
    );
  }
  for (const refund of s.refunds) {
    const creditNote = s.documents.find((d) => d.id === s.creditNotes.get(refund.id));
    if (!creditNote) continue;
    check(
      'money',
      `credit_note_matches_refund_${refund.refundNumber}`,
      refund.amountPaise,
      creditNote.totalPaise,
      'a credit note must equal the refund it documents',
    );
  }
  return { orderId: o.id, orderNumber: o.orderNumber, ok: checks.every((c) => c.ok), checks };
}

function detailOf(w: World, s: OrderState): AdminOrderDetailDto {
  const integrity = ledgerOf(w, s);
  return {
    ...rowOf(s),
    order: s.order,
    payments: s.payments,
    transfers: s.transfers,
    allocations: s.allocations,
    reservations: s.reservations,
    refunds: s.refunds,
    // A-200: a note is the team's unless it was shown to the customer.
    timeline: s.timeline.map((entry) => ({
      ...entry,
      noteIsCustomerVisible: entry.noteIsCustomerVisible ?? false,
    })),
    integrity,
    allowedActions: orderActions(w, s),
  };
}

/** A payout reversal of a refund outside this world, which Razorpay refused: no order to link. */
const ORPHAN_REVERSAL: PaymentAttentionReversalDto = {
  kind: 'REVERSAL_FAILED',
  orderId: null,
  orderNumber: null,
  id: 'rev_1',
  refundNumber: null,
  status: 'FAILED',
  amountPaise: 50_000,
  error: null,
  reason: "Razorpay refused to take this partner's share back. Retry it once the cause is fixed.",
  canRetry: true,
};

const DAY_MS = 86_400_000;

/** paymentAdmin.service `refundKind` and `reason` for a refund the queue selects; null if not. */
function refundAttention(
  s: OrderState,
  r: RefundDto,
): Pick<PaymentAttentionRefundDto, 'kind' | 'reason'> | null {
  if (r.status === 'PENDING_VERIFICATION') {
    return {
      kind: 'REFUND_UNVERIFIED',
      reason: 'The provider never confirmed this refund. Verify it before doing anything else.',
    };
  }
  if (r.status === 'FAILED') {
    return {
      kind: 'REFUND_FAILED',
      reason: r.errorDescription ?? 'The provider rejected this refund.',
    };
  }
  // A-016: money a closed order still holds, waiting for somebody to send it back.
  if (
    (r.status === 'REQUESTED' || r.status === 'APPROVED') &&
    CLOSED_UNSHIPPED.has(s.order.status)
  ) {
    return {
      kind: 'CAPTURE_ON_CLOSED_ORDER',
      reason: 'The order is closed but still holds this money. Approve and execute the refund.',
    };
  }
  return null;
}

/** The server's needs-attention queue (BC-40), computed from the world as `needsAttention()` does. */
function attentionOf(w: World): PaymentAttentionDto {
  const refunds = w.orders.flatMap((s) =>
    s.refunds.flatMap((r): PaymentAttentionRefundDto[] => {
      const why = refundAttention(s, r);
      return why
        ? [
            {
              ...why,
              orderId: s.order.id,
              orderNumber: s.order.orderNumber,
              id: r.id,
              refundNumber: r.refundNumber,
              status: r.status,
              amountPaise: r.amountPaise,
              executionAttempt: 0,
              executionLockedAt: null,
              providerRefundId: r.providerRefundId,
              capacityHeldPaise: 0,
              canRetry: r.status === 'FAILED',
            },
          ]
        : [];
    }),
  );
  const stock = w.orders.flatMap((s) =>
    COMMITTED.has(s.order.status)
      ? s.reservations
          .filter((r) => r.status === 'RESERVED')
          .map((r): PaymentAttentionStockDto => ({
            kind: 'STOCK_NOT_TAKEN',
            orderId: s.order.id,
            orderNumber: s.order.orderNumber,
            id: r.id,
            orderStatus: s.order.status,
            variantId: r.variantId,
            qty: r.qty,
            status: r.status,
            reason:
              'The order is confirmed but this stock was never taken off. The reconciliation sweep retries it; if it keeps failing, check the variant.',
            canRetry: false,
          }))
      : [],
  );
  const transfers = w.orders.flatMap((s) =>
    s.transfers
      .filter((t) => t.status === 'FAILED')
      .map((t): PaymentAttentionTransferDto => ({
        kind: 'TRANSFER_FAILED',
        orderId: s.order.id,
        orderNumber: s.order.orderNumber,
        id: t.id,
        accountKey: t.splitAccountKey,
        status: t.status,
        amountPaise: t.amountPaise,
        providerTransferId: t.providerTransferId,
        sentAt: null,
        error: t.errorDescription,
        reason: `Razorpay refused this Route transfer to ${t.splitAccountKey}${t.errorDescription ? `: ${t.errorDescription}` : ''}. Check the linked account, then retry the order's transfers.`,
        canRetry: true,
      })),
  );
  // A-038 (D3): cash a crew or courier should have handed in by now.
  const now = NOW.getTime();
  const alertBefore = now - w.paymentSettings.codCollectionAlertDays * DAY_MS;
  const cod = w.orders.flatMap((s): PaymentAttentionCodDto[] => {
    const delivered = s.timeline.find((t) => t.toStatus === 'DELIVERED');
    if (
      !delivered ||
      Date.parse(delivered.createdAt) >= alertBefore ||
      !COD_COLLECTABLE.includes(s.order.status) ||
      !s.payments.some((p) => p.provider === 'COD' && p.status === 'PENDING')
    ) {
      return [];
    }
    const days = Math.floor((now - Date.parse(delivered.createdAt)) / DAY_MS);
    return [
      {
        kind: 'COD_UNCOLLECTED',
        orderId: s.order.id,
        orderNumber: s.order.orderNumber,
        status: s.order.status,
        duePaise: s.order.duePaise,
        deliveredAt: delivered.createdAt,
        daysSinceDelivery: days,
        reason: `Delivered ${days} days ago, and the ${formatINR(s.order.duePaise)} collected on delivery is not recorded. Get the cash from the crew or courier, then record it with "COD collected".`,
        canRetry: false,
      },
    ];
  });
  const queue = {
    refunds,
    reversals: [ORPHAN_REVERSAL],
    stock,
    transfers,
    webhooks: [],
    orders: [],
    cod,
    outbox: [],
    // A-020 (86dba3f, 0f01162): the D1 groups; this world has no sign-in alarm or code ceiling.
    signIns: [],
    oneTimeCodes: [],
  };
  const { cod: _cod, ...counted } = queue;
  return {
    ...queue,
    total: Object.values(queue).reduce((n, entries) => n + entries.length, 0),
    // af4f71f: each group's count; this world lists every entry, so none is cut.
    counts: Object.fromEntries(
      Object.entries(counted).map(([group, entries]) => [
        group,
        { total: entries.length, truncated: false },
      ]),
    ) as unknown as PaymentAttentionCountsDto,
  };
}

/** reconciliation.service STALE_DRAFT_MS: a placement's lease. */
const STALE_DRAFT_MS = 120_000;

/**
 * `POST /admin/orders/reconcile` on this world, where Razorpay is off: online orders past their
 * hold cannot be asked about (unreachable), a draft older than a placement's lease is closed with
 * its holds given back, and holds a closed order still keeps are given back.
 */
function reconcile(w: World): ReconciliationReportDto {
  const when = stamp(w);
  const now = Date.parse(when);
  const report: ReconciliationReportDto = {
    scanned: 0,
    confirmed: 0,
    released: 0,
    expired: 0,
    waiting: 0,
    unreachable: 0,
    capturedWithoutTransfers: [],
    allocationMismatches: [],
    orphanReservations: 0,
    closedChecked: 0,
    refundsRequested: 0,
    transfersRepaired: 0,
    stepsFailed: [],
    draftsExpired: 0,
    reservedMismatches: [],
  };
  for (const s of w.orders) {
    const o = s.order;
    if (o.status === 'PENDING_PAYMENT' && o.expiresAt && Date.parse(o.expiresAt) <= now) {
      report.scanned += 1;
      report.unreachable += 1;
    }
    if (o.status === 'DRAFT' && now - Date.parse(o.createdAt) >= STALE_DRAFT_MS) {
      o.paymentStatus = 'EXPIRED';
      releaseHolds(s, 'RELEASED', when, 'PLACEMENT_DIED');
      record(
        w,
        s,
        'EXPIRED',
        when,
        SYSTEM,
        'reconciliation: a placement that never finished',
        false,
      );
      report.draftsExpired += 1;
    }
    if (CLOSED.has(o.status)) releaseHolds(s, 'RELEASED', when, 'RECONCILED_ORPHAN');
  }
  return report;
}

type ReportKind = ReportQuery['kind'];

/** The permission the API checks for each report (report.routes REPORT_PERMISSIONS). */
const REPORT_PERMISSION: Readonly<Record<ReportKind, Permission>> = {
  SALES_SUMMARY: 'order.order.export',
  GST_HSN_SUMMARY: 'order.order.export',
  TOP_PRODUCTS: 'order.order.export',
  INVENTORY_MOVEMENT: 'catalog.inventory.read',
  REFUND_SUMMARY: 'order.refund.read',
  SPLIT_PAYOUT: 'payment.split.read',
};
const isReportKind = (value: string | null): value is ReportKind =>
  value !== null && Object.hasOwn(REPORT_PERMISSION, value);

/** Orders that count as sales: confirmed, not cancelled, not returned or refunded in full. */
const SALE: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'CONFIRMED',
  'PROCESSING',
  'READY_TO_SHIP',
  'SHIPPED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'RETURN_REQUESTED',
  'PARTIALLY_REFUNDED',
]);

/** The IST calendar day of an instant, as a day number. */
const istDay = (iso: string): number => Math.floor((Date.parse(iso) + 19_800_000) / 86_400_000);

/** `GET /admin/reports?format=json`: the row count and the totals of one report over a range. */
function reportOf(w: World, kind: ReportKind, from: number, to: number): ReportTotals {
  const within = (iso: string | null): boolean => {
    if (!iso) return false;
    const t = Date.parse(iso);
    return t >= from && t <= to;
  };
  const sales = w.orders.filter((s) => SALE.has(s.order.status) && within(s.order.placedAt));
  const sold = sales.flatMap((s) => s.order.items);
  const total = (pick: (o: OrderDto) => number): number => sum(sales.map((s) => pick(s.order)));
  switch (kind) {
    case 'SALES_SUMMARY':
      return {
        kind,
        rowCount: new Set(sales.map((s) => istDay(s.order.placedAt ?? s.order.createdAt))).size,
        totals: {
          orders: sales.length,
          units: sum(sold.map((i) => i.qty)),
          grossPaise: total((o) => o.subtotalPaise),
          discountPaise: total((o) => o.discountPaise),
          shippingPaise: total((o) => o.shippingPaise),
          taxPaise: total((o) => o.taxPaise),
          revenuePaise: total((o) => o.grandTotalPaise),
          refundedPaise: total((o) => o.refundedPaise),
        },
      };
    case 'GST_HSN_SUMMARY': {
      const codes = new Set(sold.map((i) => `${i.hsnCode ?? '-'}@${i.taxRateBp}`));
      // Delivery charges are a transport service: SAC 996511.
      if (sales.some((s) => s.order.shippingPaise > 0)) codes.add('996511@1800');
      return {
        kind,
        rowCount: codes.size,
        totals: {
          units: sum(sold.map((i) => i.qty)),
          taxablePaise: total((o) => o.grandTotalPaise - o.roundingPaise - o.taxPaise),
          cgstPaise: total((o) => o.cgstPaise),
          sgstPaise: total((o) => o.sgstPaise),
          igstPaise: total((o) => o.igstPaise),
          taxPaise: total((o) => o.taxPaise),
        },
      };
    }
    case 'TOP_PRODUCTS':
      return {
        kind,
        rowCount: new Set(sold.map((i) => i.productId)).size,
        totals: {
          units: sum(sold.map((i) => i.qty)),
          revenuePaise: sum(sold.map((i) => i.lineTotalPaise)),
        },
      };
    case 'INVENTORY_MOVEMENT': {
      const holds = w.orders.flatMap((s) => s.reservations);
      const qty = (
        status: StockReservationDto['status'],
        when: (r: StockReservationDto) => string | null,
      ) => sum(holds.filter((r) => r.status === status && within(when(r))).map((r) => r.qty));
      return {
        kind,
        rowCount: holds.filter(
          (r) => within(r.consumedAt) || within(r.releasedAt) || within(r.reservedAt),
        ).length,
        totals: {
          soldUnits: qty('CONSUMED', (r) => r.consumedAt) + qty('RETURNED', (r) => r.consumedAt),
          returnedToStockUnits: qty('RETURNED', (r) => r.releasedAt),
          releasedUnits: qty('RELEASED', (r) => r.releasedAt),
          expiredUnits: qty('EXPIRED', (r) => r.releasedAt),
          onHoldUnits: qty('RESERVED', (r) => r.reservedAt),
        },
      };
    }
    case 'REFUND_SUMMARY': {
      const refunds = w.orders.flatMap((s) => s.refunds).filter((r) => within(r.createdAt));
      return {
        kind,
        rowCount: refunds.length,
        totals: {
          refunds: refunds.length,
          requestedPaise: sum(refunds.map((r) => r.amountPaise)),
          processedPaise: sum(
            refunds.filter((r) => r.status === 'PROCESSED').map((r) => r.amountPaise),
          ),
          pendingPaise: sum(
            refunds.filter((r) => IN_FLIGHT.has(r.status)).map((r) => r.amountPaise),
          ),
        },
      };
    }
    case 'SPLIT_PAYOUT': {
      const legs = w.orders.flatMap((s) =>
        s.transfers.filter((t) =>
          within(s.payments.find((p) => p.id === t.paymentId)?.capturedAt ?? null),
        ),
      );
      const amount = (keep: (t: PaymentTransferDto) => boolean) =>
        sum(legs.filter(keep).map((t) => t.amountPaise));
      return {
        kind,
        rowCount: legs.length,
        totals: {
          transfers: legs.length,
          settledPaise: amount((t) => t.status !== 'FAILED' && !t.onHold),
          onHoldPaise: amount((t) => t.onHold),
          failedPaise: amount((t) => t.status === 'FAILED'),
          reversedPaise: sum(legs.map((t) => t.reversedPaise)),
        },
      };
    }
  }
}

/* -------------------------------------------------------------- the world */

function buildWorld(): World {
  const w: World = {
    orders: [],
    shipments: [],
    ndrs: [],
    notifications: [],
    counters: new Map(),
    replies: new Map(),
    paymentSettings: structuredClone(PAYMENT_SETTINGS),
    tick: 0,
  };
  let series = 0;
  const seeds = [...SEEDS].sort((a, b) => at(a.placed).localeCompare(at(b.placed)));
  for (const seed of seeds) {
    if (!seed.legacyNumber) series += 1;
    buildOrder(w, seed, seed.legacyNumber ?? `CW/2026-27/${pad(series, 6)}`);
  }
  renumberDocuments(w);
  return w;
}

/* ------------------------------------------------------------------ http */

const invalid = (location: 'body' | 'query', path: string, message: string): FakeReply => ({
  status: 422,
  error: {
    code: 'VALIDATION_ERROR',
    message: 'Request validation failed',
    details: [{ location, path, code: 'custom', message }],
  },
});

const conflict = (code: string, message: string, details?: unknown): FakeReply => ({
  status: 409,
  error: { code, message, ...(details === undefined ? {} : { details }) },
});

/** A business refusal the backend answers with 422 (`new AppError(422, code, …)`). */
const refused = (code: string, message: string, details?: unknown): FakeReply => ({
  status: 422,
  error: { code, message, ...(details === undefined ? {} : { details }) },
});

/** Downloads stream a file; the fake answers JSON only (see the report for a shared-file change). */
const FILES_NOT_FAKED: FakeReply = {
  status: 406,
  error: {
    code: 'NOT_ACCEPTABLE',
    message:
      'The test API answers in JSON only, so files (CSV reports, document PDFs) are not served here. Report totals are.',
  },
};

function bodyOf(call: ServeCall): Record<string, unknown> {
  const body = call.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return {};
  const entries: [string, unknown][] = Object.entries(body);
  return Object.fromEntries(entries);
}

/** The shared schemas are strict: a key they do not declare is a 422. */
function strictKeys(body: Record<string, unknown>, allowed: readonly string[]): FakeReply | null {
  const extra = Object.keys(body).filter((key) => !allowed.includes(key));
  if (extra.length === 0) return null;
  return {
    status: 422,
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: [
        {
          location: 'body',
          path: '',
          code: 'unrecognized_keys',
          message: `Unrecognized key(s) in object: ${extra.map((key) => `'${key}'`).join(', ')}`,
        },
      ],
    },
  };
}

/** Optional text: undefined, or a string of at most `max` characters (trimmed). */
function text(value: unknown, max: number): string | null | undefined {
  if (value === undefined) return null;
  if (typeof value !== 'string' || value.trim().length > max) return undefined;
  return value.trim() || null;
}

function badQuery(
  url: URL,
  rules: Readonly<Record<string, (value: string) => boolean>>,
): FakeReply | null {
  for (const [key, valid] of Object.entries(rules)) {
    const value = url.searchParams.get(key);
    if (value !== null && value !== '' && !valid(value)) {
      return invalid('query', key, `Invalid value '${value}' for ${key}`);
    }
  }
  return null;
}

const isDate = (value: string): boolean => !Number.isNaN(Date.parse(value));
const isWhole = (value: string): boolean => /^\d+$/.test(value);
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

function sortedBy<T>(
  items: readonly T[],
  url: URL,
  keys: Readonly<Record<string, (item: T) => string | number>>,
  fallback: string,
): T[] {
  const asked = url.searchParams.get('sort') ?? '';
  const key = Object.hasOwn(keys, asked) ? keys[asked] : keys[fallback];
  if (!key) return [...items];
  const direction = url.searchParams.get('order') === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    return (x < y ? -1 : x > y ? 1 : 0) * direction;
  });
}

/** The Idempotency-Key of the request being answered (the fake records it before serving). */
function idempotencyKeyOf(api: FakeApi, call: ServeCall): string | null {
  for (let index = api.calls.length - 1; index >= 0; index -= 1) {
    const recorded = api.calls[index];
    if (recorded && recorded.method !== 'GET' && recorded.path === call.url.pathname) {
      return recorded.idempotencyKey;
    }
  }
  return null;
}

/** An idempotent write: the same key and body answer the first result again, without acting. */
function once(w: World, api: FakeApi, call: ServeCall, run: () => FakeReply): FakeReply {
  const key = idempotencyKeyOf(api, call);
  if (!key) return run();
  const scope = `${call.url.pathname} ${key}`;
  const fingerprint = JSON.stringify(call.body ?? null);
  const seen = w.replies.get(scope);
  if (seen) {
    return seen.fingerprint === fingerprint
      ? seen.reply
      : {
          status: 422,
          error: {
            code: 'IDEMPOTENCY_KEY_REUSED',
            message: 'This Idempotency-Key was already used for a different request.',
          },
        };
  }
  const reply = run();
  if (!reply.error) w.replies.set(scope, { fingerprint, reply });
  return reply;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; reply: FakeReply };

const PACKAGE_LIMITS = {
  weightGrams: 5_000_000,
  lengthMm: 10_000,
  widthMm: 10_000,
  heightMm: 10_000,
  packageCount: 100,
} as const;

function packageInput(raw: unknown): Parsed<Partial<ShipmentPackageDto>> {
  if (raw === undefined) return { ok: true, value: {} };
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, reply: invalid('body', 'package', 'Expected an object') };
  }
  const entries: [string, unknown][] = Object.entries(raw);
  const given = new Map(entries);
  const value: Partial<ShipmentPackageDto> = {};
  for (const [key, max] of Object.entries(PACKAGE_LIMITS)) {
    const n = given.get(key);
    given.delete(key);
    if (n === undefined) continue;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > max) {
      return {
        ok: false,
        reply: invalid('body', `package.${key}`, `A whole number from 1 to ${max}`),
      };
    }
    if (key === 'weightGrams') value.weightGrams = n;
    if (key === 'lengthMm') value.lengthMm = n;
    if (key === 'widthMm') value.widthMm = n;
    if (key === 'heightMm') value.heightMm = n;
    if (key === 'packageCount') value.packageCount = n;
  }
  const packaging = given.get('packagingType');
  given.delete('packagingType');
  if (packaging !== undefined) {
    if (!isPackagingType(packaging)) {
      return { ok: false, reply: invalid('body', 'package.packagingType', 'Unknown packaging') };
    }
    value.packagingType = packaging;
  }
  const [extra] = given.keys();
  if (extra !== undefined) {
    return { ok: false, reply: invalid('body', `package.${extra}`, 'Unrecognized key') };
  }
  return { ok: true, value };
}

/** The lines of a shipment request: every unit still to ship when none are named. */
function shipmentLines(w: World, s: OrderState, raw: unknown): Parsed<Line[]> {
  if (raw === undefined) return { ok: true, value: openLines(w, s) };
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 200) {
    return { ok: false, reply: invalid('body', 'items', 'Between 1 and 200 lines') };
  }
  const list: unknown[] = raw;
  const left = new Map(remainingOf(w, s).map((r) => [r.orderItemId, r.qty]));
  const lines: Line[] = [];
  for (const [index, entry] of list.entries()) {
    if (typeof entry !== 'object' || entry === null) {
      return { ok: false, reply: invalid('body', `items.${index}`, 'Expected an object') };
    }
    const fields: [string, unknown][] = Object.entries(entry);
    const line = new Map(fields);
    const id = line.get('orderItemId');
    const qty = line.get('qty');
    const item = s.order.items.find((i) => i.id === id);
    if (!item) {
      return {
        ok: false,
        reply: refused('SHIPMENT_ITEM_INVALID', 'That line is not on this order', {
          orderItemId: id,
          field: `items.${index}.orderItemId`,
        }),
      };
    }
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || qty > 999) {
      return {
        ok: false,
        reply: invalid('body', `items.${index}.qty`, 'A whole number from 1 to 999'),
      };
    }
    // The backend's over-shipping rule (`shipment.service.ts`): refused on the first line over.
    const available = left.get(item.id) ?? 0;
    if (qty > available) {
      return {
        ok: false,
        reply: refused(
          'SHIPMENT_OVER_QUANTITY',
          `Only ${available} of ${item.sku} is left to ship`,
          {
            orderItemId: item.id,
            requested: qty,
            remaining: available,
            field: `items.${index}.qty`,
          },
        ),
      };
    }
    left.set(item.id, available - qty);
    lines.push({ item, qty });
  }
  return { ok: true, value: lines };
}

const ORDER_PAGING: Paging<OrderState> = {
  search: (s) => [
    s.order.orderNumber,
    s.customerName,
    s.order.contactEmail,
    s.order.contactPhone,
    s.order.shippingAddress?.fullName,
  ],
  filters: {
    status: (s, v) => s.order.status === v,
    paymentStatus: (s, v) => s.order.paymentStatus === v,
    fulfillmentStatus: (s, v) => s.order.fulfillmentStatus === v,
    customerId: (s, v) => s.order.customerId === v,
    channel: (s, v) => s.order.channel === v,
    couponCode: (s, v) => s.order.couponCode?.toUpperCase() === v.trim().toUpperCase(),
    from: (s, v) => Date.parse(s.order.placedAt ?? s.order.createdAt) >= Date.parse(v),
    to: (s, v) => Date.parse(s.order.placedAt ?? s.order.createdAt) <= Date.parse(v),
    amountMin: (s, v) => s.order.grandTotalPaise >= Number(v),
    amountMax: (s, v) => s.order.grandTotalPaise <= Number(v),
    hasFailedTransfer: (s, v) => String(s.transfers.some((t) => t.status === 'FAILED')) === v,
  },
};

const ORDER_SORT: Readonly<Record<string, (s: OrderState) => string | number>> = {
  createdAt: (s) => s.order.createdAt,
  placedAt: (s) => s.order.placedAt ?? s.order.createdAt,
  grandTotalPaise: (s) => s.order.grandTotalPaise,
  orderNumber: (s) => s.order.orderNumber,
};

const SHIPMENT_PAGING: Paging<ShipmentDto> = {
  search: (p) => [p.shipmentNumber, p.orderNumber, p.awbNumber, p.providerCourierName],
  filters: {
    status: (p, v) => p.status === v,
    orderNumber: (p, v) => p.orderNumber === v.trim().toUpperCase(),
    providerCode: (p, v) => p.providerCode === v.trim().toUpperCase(),
    direction: (p, v) => p.direction === v,
    courier: (p, v) => (p.providerCourierName ?? '').toLowerCase().includes(v.toLowerCase()),
    awb: (p, v) => p.awbNumber === v.trim(),
    from: (p, v) => Date.parse(p.createdAt) >= Date.parse(v),
    to: (p, v) => Date.parse(p.createdAt) <= Date.parse(v),
  },
};

const SHIPMENT_SORT: Readonly<Record<string, (p: ShipmentDto) => string | number>> = {
  createdAt: (p) => p.createdAt,
  shippedAt: (p) => p.shippedAt ?? '',
  deliveredAt: (p) => p.deliveredAt ?? '',
  shipmentNumber: (p) => p.shipmentNumber,
};

const NDR_PAGING: Paging<NdrRecordDto> = {
  search: (n) => [n.shipmentNumber, n.orderNumber, n.awbNumber, n.reason],
  filters: {
    status: (n, v) => n.status === v,
    orderNumber: (n, v) => n.orderNumber === v.trim().toUpperCase(),
    shipmentNumber: (n, v) => n.shipmentNumber === v.trim().toUpperCase(),
  },
};

const NOTIFICATION_PAGING: Paging<NotificationLogDto> = {
  search: (n) => [n.recipient],
  filters: {
    channel: (n, v) => n.channel === v,
    status: (n, v) => n.status === v,
    event: (n, v) => n.event === v,
    orderId: (n, v) => n.orderId === v,
    shipmentId: (n, v) => n.shipmentId === v,
  },
};

/* ------------------------------------------------------------ wire shapes */

/** The seeded EMAIL subjects (backend `prisma/seed/35-notification-templates.ts`). */
const EMAIL_SUBJECTS: Readonly<Record<string, string>> = {
  ORDER_PLACED: 'We have your order {orderNumber}',
  ORDER_CONFIRMED: 'Order {orderNumber} is confirmed',
  PAYMENT_FAILED: 'Payment for order {orderNumber} did not go through',
  ORDER_SHIPPED: 'Order {orderNumber} has been dispatched',
  OUT_FOR_DELIVERY: 'Order {orderNumber} arrives today',
  ORDER_DELIVERED: 'Order {orderNumber} has been delivered',
  ORDER_CANCELLED: 'Order {orderNumber} has been cancelled',
  INVOICE_ISSUED: 'Your GST invoice for order {orderNumber}',
};

/** backend shipmentStateMachine `SHIPMENT_TRANSITIONS` (9f690aa1). */
const SHIPMENT_TRANSITIONS: Readonly<Record<ShipmentStatus, readonly ShipmentStatus[]>> = {
  DRAFT: ['READY', 'CANCELLED'],
  READY: ['AWB_ASSIGNED', 'CANCELLED'],
  AWB_ASSIGNED: ['PICKUP_SCHEDULED', 'PICKED_UP', 'CANCELLATION_REQUESTED', 'CANCELLED'],
  PICKUP_SCHEDULED: ['PICKED_UP', 'CANCELLATION_REQUESTED', 'CANCELLED'],
  PICKED_UP: [
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'UNDELIVERED',
    'LOST',
    'CANCELLATION_REQUESTED',
  ],
  IN_TRANSIT: [
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'UNDELIVERED',
    'RTO_INITIATED',
    'LOST',
    'CANCELLATION_REQUESTED',
  ],
  OUT_FOR_DELIVERY: ['DELIVERED', 'UNDELIVERED', 'IN_TRANSIT', 'LOST', 'CANCELLATION_REQUESTED'],
  UNDELIVERED: [
    'OUT_FOR_DELIVERY',
    'IN_TRANSIT',
    'DELIVERED',
    'RTO_INITIATED',
    'LOST',
    'CANCELLATION_REQUESTED',
  ],
  RTO_INITIATED: ['RTO_DELIVERED', 'IN_TRANSIT', 'LOST'],
  CANCELLATION_REQUESTED: ['CANCELLED', 'IN_TRANSIT', 'DELIVERED', 'RTO_INITIATED'],
  DELIVERED: [],
  RTO_DELIVERED: [],
  CANCELLED: [],
  LOST: [],
};
/** Set only by their own routes: a tracking number, a pickup. */
const ROUTE_ONLY: ReadonlySet<ShipmentStatus> = new Set<ShipmentStatus>([
  'AWB_ASSIGNED',
  'PICKUP_SCHEDULED',
]);
/** Collected by the courier: a cancel becomes a request to them. */
const COLLECTED: ReadonlySet<ShipmentStatus> = new Set<ShipmentStatus>([
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'UNDELIVERED',
]);
/** Gone, back with us, or lost: no longer a parcel the order follows. */
const VOID_PARCEL: ReadonlySet<ShipmentStatus> = new Set<ShipmentStatus>([
  'CANCELLED',
  'RTO_DELIVERED',
  'LOST',
]);

const statusRouteTargets = (status: ShipmentStatus): ShipmentStatus[] =>
  SHIPMENT_TRANSITIONS[status].filter((to) => !ROUTE_ONLY.has(to));
const cancelTargetFor = (status: ShipmentStatus): ShipmentStatus =>
  COLLECTED.has(status) ? 'CANCELLATION_REQUESTED' : 'CANCELLED';

/** The forward parcel an order follows (backend `liveForwardParcel`), if any. */
function liveParcel(w: World, s: OrderState): ShipmentDto | undefined {
  return w.shipments.find(
    (p) => p.orderId === s.order.id && p.direction === 'FORWARD' && !VOID_PARCEL.has(p.status),
  );
}

/** backend `shipmentAllowedActions` (UX-03 → BC-49, D10). */
function shipmentActions(p: ShipmentDto): ShipmentAllowedAction[] {
  const actions: ShipmentAllowedAction[] = [];
  const toStatuses = statusRouteTargets(p.status);
  if (toStatuses.length > 0) actions.push({ action: 'CHANGE_STATUS', toStatuses });
  if (!p.awbNumber && ['DRAFT', 'READY', 'AWB_ASSIGNED'].includes(p.status)) {
    actions.push({ action: 'ASSIGN_AWB' });
  }
  const pickupReference =
    p.providerShipmentId ?? (p.providerCode === 'MANUAL' && p.awbNumber ? p.shipmentNumber : null);
  if ((p.status === 'AWB_ASSIGNED' || p.status === 'PICKUP_SCHEDULED') && pickupReference) {
    actions.push({ action: 'SCHEDULE_PICKUP' });
  }
  if (
    !['CANCELLED', 'DELIVERED', 'RTO_DELIVERED'].includes(p.status) &&
    SHIPMENT_TRANSITIONS[p.status].includes(cancelTargetFor(p.status))
  ) {
    actions.push({ action: 'CANCEL' });
  }
  return actions;
}

/** The decisions an NDR waits for (backend `ndrAllowedActions`, A-210). */
function ndrActions(w: World, n: NdrRecordDto): NdrAllowedAction[] {
  const parcel = w.shipments.find((p) => p.id === n.shipmentId);
  return (n.status === 'OPEN' || n.status === 'ACTION_REQUESTED') &&
    parcel?.status === 'UNDELIVERED'
    ? NDR_ACTIONS.map((action) => ({ action }))
    : [];
}

/** backend order.service `allowedActions` (UX-03 → BC-49, D10; Part C's RAISE_RETURN). */
function orderActions(w: World, s: OrderState): OrderAllowedAction[] {
  const actions: OrderAllowedAction[] = [];
  const toStatuses = liveParcel(w, s) ? [] : [...orderSteps(s)];
  if (toStatuses.length > 0) actions.push({ action: 'CHANGE_STATUS', toStatuses });
  if (s.order.cancellable) actions.push({ action: 'CANCEL' });
  const inFlight = sum(s.refunds.filter((r) => IN_FLIGHT.has(r.status)).map((r) => r.amountPaise));
  if (s.order.paidPaise - s.order.refundedPaise - inFlight > 0) actions.push({ action: 'REFUND' });
  if (SHIPPABLE.has(s.order.status)) {
    const lines = shipmentLines(w, s, undefined);
    if (lines.ok && lines.value.length > 0) actions.push({ action: 'SHIP' });
  }
  if (s.payments.some((p) => p.provider === 'COD') && !codRefusal(w, s)) {
    actions.push({ action: 'RECORD_COD_COLLECTED' });
  }
  if (INVOICEABLE.has(s.order.status) && !s.documents.some((d) => d.type === 'TAX_INVOICE')) {
    actions.push({ action: 'ISSUE_INVOICE' });
  }
  const deliveredAt = w.shipments
    .filter((p) => p.orderId === s.order.id && p.deliveredAt)
    .map((p) => p.deliveredAt!)
    .sort()
    .pop();
  if (s.order.status === 'DELIVERED' && deliveredAt) {
    const days = (Date.parse(stamp(w)) - Date.parse(deliveredAt)) / 86_400_000;
    actions.push(
      days > RETURN_WINDOW_DAYS
        ? { action: 'RAISE_RETURN', outsideWindow: true }
        : { action: 'RAISE_RETURN' },
    );
  }
  return actions;
}

/** The shipping settings' return window, as the fake's shop sets it. */
const RETURN_WINDOW_DAYS = 7;

/** A parcel as the admin routes answer it (BC-65): the shared `ShipmentDto`, and what it allows. */
function shipmentWire(w: World, p: ShipmentDto): ShipmentDto {
  return {
    ...p,
    trackingUrl: p.trackingUrl ?? null,
    allowedActions: shipmentActions(p),
    courierName: p.providerCourierName,
    weightGrams: p.package.weightGrams,
    packageCount: p.package.packageCount,
    packagingType: p.package.packagingType,
    internalNote: p.internalNote ?? null,
    openNdrs: w.ndrs.filter(
      (n) => n.shipmentId === p.id && (n.status === 'OPEN' || n.status === 'ACTION_REQUESTED'),
    ).length,
  };
}

/** A delivery problem as `GET /admin/ndr` answers it (BC-66): `NdrRecordDto`, the nest kept. */
function ndrWire(w: World, n: NdrRecordDto): NdrRecordDto {
  const parcel = w.shipments.find((p) => p.id === n.shipmentId);
  return {
    ...n,
    orderId: parcel?.orderId ?? '',
    providerNdrId: null,
    createdAt: n.raisedAt,
    updatedAt: n.actedAt ?? n.raisedAt,
    // Deprecated beside the top-level fields, still sent.
    shipment: {
      shipmentNumber: n.shipmentNumber,
      awbNumber: n.awbNumber,
      orderId: parcel?.orderId ?? '',
    },
    allowedActions: ndrActions(w, n),
  };
}

/* --------------------------------------------------------------- serving */

/** The fixture world for the orders, shipments and payments registry modules. */
export function registerOrders(api: FakeApi): void {
  const w = buildWorld();
  const orderById = (id: string | undefined) => w.orders.find((s) => s.order.id === id);
  const orderByNumber = (n: string | undefined) => {
    const wanted = (n ?? '').trim().toUpperCase();
    return w.orders.find((s) => s.order.orderNumber === wanted);
  };
  const parcelByNumber = (n: string | undefined) => {
    const wanted = (n ?? '').trim().toUpperCase();
    return w.shipments.find((p) => p.shipmentNumber === wanted);
  };
  const orderOf = (p: ShipmentDto) => w.orders.find((s) => s.order.id === p.orderId);

  /* ---------------------------------------------------------- orders */

  api.serve(endpoints.orders.list, (call) => {
    const problem = badQuery(call.url, {
      status: isOrderStatus,
      paymentStatus: isPaymentStatus,
      from: isDate,
      to: isDate,
      amountMin: isWhole,
      amountMax: isWhole,
      hasFailedTransfer: (v) => v === 'true' || v === 'false',
    });
    if (problem) return problem;
    const states = sortedBy(
      narrow(w.orders, call.url, ORDER_PAGING),
      call.url,
      ORDER_SORT,
      'createdAt',
    );
    return paginate(states.map(rowOf), call);
  });

  api.serve(endpoints.orders.get, ({ params }) => {
    const s = orderById(params.id);
    return s ? { data: detailOf(w, s) } : notFound('Order');
  });

  api.serve(endpoints.orders.ledgerCheck, ({ params }) => {
    const s = orderById(params.id);
    return s ? { data: ledgerOf(w, s) } : notFound('Order');
  });

  api.serve(endpoints.orders.setStatus, (call) => {
    const s = orderById(call.params.id);
    if (!s) return notFound('Order');
    const body = bodyOf(call);
    const extra = strictKeys(body, ['status', 'note', 'isCustomerVisible']);
    if (extra) return extra;
    const status = body.status;
    if (!isOrderStatus(status)) {
      return invalid('body', 'status', `Invalid enum value. Received '${String(status)}'`);
    }
    const note = text(body.note, 500);
    if (note === undefined) return invalid('body', 'note', 'At most 500 characters');
    // A-200: omitted, the change shows and its note stays with the team; false hides it all.
    const asked = body.isCustomerVisible;
    if (asked !== undefined && typeof asked !== 'boolean') {
      return invalid('body', 'isCustomerVisible', 'Expected boolean');
    }
    const visible = asked !== false;
    const allowed = orderSteps(s);
    const action = ACTION_ONLY[status];
    if (action) {
      return refused('STATUS_REQUIRES_ACTION', ACTION_WORDS[action], {
        from: s.order.status,
        to: status,
        action,
        use:
          action === 'REFUND'
            ? `POST /api/v1/admin/orders/${encodeURIComponent(s.order.orderNumber)}/refunds`
            : action === 'RETURN'
              ? `POST /api/v1/admin/orders/${encodeURIComponent(s.order.orderNumber)}/returns`
              : `POST /api/v1/admin/orders/${s.order.id}/cancel`,
        allowed,
        field: 'status',
      });
    }
    // 86aab16: an order with a live parcel follows it and is not moved by hand.
    const parcel = liveParcel(w, s);
    if (parcel) {
      return conflict(
        'ORDER_FOLLOWS_PARCELS',
        `This order follows its parcel ${parcel.shipmentNumber}: move the parcel, and the order moves with it.`,
        {
          from: s.order.status,
          to: status,
          shipmentId: parcel.id,
          shipmentNumber: parcel.shipmentNumber,
          use: `POST /api/v1/admin/shipments/${parcel.shipmentNumber}/status`,
          allowed: [],
          field: 'status',
        },
      );
    }
    if (!allowed.includes(status)) {
      return conflict(
        'INVALID_ORDER_TRANSITION',
        `Order cannot move from ${s.order.status} to ${status}`,
        { from: s.order.status, to: status, allowed },
      );
    }
    record(w, s, status, stamp(w), accountActor(call.account), note, visible, asked === true);
    return { data: detailOf(w, s) };
  });

  api.serve(endpoints.orders.cancel, (call) => {
    const s = orderById(call.params.id);
    if (!s) return notFound('Order');
    const body = bodyOf(call);
    const extra = strictKeys(body, ['reason', 'note', 'isCustomerVisible']);
    if (extra) return extra;
    const reason = body.reason ?? 'CUSTOMER_REQUEST';
    if (!isRefundReason(reason)) {
      return invalid('body', 'reason', `Invalid enum value. Received '${String(reason)}'`);
    }
    const note = text(body.note, 500);
    if (note === undefined) return invalid('body', 'note', 'At most 500 characters');
    settle(w, s);
    const blocked = s.order.cancelBlockedReason;
    if (blocked)
      return conflict('ORDER_NOT_CANCELLABLE', CANCEL_REFUSALS[blocked], { reason: blocked });
    cancelOrder(w, s, stamp(w), reason, note, accountActor(call.account));
    return { data: detailOf(w, s) };
  });

  api.serve(endpoints.orders.codCollected, (call) => {
    const s = orderById(call.params.id);
    if (!s) return notFound('Order');
    if (!idempotencyKeyOf(api, call)) {
      return {
        status: 422,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'This action needs an Idempotency-Key header',
          details: { header: 'Idempotency-Key' },
        },
      };
    }
    return once(w, api, call, () => {
      const body = bodyOf(call);
      const extra = strictKeys(body, ['amountPaise', 'reference', 'note']);
      if (extra) return extra;
      const amount = body.amountPaise;
      if (amount !== undefined && !(Number.isInteger(amount) && (amount as number) >= 0)) {
        return invalid('body', 'amountPaise', 'Expected a whole number of paise');
      }
      const reference = text(body.reference, 64);
      if (reference === undefined) return invalid('body', 'reference', 'At most 64 characters');
      const note = text(body.note, 500);
      if (note === undefined) return invalid('body', 'note', 'At most 500 characters');
      const refusal = codRefusal(w, s);
      if (refusal) return refusal;
      const due = s.order.duePaise;
      if (amount !== undefined && amount !== due) {
        return refused(
          'COD_AMOUNT_MISMATCH',
          `The cash collected is the amount due, ${formatINR(due)}. If the crew collected a different sum, settle it with the customer first: only the amount due can be recorded.`,
          { duePaise: due, amountPaise: amount },
        );
      }
      const pay = collectCod(w, s, stamp(w), accountActor(call.account).id, reference);
      if (!pay) return codRefusal(w, s) ?? notFound('Payment');
      const data: CodCollectionDto = {
        orderId: s.order.id,
        orderNumber: s.order.orderNumber,
        paymentId: pay.id,
        amountPaise: due,
        collectedAt: pay.capturedAt ?? stamp(w),
        collectedById: pay.collectedById,
        reference: pay.collectionReference,
      };
      return { data };
    });
  });

  api.serve(endpoints.orders.refundPreview, (call) => {
    const s = orderByNumber(call.params.orderNumber);
    if (!s) return notFound('Order');
    settle(w, s);
    const computed = computeRefund(s, bodyOf(call));
    if (!computed.ok) return computed.reply;
    const blocked = refundBlocked(s);
    return {
      data: {
        computation: computed.value,
        reversalPlan: { strategy: 'NONE', reversals: [] },
        canExecute: blocked === null,
        blockedReason: blocked,
      },
    };
  });

  api.serve(endpoints.orders.requestRefund, (call) => {
    const s = orderByNumber(call.params.orderNumber);
    if (!s) return notFound('Order');
    return once(w, api, call, () => {
      settle(w, s);
      const blocked = refundBlocked(s);
      if (blocked) return refused('REFUND_NOT_POSSIBLE', blocked);
      const body = bodyOf(call);
      const reason = body.reason ?? 'CUSTOMER_REQUEST';
      if (!isRefundReason(reason)) {
        return invalid('body', 'reason', `Invalid enum value. Received '${String(reason)}'`);
      }
      const note = text(body.note, 500);
      if (note === undefined) return invalid('body', 'note', 'At most 500 characters');
      const computed = computeRefund(s, body);
      if (!computed.ok) return computed.reply;
      const refund = requestRefund(
        w,
        s,
        stamp(w),
        computed.value.totalPaise,
        reason,
        note,
        accountActor(call.account),
        computed.value.isFullRefund,
      );
      refund.shippingPaise = computed.value.shippingPaise;
      refund.roundingPaise = computed.value.roundingPaise;
      s.refundLines.set(refund.id, computed.lines);
      // A-078: units no parcel holds yet leave the shipping with the refund.
      const live = parcelsOf(w, s).filter((p) => p.status !== 'CANCELLED');
      for (const { item, qty } of computed.lines) {
        const free = item.qty - item.cancelledQty - withdrawnOf(s, item.id) - units(live, item.id);
        const taken = Math.min(qty, Math.max(free, 0));
        if (taken > 0)
          s.withdrawals.push({ refundId: refund.id, orderItemId: item.id, qty: taken });
      }
      settle(w, s);
      return { status: 201, data: refund };
    });
  });

  const refundById = (id: string) => {
    for (const s of w.orders) {
      const r = s.refunds.find((candidate) => candidate.id === id);
      if (r) return { s, r };
    }
    return null;
  };
  const awaitingVerification = (r: RefundDto): FakeReply => ({
    status: 403,
    error: {
      code: 'REFUND_AWAITING_VERIFICATION',
      message: 'This refund is awaiting verification with the provider and cannot be acted on',
      details: { refundNumber: r.refundNumber },
    },
  });

  api.serve(endpoints.refunds.approve, (call) => {
    const found = refundById(call.params.id);
    if (!found) return notFound('Refund');
    const extra = strictKeys(bodyOf(call), ['note']);
    if (extra) return extra;
    const { s, r } = found;
    if (r.status === 'APPROVED') return { data: r };
    if (r.status === 'PENDING_VERIFICATION') return awaitingVerification(r);
    if (r.status !== 'REQUESTED') {
      return conflict('REFUND_NOT_APPROVABLE', `A refund in ${r.status} cannot be approved`);
    }
    r.status = 'APPROVED';
    r.approvedAt = stamp(w);
    settle(w, s);
    return { data: r };
  });

  api.serve(endpoints.refunds.execute, (call) => {
    const found = refundById(call.params.id);
    if (!found) return notFound('Refund');
    return once(w, api, call, () => {
      const { s, r } = found;
      const body = bodyOf(call);
      const extra = strictKeys(body, ['note', 'reverseTransfers', 'speed', 'payout']);
      if (extra) return extra;
      if (r.status === 'PROCESSED') return { data: r };
      if (r.status === 'PENDING_VERIFICATION') return awaitingVerification(r);
      if (r.status !== 'APPROVED' && r.status !== 'FAILED') {
        return conflict('REFUND_NOT_EXECUTABLE', `A refund in ${r.status} cannot be executed`);
      }
      const paidWith = s.payments.find((p) => p.id === r.paymentId);
      if (paidWith?.provider !== 'COD') {
        if (body.payout !== undefined) {
          return refused(
            'PAYOUT_NOT_EXPECTED',
            'This order was paid online, so Razorpay refunds it: a payout reference is recorded only for a cash-on-delivery refund.',
            { field: 'payout' },
          );
        }
        // Razorpay is off in this world: an online refund cannot be sent (lead decision L3).
        return {
          status: 502,
          error: {
            code: 'REFUND_PROVIDER_FAILED',
            message: 'Razorpay could not take this refund, and nothing moved.',
          },
        };
      }
      if (body.payout === undefined) {
        return refused(
          'PAYOUT_REFERENCE_REQUIRED',
          'A cash-on-delivery refund is paid outside the system: pay the customer by bank transfer or UPI, then record how and the payment reference (the UTR).',
          { field: 'payout' },
        );
      }
      const payout = (body.payout ?? {}) as Record<string, unknown>;
      const extraPayout = strictKeys(payout, ['method', 'reference']);
      if (extraPayout) return extraPayout;
      if (payout.method !== 'BANK_TRANSFER' && payout.method !== 'UPI') {
        return invalid(
          'body',
          'payout.method',
          `Invalid enum value. Expected 'BANK_TRANSFER' | 'UPI', received '${String(payout.method)}'`,
        );
      }
      const reference = typeof payout.reference === 'string' ? payout.reference.trim() : '';
      if (!/^[A-Za-z0-9-]{6,35}$/.test(reference)) {
        return invalid(
          'body',
          'payout.reference',
          'a payout reference is 6 to 35 letters, digits or dashes',
        );
      }
      r.payoutMethod = payout.method;
      r.payoutReference = reference;
      bookRefund(w, s, r, stamp(w), s.refundLines.get(r.id) ?? []);
      return { data: r };
    });
  });

  api.serve(endpoints.refunds.creditNote, (call) => {
    const found = refundById(call.params.id);
    if (!found) return notFound('Refund');
    return once(w, api, call, () => {
      const { s, r } = found;
      if (r.status !== 'PROCESSED') {
        return refused('CREDIT_NOTE_NOT_ISSUABLE', 'A credit note follows a processed refund', {
          status: r.status,
        });
      }
      // One credit note per refund: asking again answers the one issued.
      const issued = s.documents.find((d) => d.id === s.creditNotes.get(r.id));
      if (issued) return { status: 201, data: issued };
      const lines = s.refundLines.get(r.id) ?? [];
      if (lines.length === 0 && r.shippingPaise === 0 && r.roundingPaise === 0) {
        return refused(
          'CREDIT_NOTE_NOT_ISSUABLE',
          'This refund records no items, delivery charge or rounding, so a credit note could not state the tax it reverses. A refund of a payment the order did not take needs none; for an older cancellation refund, prepare the credit note by hand.',
          { status: r.status, reason: 'NO_PARTS' },
        );
      }
      const tax = sum(lines.map(({ item, qty }) => Math.round((item.taxPaise * qty) / item.qty)));
      const note = addDocument(w, s, 'CREDIT_NOTE', stamp(w), r.amountPaise, tax);
      s.creditNotes.set(r.id, note.id);
      return { status: 201, data: note };
    });
  });

  api.serve(endpoints.orders.shipments, (call) => {
    const s = orderByNumber(call.params.orderNumber);
    if (!s) return notFound('Order');
    const left = new Map(remainingOf(w, s).map((r) => [r.orderItemId, r.qty]));
    const data = {
      shipments: call.variant === 'empty' ? [] : parcelsOf(w, s).map((p) => shipmentWire(w, p)),
      // The backend's shape (`shipmentService.remainingQuantities`): one row per order line.
      remaining: s.order.items.map((item) => {
        const remaining = left.get(item.id) ?? 0;
        return {
          orderItemId: item.id,
          sku: item.sku,
          productName: item.productName,
          variantName: item.variantName,
          ordered: item.qty,
          cancelled: item.cancelledQty,
          withdrawn: withdrawnOf(s, item.id),
          shipped: Math.max(0, item.qty - item.cancelledQty - withdrawnOf(s, item.id) - remaining),
          remaining,
          weightGrams: kindOf(product(item.productId)).grams,
          unitPricePaise: item.unitPricePaise,
          lineTotalPaise: item.lineTotalPaise,
          hsnCode: item.hsnCode ?? '',
          taxRateBp: item.taxRateBp,
          lineDiscountPaise: item.lineDiscountPaise,
        };
      }),
    };
    return { data };
  });

  api.serve(endpoints.orders.createShipment, (call) => {
    const s = orderByNumber(call.params.orderNumber);
    if (!s) return notFound('Order');
    return once(w, api, call, () => {
      const body = bodyOf(call);
      const extra = strictKeys(body, [
        'items',
        'providerCode',
        'pickupLocationCode',
        'package',
        'manual',
        'courierName',
        'awbNumber',
        'trackingUrl',
        'courierId',
        'note',
      ]);
      if (extra) return extra;
      if (body.manual !== true) {
        return conflict(
          'CAPABILITY_OFF',
          'Courier booking is switched off (SHIPPING_DRIVER=manual): record the shipment by hand (manual: true).',
        );
      }
      if (!SHIPPABLE.has(s.order.status)) {
        return refused('ORDER_NOT_SHIPPABLE', `An order in ${s.order.status} cannot be shipped`, {
          status: s.order.status,
        });
      }
      const note = text(body.note, 500);
      if (note === undefined) return invalid('body', 'note', 'At most 500 characters');
      const given = packageInput(body.package);
      if (!given.ok) return given.reply;
      const lines = shipmentLines(w, s, body.items);
      if (!lines.ok) return lines.reply;
      if (lines.value.length === 0) {
        return refused('SHIPMENT_EMPTY', 'There is nothing left on this order to ship');
      }
      // UX-46 (8e0b91c): a courier and its AWB book the parcel in the same call.
      const checked = shipmentCreateBodySchema.safeParse(body);
      if (!checked.success) {
        const issue = checked.error.issues[0]!;
        return invalid('body', issue.path.join('.'), issue.message);
      }
      const { courierName, awbNumber, trackingUrl } = checked.data;
      if (courierName && awbNumber) {
        const clash = awbClash(w, null, courierName, awbNumber);
        if (clash) return awbTaken(clash, 'awbNumber');
      }
      const actor = accountActor(call.account);
      const parcel = createParcel(w, s, lines.value, stamp(w), actor, note, given.value);
      if (courierName && awbNumber) {
        setAwb(w, s, parcel, courierName, awbNumber, stamp(w), ahead(transitDays(s)));
        parcel.trackingUrl = trackingUrl ?? null;
      }
      return { status: 201, data: shipmentWire(w, parcel) };
    });
  });

  api.serve(endpoints.orders.documents, (call) => {
    const s = orderByNumber(call.params.orderNumber);
    if (!s) return notFound('Order');
    return all(
      [...s.documents].sort((a, b) => a.issuedAt.localeCompare(b.issuedAt)),
      call,
    );
  });

  api.serve(endpoints.orders.issueInvoice, (call) => {
    const s = orderByNumber(call.params.orderNumber);
    if (!s) return notFound('Order');
    return once(w, api, call, () => {
      const issued = s.documents.find((d) => d.type === 'TAX_INVOICE');
      if (issued) {
        return conflict(
          'INVOICE_ALREADY_ISSUED',
          `Order ${s.order.orderNumber} already has tax invoice ${issued.documentNumber ?? ''}; an invoice is never issued twice`,
        );
      }
      if (!INVOICEABLE.has(s.order.status)) {
        return conflict(
          'ORDER_NOT_INVOICEABLE',
          `Order ${s.order.orderNumber} is ${s.order.status}; only a confirmed order is invoiced`,
        );
      }
      const doc = issueInvoice(w, s, stamp(w));
      const data: InvoiceIssued = {
        type: doc.type,
        documentNumber: doc.documentNumber ?? '',
        totalPaise: doc.totalPaise,
        taxPaise: doc.taxPaise,
        issuedAt: doc.issuedAt,
      };
      return { status: 201, data };
    });
  });

  api.serve(endpoints.orders.downloadDocument, ({ params }) => {
    const known = w.orders.some((s) =>
      s.documents.some((d) => d.documentNumber === params.documentNumber),
    );
    return known ? FILES_NOT_FAKED : notFound('Document');
  });

  api.serve(endpoints.orders.notificationLogs, (call) => {
    const problem = badQuery(call.url, {
      channel: isNotificationChannel,
      status: isNotificationStatus,
      event: isNotificationEvent,
    });
    if (problem) return problem;
    const newest = [...w.notifications]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((n) => {
        // UX-16: the order's number, and the subject as sent (U6).
        const orderNumber = n.orderId ? (orderById(n.orderId)?.order.orderNumber ?? null) : null;
        const subject = n.channel === 'EMAIL' ? EMAIL_SUBJECTS[n.event] : undefined;
        return {
          ...n,
          subject: subject && orderNumber ? subject.replace('{orderNumber}', orderNumber) : null,
          orderNumber,
        };
      });
    return paginate(newest, call, NOTIFICATION_PAGING);
  });

  api.serve(endpoints.orders.report, (call) => {
    const query = call.url.searchParams;
    const unknownKey = [...query.keys()].find((k) => !['kind', 'from', 'to', 'format'].includes(k));
    if (unknownKey) return invalid('query', unknownKey, 'Unrecognized key');
    const kind = query.get('kind');
    if (!isReportKind(kind)) return invalid('query', 'kind', `Unknown report '${kind ?? ''}'`);
    const from = Date.parse(query.get('from') ?? '');
    const to = Date.parse(query.get('to') ?? '');
    if (Number.isNaN(from)) return invalid('query', 'from', 'Expected a date');
    if (Number.isNaN(to)) return invalid('query', 'to', 'Expected a date');
    if (from > to) return invalid('query', 'from', 'from must not be after to');
    if (to - from > 366 * 86_400_000) {
      return invalid('query', 'to', 'a report may not span more than 366 days');
    }
    const format = query.get('format') ?? 'csv';
    if (format !== 'csv' && format !== 'json') {
      return invalid('query', 'format', "Expected 'csv' or 'json'");
    }
    const permission = REPORT_PERMISSION[kind];
    if (!call.account.permissions.includes(permission)) {
      return {
        status: 403,
        error: {
          code: 'FORBIDDEN',
          message: 'You do not have access to this resource',
          details: { required: [permission] },
        },
      };
    }
    if (format === 'csv') return FILES_NOT_FAKED;
    return { data: reportOf(w, kind, from, to) };
  });

  /* -------------------------------------------------------- shipments */

  api.serve(endpoints.shipments.list, (call) => {
    const problem = badQuery(call.url, {
      status: isShipmentStatus,
      direction: (v) => v === 'FORWARD' || v === 'REVERSE',
      from: isDate,
      to: isDate,
    });
    if (problem) return problem;
    const parcels = sortedBy(
      narrow(w.shipments, call.url, SHIPMENT_PAGING),
      call.url,
      SHIPMENT_SORT,
      'createdAt',
    );
    return paginate(
      parcels.map((p) => shipmentWire(w, p)),
      call,
    );
  });

  api.serve(endpoints.shipments.get, ({ params }) => {
    const p = parcelByNumber(params.shipmentNumber);
    return p ? { data: shipmentWire(w, p) } : notFound('Shipment');
  });

  api.serve(endpoints.shipments.assignAwb, (call) => {
    const p = parcelByNumber(call.params.shipmentNumber);
    const s = p ? orderOf(p) : undefined;
    if (!p || !s) return notFound('Shipment');
    return once(w, api, call, () => {
      const body = bodyOf(call);
      const extra = strictKeys(body, ['courierId', 'manualAwb', 'manualCourierName']);
      if (extra) return extra;
      if (body.manualAwb === undefined) {
        return body.courierId === undefined
          ? invalid('body', 'manualAwb', 'Give the tracking number and its courier')
          : conflict(
              'CAPABILITY_OFF',
              'Booking a courier is switched off: record the tracking number the courier gave (manualAwb).',
            );
      }
      const number = typeof body.manualAwb === 'string' ? body.manualAwb.trim() : '';
      if (number.length < 3 || number.length > 60) {
        return invalid('body', 'manualAwb', 'A tracking number of 3 to 60 characters');
      }
      const courier =
        typeof body.manualCourierName === 'string' ? body.manualCourierName.trim() : '';
      if (courier.length < 2 || courier.length > 80) {
        return invalid(
          'body',
          'manualCourierName',
          'A manually entered AWB needs the courier it belongs to',
        );
      }
      // a3f689c: a parcel takes one tracking number (ASSIGN_AWB is listed only without one).
      if (p.awbNumber) {
        return conflict(
          'AWB_ALREADY_ASSIGNED',
          `Shipment ${p.shipmentNumber} already has AWB ${p.awbNumber}.`,
          { awbNumber: p.awbNumber, shipmentNumber: p.shipmentNumber },
        );
      }
      if (!BEFORE_PICKUP.has(p.status)) {
        return conflict(
          'SHIPMENT_ALREADY_DISPATCHED',
          `Shipment ${p.shipmentNumber} is ${p.status}; its tracking number can no longer change`,
        );
      }
      const clash = awbClash(w, p.id, courier, number);
      if (clash) return awbTaken(clash, 'manualAwb');
      setAwb(w, s, p, courier, number, stamp(w), ahead(transitDays(s)));
      return { data: shipmentWire(w, p) };
    });
  });

  api.serve(endpoints.shipments.setStatus, (call) => {
    const p = parcelByNumber(call.params.shipmentNumber);
    const s = p ? orderOf(p) : undefined;
    if (!p || !s) return notFound('Shipment');
    const body = bodyOf(call);
    const extra = strictKeys(body, [
      'status',
      'description',
      'location',
      'occurredAt',
      'isCustomerVisible',
    ]);
    if (extra) return extra;
    const status = body.status;
    if (!isShipmentStatus(status)) {
      return invalid('body', 'status', `Invalid enum value. Received '${String(status)}'`);
    }
    const description = text(body.description, 500);
    if (description === undefined) return invalid('body', 'description', 'At most 500 characters');
    const location = text(body.location, 120);
    if (location === undefined) return invalid('body', 'location', 'At most 120 characters');
    const visible = body.isCustomerVisible ?? true;
    if (typeof visible !== 'boolean') {
      return invalid('body', 'isCustomerVisible', 'Expected boolean');
    }
    const occurredAt = body.occurredAt;
    if (occurredAt !== undefined && (typeof occurredAt !== 'string' || !isDate(occurredAt))) {
      return invalid('body', 'occurredAt', 'Expected a date');
    }
    // L6: what the status route accepts (backend statusRouteTargets).
    const allowed = statusRouteTargets(p.status);
    if (!allowed.includes(status)) {
      return conflict(
        'INVALID_SHIPMENT_TRANSITION',
        `Shipment cannot move from ${p.status} to ${status}`,
        { from: p.status, to: status, allowed },
      );
    }
    const when =
      typeof occurredAt === 'string' && ISO_INSTANT.test(occurredAt) ? occurredAt : stamp(w);
    moveParcel(w, s, p, status, when, description, location, null, visible);
    return { data: shipmentWire(w, p) };
  });

  api.serve(endpoints.shipments.cancel, (call) => {
    const p = parcelByNumber(call.params.shipmentNumber);
    const s = p ? orderOf(p) : undefined;
    if (!p || !s) return notFound('Shipment');
    const body = bodyOf(call);
    const extra = strictKeys(body, ['reason', 'force']);
    if (extra) return extra;
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) {
      return invalid('body', 'reason', 'A reason of 3 to 500 characters');
    }
    const force = body.force ?? false;
    if (typeof force !== 'boolean') return invalid('body', 'force', 'Expected boolean');
    if (!CANCELLABLE_PARCEL.has(p.status)) {
      return conflict(
        'SHIPMENT_NOT_CANCELLABLE',
        `Shipment ${p.shipmentNumber} is ${p.status} and cannot be cancelled`,
      );
    }
    if (p.status === 'CANCELLATION_REQUESTED' && !force) {
      return conflict(
        'SHIPMENT_CANCELLATION_PENDING',
        'The courier has already been asked to cancel this shipment; cancel it here once they confirm',
      );
    }
    cancelParcel(w, s, p, reason, force, stamp(w));
    return { data: shipmentWire(w, p) };
  });

  api.serve(endpoints.shipments.ndr, (call) => {
    const problem = badQuery(call.url, { status: isNdrStatus });
    if (problem) return problem;
    const newest = [...w.ndrs].sort((a, b) => b.raisedAt.localeCompare(a.raisedAt));
    const page = paginate(newest, call, NDR_PAGING);
    return { ...page, data: (page.data as NdrRecordDto[]).map((n) => ndrWire(w, n)) };
  });

  api.serve(endpoints.shipments.ndrAction, (call) => {
    const n = w.ndrs.find((x) => x.id === call.params.id);
    if (!n) return notFound('Delivery problem');
    const p = w.shipments.find((x) => x.id === n.shipmentId);
    const s = p ? orderOf(p) : undefined;
    if (!s) return notFound('Shipment');
    const body = bodyOf(call);
    const extra = strictKeys(body, ['action', 'note', 'reattemptDate']);
    if (extra) return extra;
    const action = body.action;
    if (!isNdrAction(action)) {
      return invalid('body', 'action', `Invalid enum value. Received '${String(action)}'`);
    }
    const note = text(body.note, 500);
    if (note === undefined) return invalid('body', 'note', 'At most 500 characters');
    const retryOn = body.reattemptDate;
    if (retryOn !== undefined && (typeof retryOn !== 'string' || !isDate(retryOn))) {
      return invalid('body', 'reattemptDate', 'Expected a date');
    }
    // 55d03fc, 63c8ac3: a settled problem, or a parcel no longer waiting, takes no decision.
    if (n.status !== 'OPEN' && n.status !== 'ACTION_REQUESTED') {
      return conflict('NDR_ALREADY_RESOLVED', 'This failed delivery was already settled.', {
        ndrId: n.id,
        status: n.status,
      });
    }
    if (p && p.status !== 'UNDELIVERED') {
      return refused(
        'NDR_NOT_ACTIONABLE',
        `Shipment ${p.shipmentNumber} is ${p.status}; this NDR cannot be acted on.`,
        { ndrId: n.id, shipmentNumber: p.shipmentNumber, shipmentStatus: p.status },
      );
    }
    const when = stamp(w);
    const fullNote =
      action === 'REATTEMPT' && typeof retryOn === 'string'
        ? `${note ?? 'Reattempt requested.'} Next attempt on ${retryOn.slice(0, 10)}.`
        : note;
    decideNdr(w, s, n, action, fullNote, when, accountActor(call.account));
    // c3eae50: recorded here; no courier is connected to take it (hand-arranged shipping).
    return { data: { ...ndrWire(w, n), providerAccepted: false } };
  });

  /* --------------------------------------------------------- payments */

  api.serve(endpoints.payments.attention, ({ variant }) => ({
    data:
      variant === 'empty'
        ? {
            refunds: [],
            reversals: [],
            stock: [],
            transfers: [],
            webhooks: [],
            orders: [],
            cod: [],
            outbox: [],
            total: 0,
          }
        : attentionOf(w),
  }));

  api.serve(endpoints.orders.reconcile, (call) => {
    const extra = strictKeys(bodyOf(call), ['olderThanMinutes', 'limit']);
    if (extra) return extra;
    return { data: reconcile(w) };
  });

  api.serve(endpoints.payments.settings, () => ({ data: w.paymentSettings }));

  api.serve(endpoints.payments.updateSettings, (call) => {
    const body = bodyOf(call);
    const extra = strictKeys(body, [
      ...PAYMENT_SETTING_RANGES.map(([key]) => key),
      ...SETTING_FLAGS,
    ]);
    if (extra) return extra;
    for (const [key, min, max] of PAYMENT_SETTING_RANGES) {
      const value = body[key];
      if (
        value !== undefined &&
        !(Number.isInteger(value) && (value as number) >= min && (value as number) <= max)
      ) {
        return invalid('body', key, `Expected a whole number from ${min} to ${max}`);
      }
    }
    // paymentSettings.service `update`: what this server cannot do is refused, not stored.
    if (body.autoConfirmCod === false) {
      return refused(
        'SETTING_NOT_AVAILABLE',
        'Holding cash-on-delivery orders for staff confirmation is not available: COD orders are confirmed when they are placed. Leave this on.',
        { field: 'autoConfirmCod' },
      );
    }
    if (body.codGuestVerification === 'OTP' && !w.paymentSettings.availability.otpDelivery) {
      return refused(
        'SETTING_NOT_AVAILABLE',
        "Confirming a guest's mobile number needs a working SMS provider: this server sends one-time codes only to its log (OTP_DRIVER=log), so no shopper would receive one. Set up SMS first, then switch this on.",
        { field: 'codGuestVerification' },
      );
    }
    w.paymentSettings = { ...w.paymentSettings, ...(body as Partial<PaymentSettingsDto>) };
    return { data: w.paymentSettings };
  });
}

/** paymentSettingsSchema's whole-number fields and their ranges. */
const PAYMENT_SETTING_RANGES: readonly (readonly [string, number, number])[] = [
  ['codMaxOrderPaise', 0, Number.MAX_SAFE_INTEGER],
  ['codFeePaise', 0, Number.MAX_SAFE_INTEGER],
  ['captureWindowMinutes', 12, 7200],
  ['holdMinutes', 1, 1440],
  ['cancellationWindowHours', 0, 720],
  ['codMaxOpenPerPhone', 1, 100],
  ['codMaxOpenPerEmail', 1, 100],
  ['codMaxOpenPerDevice', 1, 100],
  ['codMaxPerIpPerDay', 1, 1000],
  ['codCollectionAlertDays', 1, 60],
];
const SETTING_FLAGS = [
  'splitEnabled',
  'codEnabled',
  'methodsEnabled',
  'captureMode',
  'autoConfirmCod',
  'codGuestVerification',
];

/**
 * The payment settings a fresh install seeds (30-payment-settings.ts with .env.example), on a
 * server like production's: Razorpay off, Route not set up, one-time codes only logged.
 */
const PAYMENT_SETTINGS: PaymentSettingsDto = {
  splitEnabled: true,
  codEnabled: true,
  codMaxOrderPaise: 5_000_000,
  codFeePaise: 0,
  methodsEnabled: ['RAZORPAY', 'COD'],
  captureMode: 'AUTOMATIC',
  captureWindowMinutes: 4320,
  holdMinutes: 20,
  cancellationWindowHours: 24,
  autoConfirmCod: true,
  codMaxOpenPerPhone: 2,
  codMaxOpenPerEmail: 2,
  codMaxOpenPerDevice: 3,
  codMaxPerIpPerDay: 5,
  codGuestVerification: 'OFF',
  codCollectionAlertDays: 3,
  availability: { onlinePayments: false, split: false, otpDelivery: false },
};
