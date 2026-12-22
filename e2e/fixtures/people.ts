import {
  ENQUIRY_STATUSES,
  type CartEventType,
  type CartStatus,
  type CustomerStatus,
  type EnquiryStatus,
} from '../../src/contracts/shared/enums';
import {
  adminCustomerListQuerySchema,
  customerStatusChangeSchema,
} from '../../src/contracts/shared/schemas/auth';
import {
  adminCartListQuerySchema,
  cartCleanupSchema,
} from '../../src/contracts/shared/schemas/cart';
import {
  enquiryListQuerySchema,
  enquiryUpdateSchema,
} from '../../src/contracts/shared/schemas/enquiry';
import type {
  AdminCustomerDto,
  AdminCustomerSummaryDto,
} from '../../src/contracts/shared/types/auth';
import type {
  AdminCartDetailDto,
  AdminCartRowDto,
  AdminCartStatsDto,
  AdminWishlistStatsDto,
  CartCleanupReportDto,
  CartEventDto,
  CartIssueDto,
  CartLineDto,
} from '../../src/contracts/shared/types/cart';
import type {
  AdminEnquiryDto,
  AdminEnquirySummaryDto,
} from '../../src/contracts/shared/types/enquiry';
import type {
  LineBreakdown,
  PriceBreakdown,
  PriceComponent,
  TaxSplit,
} from '../../src/contracts/shared/types/pricing';
import type { ProductImageDto } from '../../src/contracts/shared/types/storefront';
import type { Assignee } from '../../src/features/enquiries/api';
import { endpoints } from '../../src/lib/api/endpoints';
import type { FakeApi, FakeReply } from '../fake-api';

import { ago, ahead, all, mediaUrl, notFound, paginate, pick, rupees } from './kit';
import { ADMINS, CATEGORIES, CUSTOMERS, PRODUCTS, type ProductRef } from './reference';

/**
 * The fixture world for the customers, carts and enquiries registry modules: the 36 reference
 * customers in every account state, their carts (live, abandoned, ordered, merged at sign-in,
 * expired) with a fresh re-quote, wishlist figures, and an enquiry queue in every form and status.
 *
 * Ids worth knowing: cus_1 (Aarav Mehta) is the rich customer: verified, consenting, unblocked
 * once with a reason, a live cart worth lakhs. cus_31 (Tenzin Norbu) is the sparse one: a guest
 * with a name and a phone number, nothing else. cus_9 has a sign-in lock; cus_5, cus_17 and cus_35
 * are blocked; cus_20 and cus_30 closed their accounts. Enquiry ids run oldest first (enq_1 …
 * enq_58); the Udaipur hotel is the richest contract-work lead.
 */
export function registerPeople(api: FakeApi): void {
  const world: World = {
    customers: createCustomers(),
    carts: BASKETS.map((basket, index) => cartOf(index + 1, basket)),
    wishlists: createWishlists(),
    enquiries: createEnquiries(),
  };
  /** A cart names its shopper as the customer reads now: a closed account has no name. */
  const withShopper = (cart: AdminCartDetailDto): AdminCartDetailDto => {
    const customer = world.customers.find((c) => c.id === cart.customerId);
    return customer
      ? { ...cart, customerName: customer.name, customerEmail: customer.email }
      : cart;
  };

  /* ---------------------------------------------------------------- customers */

  api.serve(endpoints.customers.list, (call) => {
    const query = adminCustomerListQuerySchema.safeParse(queryOf(call.url));
    if (!query.success) return invalid('query', query.error.issues);
    const { q, sort, order } = query.data;
    const search = q ? customerSearch(q) : null;
    const found = search ? world.customers.filter((c) => search.test(c)) : world.customers;
    // AG-1: a search follows the field it matched unless `sort` says otherwise; else newest first.
    const rows = sort
      ? sortedBy(found, CUSTOMER_ORDER[sort], order)
      : search
        ? sortedBy(found, CUSTOMER_ORDER[search.field], 'asc')
        : sortedBy(found, CUSTOMER_ORDER.createdAt, 'desc');
    return paginate(rows.map(summaryOf), call, {
      filters: { status: (customer, value) => customer.status === value },
    });
  });

  api.serve(endpoints.customers.get, ({ params }) => {
    const customer = world.customers.find((c) => c.id === params.id);
    return customer ? { data: customer } : notFound('Customer');
  });

  // A-020 (77be6e0): a customer's sign-in blocks. The customer whose device waits
  // (`lockedUntil`) has one; clearing is a SUPER_ADMIN's (the API checks the role).
  api.serve(endpoints.customers.signInThrottles, (call) => {
    const customer = world.customers.find((c) => c.id === call.params.id);
    if (!customer) return notFound('Customer');
    const until = customer.lockedUntil;
    const rows = until
      ? [
          {
            id: `thr_${customer.id}`,
            client: '49.207.204.18',
            failures: 5,
            level: 1,
            cooldownUntil: until,
            lastFailureAt: new Date(Date.parse(until) - 120_000).toISOString(),
          },
        ]
      : [];
    return paginate(rows, call, { defaultLimit: 25 });
  });
  api.serve(endpoints.customers.clearSignInThrottles, (call) => {
    if (call.account.roleCode !== 'SUPER_ADMIN') {
      return {
        status: 403,
        error: { code: 'FORBIDDEN', message: 'Only a super admin can do this' },
      };
    }
    const index = world.customers.findIndex((c) => c.id === call.params.id);
    if (index < 0) return notFound('Customer');
    const cleared = world.customers[index]!.lockedUntil ? 1 : 0;
    world.customers[index] = { ...world.customers[index]!, lockedUntil: null };
    return { data: { cleared } };
  });
  api.serve(endpoints.customers.setStatus, ({ params, body }) => {
    const input = customerStatusChangeSchema.safeParse(body);
    if (!input.success) return invalid('body', input.error.issues);
    const index = world.customers.findIndex((c) => c.id === params.id);
    const current = world.customers[index];
    if (!current) return notFound('Customer');
    if (current.status === 'CLOSED') {
      return refuse(409, 'CUSTOMER_CLOSED', 'The customer closed this account');
    }
    if (input.data.version !== current.version) {
      return refuse(409, 'STALE_RESOURCE', 'Customer was modified by someone else');
    }
    const changed: AdminCustomerDto = {
      ...current,
      status: input.data.status,
      statusReason: input.data.reason,
      statusChangedAt: ago(0),
      version: current.version + 1,
    };
    world.customers[index] = changed;
    return { data: changed };
  });

  /* -------------------------------------------------------- carts & wishlists */

  api.serve(endpoints.carts.list, (call) => {
    const query = adminCartListQuerySchema.safeParse(queryOf(call.url));
    if (!query.success) return invalid('query', query.error.issues);
    const { sort, order, hasCustomer, abandoned, valueMin, updatedSince } = query.data;
    const since = updatedSince?.toISOString();
    const rows = world.carts
      .map((cart) => rowOf(withShopper(cart)))
      .filter(
        (row) =>
          (hasCustomer === undefined || (row.customerId !== null) === hasCustomer) &&
          (abandoned === undefined || (row.status === 'ABANDONED') === abandoned) &&
          (valueMin === undefined || (row.lastQuotedTotalPaise ?? 0) >= valueMin) &&
          (since === undefined || row.lastActivityAt >= since),
      );
    const key = (sort && CART_ORDER[sort]) || CART_ORDER.lastActivityAt;
    return paginate(sortedBy(rows, key, order), call, {
      search: (row) => [row.customerName, row.customerEmail],
      filters: { status: (row, value) => row.status === value },
    });
  });

  api.serve(endpoints.carts.stats, ({ variant }) => ({
    data: cartStatsOf(variant === 'empty' ? [] : world.carts),
  }));

  api.serve(endpoints.carts.get, ({ params }) => {
    const cart = world.carts.find((c) => c.id === params.id);
    return cart ? { data: withShopper(cart) } : notFound('Cart');
  });

  api.serve(endpoints.carts.customerCart, ({ params }) => {
    if (!world.customers.some((c) => c.id === params.id)) return notFound('Customer');
    const cart = world.carts.find((c) => c.customerId === params.id && c.status === 'ACTIVE');
    return { data: cart ? withShopper(cart) : null };
  });

  api.serve(endpoints.carts.wishlistStats, ({ variant }) => ({
    data: wishlistStatsOf(variant === 'empty' ? [] : world.wishlists),
  }));

  api.serve(endpoints.carts.cleanup, ({ body }) => {
    const input = cartCleanupSchema.safeParse(body ?? {});
    if (!input.success) return invalid('body', input.error.issues);
    const {
      abandonAfterHours = 72,
      expireGuestAfterDays = 30,
      expireCustomerAfterDays = 90,
    } = input.data;
    const report: CartCleanupReportDto = { abandoned: 0, expired: 0 };
    world.carts = world.carts.map((cart) => {
      if (cart.status !== 'ACTIVE' && cart.status !== 'ABANDONED') return cart;
      const expireDays = cart.isGuest ? expireGuestAfterDays : expireCustomerAfterDays;
      if (cart.lastActivityAt < ago(expireDays)) {
        report.expired += 1;
        return closed(cart, 'EXPIRED');
      }
      if (cart.status === 'ACTIVE' && cart.lastActivityAt < ago(0, abandonAfterHours)) {
        report.abandoned += 1;
        return closed(cart, 'ABANDONED');
      }
      return cart;
    });
    return { data: report };
  });

  /* ---------------------------------------------------------------- enquiries */

  api.serve(endpoints.enquiries.list, (call) => {
    const query = enquiryListQuerySchema.safeParse(queryOf(call.url));
    if (!query.success) return invalid('query', query.error.issues);
    const key = (query.data.sort && ENQUIRY_ORDER[query.data.sort]) || ENQUIRY_ORDER.createdAt;
    const rows = sortedBy(world.enquiries, key, query.data.order).map((enquiry) => ({
      ...summaryOfEnquiry(enquiry),
      // D6 (085f28d): when the person's details were removed; null while they are kept.
      anonymisedAt: enquiry.anonymisedAt ?? null,
    }));
    return paginate(rows, call, {
      search: (row) => [row.name, row.email, row.phone],
      filters: {
        status: (row, value) => row.status === value,
        formKey: (row, value) => row.formKey === value,
        categoryId: (row, value) => row.categoryId === value,
        assignedToId: (row, value) => row.assignedToId === value,
      },
    });
  });

  api.serve(endpoints.enquiries.get, ({ params }) => {
    const enquiry = world.enquiries.find((e) => e.id === params.id);
    return enquiry
      ? { data: { ...enquiry, anonymisedAt: enquiry.anonymisedAt ?? null } }
      : notFound('Enquiry');
  });

  api.serve(endpoints.enquiries.assignees, (call) => all(ASSIGNEES, call));

  api.serve(endpoints.enquiries.update, ({ params, body, account }) => {
    const input = enquiryUpdateSchema.safeParse(body);
    if (!input.success) return invalid('body', input.error.issues);
    const index = world.enquiries.findIndex((e) => e.id === params.id);
    const current = world.enquiries[index];
    if (!current) return notFound('Enquiry');
    const change = input.data;
    if (change.version !== current.version) {
      return refuse(409, 'STALE_RESOURCE', 'Enquiry was modified by someone else');
    }
    const reassigned =
      change.assignedToId !== undefined && change.assignedToId !== current.assignedToId;
    if (reassigned && !account.permissions.includes('lead.enquiry.assign')) {
      return refuse(403, 'FORBIDDEN', 'You do not have access to this resource', {
        required: ['lead.enquiry.assign'],
      });
    }
    if (reassigned && change.assignedToId && !ASSIGNEES.some((a) => a.id === change.assignedToId)) {
      return invalid('body', [
        {
          path: ['assignedToId'],
          code: 'custom',
          message: 'Assign the enquiry to an active admin who can read enquiries',
        },
      ]);
    }
    const changed: AdminEnquiryDto = {
      ...current,
      status: change.status ?? current.status,
      assignedToId: change.assignedToId === undefined ? current.assignedToId : change.assignedToId,
      adminNote: change.adminNote === undefined ? current.adminNote : change.adminNote || null,
      version: current.version + 1,
      updatedAt: ago(0),
    };
    world.enquiries[index] = changed;
    return { data: changed };
  });
}

interface World {
  customers: AdminCustomerDto[];
  carts: AdminCartDetailDto[];
  wishlists: Wishlist[];
  enquiries: AdminEnquiryDto[];
}

/* ------------------------------------------------------------------ helpers */

/** The query string as the API's validation middleware reads it. */
const queryOf = (url: URL): Record<string, string> => Object.fromEntries(url.searchParams);

interface Problem {
  path: (string | number)[];
  code: string;
  message: string;
}

/** 422 VALIDATION_ERROR listed the way the API's validation middleware lists it. */
function invalid(location: 'query' | 'body', problems: readonly Problem[]): FakeReply {
  return {
    status: 422,
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: problems.map((problem) => ({
        location,
        path: problem.path.join('.'),
        code: problem.code,
        message: problem.message,
      })),
    },
  };
}

function refuse(status: number, code: string, message: string, details?: unknown): FakeReply {
  return { status, error: { code, message, ...(details === undefined ? {} : { details }) } };
}

/** Sorted by one field, ties newest first: the order a SQL `ORDER BY field, createdAt` gives. */
function sortedBy<T extends { createdAt: string }>(
  rows: readonly T[],
  key: (row: T) => string | number,
  order: 'asc' | 'desc',
): T[] {
  const sign = order === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    if (x !== y) return x < y ? -sign : sign;
    return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
  });
}

const sum = (values: readonly number[]): number => values.reduce((total, n) => total + n, 0);

const INR = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});
const inr = (paise: number): string => INR.format(paise / 100);

/** A deterministic hex string (the API sends sha256 line keys and context hashes). */
function hexOf(text: string, length = 64): string {
  let out = '';
  for (let round = 0; out.length < length; round += 1) {
    let h = 2166136261 ^ round;
    for (const char of `${text}#${round}`) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
    out += (h >>> 0).toString(16).padStart(8, '0');
  }
  return out.slice(0, length);
}

/** prd_1 … prd_64 by number. */
const productNo = (n: number): ProductRef => PRODUCTS[n - 1]!;

/* ---------------------------------------------------------------- customers */

interface Account {
  status?: CustomerStatus;
  joined: string;
  /** Last sign-in. */
  seen?: string;
  verified?: [email: boolean, phone: boolean];
  consent?: [marketing: boolean, whatsapp: boolean];
  version?: number;
  /** The last block or unblock: its reason and when. */
  change?: [reason: string, at: string];
  closed?: string;
  lockedUntil?: string;
  /** A guest who checked out with a phone number only. */
  withoutEmail?: boolean;
}

function account(n: number, spec: Account): AdminCustomerDto {
  const ref = CUSTOMERS[n - 1]!;
  const status = spec.status ?? 'ACTIVE';
  // BC-29: a closed account is anonymised; its orders are kept.
  const gone = status === 'CLOSED';
  const [emailVerified, phoneVerified] = gone ? [false, false] : (spec.verified ?? [true, true]);
  const [marketingOptIn, acceptsWhatsapp] = gone
    ? [false, false]
    : (spec.consent ?? [false, false]);
  return {
    id: ref.id,
    name: gone ? null : ref.name,
    email: gone || spec.withoutEmail ? null : ref.email,
    phone: gone ? null : ref.phone,
    status,
    emailVerified,
    phoneVerified,
    lastLoginAt: spec.seen ?? null,
    createdAt: spec.joined,
    marketingOptIn,
    acceptsWhatsapp,
    lockedUntil: spec.lockedUntil ?? null,
    statusReason: spec.change?.[0] ?? null,
    statusChangedAt: spec.change?.[1] ?? null,
    closedAt: spec.closed ?? null,
    version: spec.version ?? 1,
  };
}

function createCustomers(): AdminCustomerDto[] {
  const none: [boolean, boolean] = [false, false];
  return [
    account(1, {
      joined: ago(412, 3),
      seen: ago(0, 2),
      consent: [true, true],
      version: 7,
      change: [
        'Unblocked: the bank confirmed the chargeback on order CW-260814-0031 was raised in error.',
        ago(96, 4),
      ],
    }),
    account(2, { joined: ago(388, 6), seen: ago(2, 3), consent: [true, false], version: 2 }),
    account(3, {
      joined: ago(371, 2),
      seen: ago(3, 1),
      verified: [true, false],
      consent: [false, true],
      version: 2,
    }),
    account(4, { joined: ago(352, 9), seen: ago(6, 4), version: 3 }),
    account(5, {
      status: 'BLOCKED',
      joined: ago(340, 1),
      seen: ago(21, 6),
      version: 5,
      change: [
        'Refused three cash-on-delivery orders at the door (CW-261002-0014, CW-261019-0008, CW-261103-0021).',
        ago(18, 2),
      ],
    }),
    account(6, { joined: ago(321), seen: ago(0, 5), consent: [true, true], version: 2 }),
    account(7, { joined: ago(300, 5), seen: ago(2, 7), consent: [true, true], version: 3 }),
    account(8, {
      joined: ago(288, 3),
      seen: ago(9, 2),
      verified: [true, false],
      consent: [true, false],
    }),
    // Too many failed sign-ins this morning: locked until tomorrow.
    account(9, {
      joined: ago(270, 8),
      seen: ago(2, 1),
      consent: [false, true],
      version: 4,
      lockedUntil: ahead(1),
    }),
    account(10, { joined: ago(255, 4), seen: ago(1, 2), consent: [true, true], version: 2 }),
    account(11, { status: 'PENDING_VERIFICATION', joined: ago(2, 5), verified: none }),
    account(12, { joined: ago(240, 2), seen: ago(19, 3), version: 2 }),
    account(13, {
      joined: ago(228, 6),
      seen: ago(12, 5),
      verified: [true, false],
      consent: [true, false],
      version: 2,
    }),
    account(14, { status: 'GUEST', joined: ago(30, 3), verified: none }),
    // Signs in with a one-time code on the phone; never verified an email.
    account(15, {
      joined: ago(215, 1),
      seen: ago(2, 6),
      verified: [false, true],
      consent: [false, true],
      version: 2,
    }),
    account(16, { joined: ago(200, 7), seen: ago(1, 4), consent: [true, false], version: 2 }),
    account(17, {
      status: 'BLOCKED',
      joined: ago(190, 3),
      seen: ago(60, 2),
      version: 3,
      change: [
        'Chargebacks raised on two delivered orders (CW-260921-0042, CW-261008-0017); under review with the bank.',
        ago(52, 5),
      ],
    }),
    account(18, { joined: ago(176, 4), seen: ago(0, 9), consent: [true, true], version: 2 }),
    account(19, { joined: ago(160, 2), seen: ago(3, 2), consent: [false, true], version: 2 }),
    account(20, { status: 'CLOSED', joined: ago(150, 5), closed: ago(20, 3), version: 6 }),
    account(21, { joined: ago(140, 6), seen: ago(16, 1), verified: [true, false] }),
    account(22, { status: 'GUEST', joined: ago(26, 2), verified: none }),
    account(23, { joined: ago(120, 3), seen: ago(5, 1), consent: [true, false], version: 2 }),
    account(24, {
      status: 'PENDING_VERIFICATION',
      joined: ago(1, 3),
      verified: none,
      consent: [true, false],
    }),
    account(25, { joined: ago(100, 4), seen: ago(14, 6), version: 2 }),
    account(26, { joined: ago(90, 1), seen: ago(0, 1), consent: [true, true], version: 3 }),
    account(27, { joined: ago(75, 2), seen: ago(2, 1), verified: [false, true] }),
    account(28, { joined: ago(60, 5), seen: ago(3, 2), consent: [true, false], version: 2 }),
    account(29, { joined: ago(50, 3), seen: ago(11, 4), consent: [false, true] }),
    account(30, { status: 'CLOSED', joined: ago(45, 6), closed: ago(6, 2), version: 4 }),
    // The sparse one: checked out once as a guest with a name and a phone number.
    account(31, { status: 'GUEST', joined: ago(12, 7), verified: none, withoutEmail: true }),
    account(32, { joined: ago(20, 2), seen: ago(0, 3), consent: [true, true], version: 2 }),
    account(33, { status: 'PENDING_VERIFICATION', joined: ago(0, 6), verified: none }),
    account(34, { joined: ago(14, 1), seen: ago(1), consent: [true, false], version: 2 }),
    account(35, {
      status: 'BLOCKED',
      joined: ago(9, 4),
      seen: ago(8, 6),
      verified: [true, false],
      version: 3,
      change: [
        'Six cash-on-delivery orders to different addresses within an hour; suspected fake orders.',
        ago(8, 2),
      ],
    }),
    account(36, {
      joined: ago(3, 2),
      seen: ago(0, 4),
      verified: [true, false],
      consent: [true, true],
    }),
  ];
}

const summaryOf = (c: AdminCustomerDto): AdminCustomerSummaryDto => ({
  id: c.id,
  name: c.name,
  email: c.email,
  phone: c.phone,
  status: c.status,
  emailVerified: c.emailVerified,
  phoneVerified: c.phoneVerified,
  lastLoginAt: c.lastLoginAt,
  createdAt: c.createdAt,
});

const CUSTOMER_ORDER: Record<
  'createdAt' | 'name' | 'email' | 'phone',
  (c: AdminCustomerDto) => string
> = {
  createdAt: (c) => c.createdAt,
  name: (c) => c.name?.toLowerCase() ?? '',
  email: (c) => c.email ?? '',
  phone: (c) => c.phone ?? '',
};

/**
 * `adminCustomerListQuerySchema.q`: matched from the start, the email when it holds an @, the
 * phone when it is digits (with or without 91), else the name or the email.
 */
function customerSearch(q: string): {
  field: 'name' | 'email' | 'phone';
  test(customer: AdminCustomerDto): boolean;
} {
  const term = q.toLowerCase();
  if (term.includes('@')) {
    return { field: 'email', test: (c) => Boolean(c.email?.toLowerCase().startsWith(term)) };
  }
  const digits = term.replace(/^\+/, '').replace(/[\s-]/g, '');
  if (/^\d+$/.test(digits)) {
    const local = digits.startsWith('91') ? digits.slice(2) : null;
    return {
      field: 'phone',
      test: (c) =>
        Boolean(c.phone && (c.phone.startsWith(digits) || (local && c.phone.startsWith(local)))),
    };
  }
  return {
    field: 'name',
    test: (c) =>
      Boolean(c.name?.toLowerCase().startsWith(term) || c.email?.toLowerCase().startsWith(term)),
  };
}

/* -------------------------------------------------------------------- carts */

/** How long ago: days, hours, minutes. */
type Ago = [days: number, hours?: number, minutes?: number];
const at = ([days, hours = 0, minutes = 0]: Ago): string => ago(days, hours, minutes);

interface Item {
  product: number;
  qty: number;
  added: Ago;
  later?: boolean;
  note?: string;
}

interface Basket {
  status: CartStatus;
  /** cus_n; a guest cart has none. */
  customer?: number;
  created: Ago;
  activity: Ago;
  items: Item[];
  coupon?: string;
  couponAt?: Ago;
  /** A guest's delivery pincode; a customer's comes from their default address. */
  pincode?: string;
  order?: string;
  mergedFrom?: [cartId: string, at: Ago];
  into?: string;
  expired?: Ago;
  /** The pricing engine cannot price it (its only product was archived). */
  unpriced?: boolean;
}

const BASKETS: Basket[] = [
  // cart_1: the rich customer's live cart, the dearest dining set and a sofa on sale since 09:30.
  {
    status: 'ACTIVE',
    customer: 1,
    created: [12, 5],
    activity: [0, 2],
    coupon: 'WELCOME10',
    couponAt: [0, 2],
    mergedFrom: ['cart_32', [3]],
    items: [
      {
        product: 64,
        qty: 1,
        added: [12, 5],
        note: 'Please deliver after 20 Dec: house-warming on 22 Dec.',
      },
      { product: 1, qty: 1, added: [3, 4] },
      { product: 63, qty: 2, added: [3] },
      { product: 19, qty: 1, added: [6, 1], later: true },
    ],
  },
  {
    status: 'ACTIVE',
    customer: 6,
    created: [2, 3],
    activity: [0, 5],
    items: [
      { product: 7, qty: 1, added: [2, 3] },
      { product: 9, qty: 2, added: [2, 2] },
    ],
  },
  {
    status: 'ACTIVE',
    customer: 18,
    created: [0, 11],
    activity: [0, 9],
    mergedFrom: ['cart_31', [0, 9]],
    items: [
      { product: 33, qty: 1, added: [0, 11] },
      { product: 3, qty: 1, added: [0, 10] },
      { product: 32, qty: 2, added: [0, 9] },
    ],
  },
  {
    status: 'ACTIVE',
    customer: 26,
    created: [1, 6],
    activity: [0, 1],
    items: [
      { product: 8, qty: 3, added: [1, 6] },
      { product: 57, qty: 2, added: [0, 1] },
    ],
  },
  {
    status: 'ACTIVE',
    customer: 32,
    created: [0, 5],
    activity: [0, 3],
    items: [
      { product: 14, qty: 1, added: [0, 5] },
      { product: 15, qty: 1, added: [0, 3] },
    ],
  },
  // Below the minimum order value.
  {
    status: 'ACTIVE',
    customer: 36,
    created: [0, 4],
    activity: [0, 4],
    items: [{ product: 63, qty: 1, added: [0, 4] }],
  },
  {
    status: 'ACTIVE',
    created: [0, 1],
    activity: [0, 0, 40],
    pincode: '110024',
    items: [
      { product: 49, qty: 1, added: [0, 1] },
      { product: 37, qty: 2, added: [0, 0, 40] },
    ],
  },
  {
    status: 'ACTIVE',
    created: [0, 3],
    activity: [0, 2],
    items: [
      { product: 26, qty: 1, added: [0, 3] },
      { product: 43, qty: 3, added: [0, 2] },
    ],
  },
  // A festive coupon that has since expired.
  {
    status: 'ACTIVE',
    customer: 10,
    created: [9, 4],
    activity: [1, 2],
    coupon: 'DIWALI5000',
    couponAt: [9, 4],
    items: [{ product: 56, qty: 1, added: [9, 4] }],
  },
  {
    status: 'ACTIVE',
    customer: 16,
    created: [3],
    activity: [1, 4],
    items: [
      { product: 20, qty: 1, added: [3] },
      { product: 13, qty: 1, added: [1, 4] },
    ],
  },
  {
    status: 'ACTIVE',
    customer: 34,
    created: [5, 2],
    activity: [1],
    coupon: 'FLAT3000',
    items: [
      { product: 2, qty: 1, added: [5, 2] },
      { product: 51, qty: 1, added: [1] },
    ],
  },
  {
    status: 'ACTIVE',
    customer: 9,
    created: [4],
    activity: [2],
    items: [
      { product: 38, qty: 1, added: [4] },
      { product: 25, qty: 2, added: [2] },
    ],
  },
  {
    status: 'ACTIVE',
    created: [0, 6],
    activity: [0, 6],
    pincode: '380054',
    items: [{ product: 31, qty: 1, added: [0, 6] }],
  },
  {
    status: 'ACTIVE',
    customer: 2,
    created: [2, 8],
    activity: [2, 3],
    items: [
      { product: 55, qty: 1, added: [2, 8] },
      { product: 57, qty: 2, added: [2, 3] },
    ],
  },
  {
    status: 'ABANDONED',
    customer: 3,
    created: [7, 2],
    activity: [6, 1],
    items: [{ product: 50, qty: 1, added: [7, 2] }],
  },
  {
    status: 'ABANDONED',
    customer: 4,
    created: [11],
    activity: [9, 5],
    items: [
      { product: 39, qty: 1, added: [11] },
      { product: 9, qty: 2, added: [9, 5] },
    ],
  },
  {
    status: 'ABANDONED',
    customer: 5,
    created: [27, 3],
    activity: [25],
    items: [{ product: 61, qty: 2, added: [27, 3] }],
  },
  {
    status: 'ABANDONED',
    created: [4, 9],
    activity: [4, 8],
    pincode: '400050',
    items: [{ product: 1, qty: 1, added: [4, 9] }],
  },
  {
    status: 'ABANDONED',
    created: [13],
    activity: [12, 6],
    items: [
      { product: 21, qty: 2, added: [13] },
      { product: 19, qty: 1, added: [12, 6] },
    ],
  },
  // Twelve lakh left behind; the set is cheaper now than when it was left.
  {
    status: 'ABANDONED',
    customer: 12,
    created: [22, 4],
    activity: [20, 2],
    items: [{ product: 64, qty: 1, added: [22, 4] }],
  },
  {
    status: 'ABANDONED',
    customer: 21,
    created: [8],
    activity: [7, 3],
    items: [
      { product: 1, qty: 1, added: [8] },
      { product: 3, qty: 1, added: [7, 3] },
    ],
  },
  {
    status: 'ABANDONED',
    customer: 25,
    created: [17, 1],
    activity: [16],
    items: [{ product: 7, qty: 1, added: [17, 1] }],
  },
  {
    status: 'ABANDONED',
    created: [5, 5],
    activity: [5, 4],
    pincode: '560066',
    items: [
      { product: 1, qty: 1, added: [5, 5] },
      { product: 63, qty: 1, added: [5, 4] },
    ],
  },
  // A wardrobe that costs more now, and a desk that ran out.
  {
    status: 'ABANDONED',
    customer: 13,
    created: [24],
    activity: [13, 2],
    items: [
      { product: 45, qty: 1, added: [24] },
      { product: 8, qty: 1, added: [24] },
      { product: 44, qty: 1, added: [13, 2] },
    ],
  },
  {
    status: 'CONVERTED',
    customer: 1,
    created: [33],
    activity: [30, 2],
    order: 'ord_18',
    items: [{ product: 37, qty: 2, added: [33] }],
  },
  {
    status: 'CONVERTED',
    customer: 7,
    created: [14],
    activity: [12, 4],
    coupon: 'FLAT3000',
    order: 'ord_27',
    items: [
      { product: 26, qty: 1, added: [14] },
      { product: 43, qty: 3, added: [13, 2] },
    ],
  },
  {
    status: 'CONVERTED',
    customer: 23,
    created: [6, 2],
    activity: [5, 1],
    order: 'ord_33',
    items: [{ product: 55, qty: 1, added: [6, 2] }],
  },
  {
    status: 'CONVERTED',
    customer: 28,
    created: [4],
    activity: [3, 2],
    order: 'ord_35',
    items: [
      { product: 13, qty: 1, added: [4] },
      { product: 15, qty: 1, added: [3, 3] },
    ],
  },
  {
    status: 'CONVERTED',
    customer: 19,
    created: [41],
    activity: [40, 3],
    order: 'ord_9',
    items: [{ product: 3, qty: 1, added: [41] }],
  },
  {
    status: 'CONVERTED',
    customer: 29,
    created: [19, 6],
    activity: [18, 1],
    order: 'ord_24',
    items: [{ product: 2, qty: 1, added: [19, 6] }],
  },
  // Guest carts folded into a customer's cart at sign-in.
  {
    status: 'MERGED',
    created: [1, 2],
    activity: [0, 9],
    pincode: '400050',
    into: 'cart_3',
    items: [{ product: 32, qty: 1, added: [1, 2] }],
  },
  {
    status: 'MERGED',
    created: [4],
    activity: [3],
    into: 'cart_1',
    items: [{ product: 63, qty: 1, added: [4] }],
  },
  {
    status: 'EXPIRED',
    created: [45],
    activity: [44, 2],
    expired: [14, 2],
    unpriced: true,
    items: [{ product: 6, qty: 1, added: [45] }],
  },
  // The customer closed the account a few days after leaving this cart.
  {
    status: 'EXPIRED',
    customer: 20,
    created: [26],
    activity: [25, 3],
    expired: [20, 3],
    items: [{ product: 9, qty: 1, added: [26] }],
  },
  {
    status: 'EXPIRED',
    customer: 15,
    created: [130],
    activity: [124],
    expired: [34],
    items: [{ product: 62, qty: 1, added: [130] }],
  },
];

const ARCHIVED = 5;
const SELLER_STATE = 'KA';
const GST_BP = 1_800;
const FREE_DELIVERY_FROM = rupees(10_000);
const DELIVERY_CHARGE = rupees(499);
const MIN_ORDER = rupees(499);
const LEAD_TIME_DAYS = 35;

/** Live coupons by code; DIWALI5000 expired at the end of the festive sale. */
const COUPONS: Partial<Record<string, (subtotalPaise: number) => number>> = {
  WELCOME10: (subtotal) => Math.min(Math.round(subtotal / 10), rupees(2_500)),
  FLAT3000: (subtotal) => (subtotal >= rupees(30_000) ? rupees(3_000) : 0),
};

/** Prices that moved: what a product cost before, and since when the reference price holds. */
const REPRICED: Partial<Record<string, [before: number, since: string]>> = {
  prd_1: [rupees(49_999), ago(0, 1)],
  prd_8: [rupees(1_12_999), ago(8)],
  prd_19: [rupees(25_999), ago(10)],
  prd_55: [rupees(52_999), ago(10)],
  prd_64: [rupees(12_99_999), ago(10)],
};

function priceAt(product: ProductRef, when: string): number {
  const change = REPRICED[product.id];
  return change && when < change[1] ? change[0] : product.pricePaise;
}

const madeToOrder = (product: ProductRef): boolean => product.sku.includes('HANDCARVED');

function hsnOf(product: ProductRef): string {
  if (product.categoryId === 'cat_care') return '3405';
  if (product.categoryId === 'cat_mirrors') return '7009';
  if (product.categoryId === 'cat_lamps') return '9405';
  const seats = ['cat_sofas', 'cat_accent', 'cat_dining_chairs', 'cat_swings'];
  return seats.includes(product.categoryId) ? '9401' : '9403';
}

const imageOf = (product: ProductRef): ProductImageDto => ({
  mediaId: `med_${product.image}`,
  url: mediaUrl(product.image, 400, 400),
  alt: product.name,
  width: 400,
  height: 400,
  blurhash: null,
  lqip: null,
  dominantColorHex: null,
  focalPoint: null,
  sources: [
    {
      label: 'thumb',
      format: 'svg',
      url: mediaUrl(product.image, 200, 200),
      width: 200,
      height: 200,
    },
  ],
});

/** GST included in a tax-inclusive amount (furniture, mirrors, lamps and polish: 18%). */
const includedGst = (amount: number): number =>
  amount - Math.round((amount * 10_000) / (10_000 + GST_BP));

function taxSplitOf(tax: number, intraState: boolean): TaxSplit {
  const half = Math.floor(tax / 2);
  return intraState
    ? { cgstPaise: half, sgstPaise: tax - half, igstPaise: 0 }
    : { cgstPaise: 0, sgstPaise: 0, igstPaise: tax };
}

interface Priced {
  lineId: string;
  product: ProductRef;
  qty: number;
  unitPaise: number;
}

/**
 * The pricing engine's answer for these lines: tax-inclusive prices, the coupon, delivery below
 * ₹10,000 and the rounding as cart-level components, so line totals plus components make the total.
 */
function quote(
  priced: readonly Priced[],
  coupon: string | null,
  buyerState: string | null,
  context: string,
): PriceBreakdown {
  const subtotal = sum(priced.map((entry) => entry.unitPaise * entry.qty));
  const rule = coupon ? COUPONS[coupon] : undefined;
  const discount = rule ? rule(subtotal) : 0;
  const shipping = subtotal - discount >= FREE_DELIVERY_FROM ? 0 : DELIVERY_CHARGE;
  const intraState = (buyerState ?? SELLER_STATE) === SELLER_STATE;
  const lines = priced.map((entry): LineBreakdown => {
    const total = entry.unitPaise * entry.qty;
    const tax = includedGst(total);
    const list = (entry.product.mrpPaise ?? entry.unitPaise) * entry.qty;
    return {
      lineId: entry.lineId,
      productId: entry.product.id,
      variantId: null,
      qty: entry.qty,
      baseUnitPaise: entry.unitPaise,
      unitPricePaise: entry.unitPaise,
      ...(entry.product.mrpPaise ? { listPricePaise: entry.product.mrpPaise } : {}),
      components: [
        {
          code: 'BASE',
          label: 'Base price',
          kind: 'BASE',
          amountPaise: total,
          sourceType: 'BASE_PRICE',
        },
      ],
      subtotalPaise: total,
      discountPaise: 0,
      taxablePaise: total - tax,
      taxPaise: tax,
      taxRateBp: GST_BP,
      taxSplit: taxSplitOf(tax, intraState),
      hsnCode: hsnOf(entry.product),
      totalPaise: total,
      savingsPaise: list - total,
      savingsPercentBp: list > 0 ? Math.round(((list - total) * 10_000) / list) : 0,
      isMadeToOrder: madeToOrder(entry.product),
      ...(madeToOrder(entry.product) ? { leadTimeDays: LEAD_TIME_DAYS } : {}),
    };
  });
  // Cart-level components (the contract's words): the coupon, delivery and rounding.
  const components: PriceComponent[] = [];
  if (discount > 0) {
    components.push({
      code: `COUPON_${coupon}`,
      label: `Coupon ${coupon}`,
      kind: 'COUPON',
      amountPaise: -discount,
      sourceType: 'COUPON',
    });
  }
  if (shipping > 0) {
    components.push({
      code: 'SHIPPING_STANDARD',
      label: 'Standard delivery',
      kind: 'SHIPPING',
      amountPaise: shipping,
      sourceType: 'SHIPPING_RATE',
    });
  }
  const unrounded = subtotal - discount + shipping;
  const grand = Math.round(unrounded / 100) * 100;
  if (grand !== unrounded) {
    components.push({
      code: 'ROUNDING',
      label: 'Rounded to the rupee',
      kind: 'ROUNDING',
      amountPaise: grand - unrounded,
      sourceType: 'ROUNDING',
    });
  }
  // GST is charged on what is paid: the coupon lowers it, delivery carries its own.
  const tax = includedGst(subtotal - discount) + includedGst(shipping);
  return {
    currency: 'INR',
    lines,
    components,
    subtotalPaise: subtotal,
    discountPaise: discount,
    shippingPaise: shipping,
    taxPaise: tax,
    taxSplit: taxSplitOf(tax, intraState),
    roundingPaise: grand - unrounded,
    grandTotalPaise: grand,
    totalSavingsPaise: sum(lines.map((line) => line.savingsPaise)) + discount,
    ...(discount > 0 && coupon ? { appliedCouponCode: coupon } : {}),
    appliedRuleIds: [],
    placeOfSupply: {
      sellerStateCode: SELLER_STATE,
      buyerStateCode: buyerState ?? SELLER_STATE,
      isIntraState: intraState,
      isFallback: buyerState === null,
    },
    pricesIncludeTax: true,
    calculatedAt: ago(0),
    engineVersion: 3,
    contextHash: hexOf(`${context}:${grand}`),
  };
}

interface Entry {
  item: Item;
  position: number;
  product: ProductRef;
  lineId: string;
}

function lineOf(entry: Entry, seenAt: string): CartLineDto {
  const { item, product } = entry;
  const total = product.pricePaise * item.qty;
  const sold = product.stage !== ARCHIVED;
  return {
    id: entry.lineId,
    lineKey: hexOf(`${product.id}|||`),
    productId: product.id,
    productSlug: product.slug,
    variantId: null,
    sku: product.sku,
    name: product.name,
    variantName: null,
    qty: item.qty,
    saveState: item.later ? 'SAVED_FOR_LATER' : 'IN_CART',
    position: entry.position,
    note: item.note ?? null,
    image: imageOf(product),
    options: [],
    unitPricePaise: product.pricePaise,
    listPricePaise: product.mrpPaise,
    subtotalPaise: total,
    discountPaise: 0,
    taxPaise: includedGst(total),
    totalPaise: total,
    savingsPaise: product.mrpPaise ? (product.mrpPaise - product.pricePaise) * item.qty : 0,
    addedUnitPricePaise: priceAt(product, at(item.added)),
    lastUnitPricePaise: priceAt(product, seenAt),
    addedAt: at(item.added),
    availableQty: sold ? product.stock : 0,
    inStock: sold && product.stock > 0,
    isMadeToOrder: madeToOrder(product),
    leadTimeDays: madeToOrder(product) ? LEAD_TIME_DAYS : null,
    minOrderQty: 1,
    maxOrderQty: product.id === 'prd_63' ? 10 : null,
    allowCustomization: madeToOrder(product),
    // A-049: an archived piece can no longer be bought; BC-78: always sent since 11 Dec.
    availability: sold ? 'AVAILABLE' : 'UNAVAILABLE',
    manufacturedInHouse: madeToOrder(product),
  };
}

/** What the cart validator reports for a cart a shopper can still check out. */
function issuesOf(
  lines: readonly { line: CartLineDto; product: ProductRef }[],
  coupon: string | null,
  breakdown: PriceBreakdown | null,
): CartIssueDto[] {
  const issues: CartIssueDto[] = [];
  for (const { line, product } of lines) {
    if (line.saveState !== 'IN_CART') continue;
    if (product.stage === ARCHIVED) {
      issues.push({
        lineId: line.id,
        code: 'UNAVAILABLE',
        severity: 'BLOCKING',
        message: `${line.name} is no longer sold. Remove it to check out.`,
      });
      continue;
    }
    if (!line.isMadeToOrder && product.stock === 0) {
      issues.push({
        lineId: line.id,
        code: 'OUT_OF_STOCK',
        severity: 'BLOCKING',
        message: `${line.name} is out of stock.`,
        availableQty: 0,
      });
    } else if (!line.isMadeToOrder && line.qty > product.stock) {
      issues.push({
        lineId: line.id,
        code: 'INSUFFICIENT_STOCK',
        severity: 'BLOCKING',
        message: `Only ${product.stock} of ${line.name} left: lower the quantity to ${product.stock}.`,
        suggestedQty: product.stock,
        availableQty: product.stock,
      });
    }
    const seen = line.lastUnitPricePaise ?? line.addedUnitPricePaise;
    if (seen !== line.unitPricePaise) {
      const cheaper = line.unitPricePaise < seen;
      issues.push({
        lineId: line.id,
        code: 'PRICE_CHANGED',
        severity: cheaper ? 'INFO' : 'WARNING',
        message: `${line.name} ${cheaper ? 'is cheaper' : 'costs more'} now: ${inr(seen)} → ${inr(line.unitPricePaise)}.`,
        meta: { previousUnitPricePaise: seen, currentUnitPricePaise: line.unitPricePaise },
      });
    }
    if (line.isMadeToOrder) {
      issues.push({
        lineId: line.id,
        code: 'MADE_TO_ORDER',
        severity: 'INFO',
        message: `${line.name} is made to order: dispatched in about ${LEAD_TIME_DAYS} days.`,
      });
    }
  }
  if (coupon && !COUPONS[coupon]) {
    issues.push({
      lineId: null,
      code: 'COUPON_INVALID',
      severity: 'WARNING',
      message: `Coupon ${coupon} has expired, so it was not applied.`,
    });
  }
  if (breakdown && breakdown.subtotalPaise < MIN_ORDER) {
    issues.push({
      lineId: null,
      code: 'BELOW_MIN_ORDER_VALUE',
      severity: 'BLOCKING',
      message: `Add ${inr(MIN_ORDER - breakdown.subtotalPaise)} more to check out: the minimum order is ${inr(MIN_ORDER)}.`,
    });
  }
  return issues;
}

function eventsOf(id: string, basket: Basket): CartEventDto[] {
  const events: [type: CartEventType, at: string, payload: Record<string, unknown> | null][] = [
    ['CREATED', at(basket.created), null],
  ];
  if (basket.pincode) events.push(['PINCODE_SET', at(basket.created), { pincode: basket.pincode }]);
  for (const item of basket.items) {
    const product = productNo(item.product);
    events.push([
      'ITEM_ADDED',
      at(item.added),
      { productId: product.id, sku: product.sku, qty: item.qty },
    ]);
    if (item.later) events.push(['SAVED_FOR_LATER', at(item.added), { productId: product.id }]);
  }
  if (basket.mergedFrom) {
    events.push(['MERGED_IN', at(basket.mergedFrom[1]), { fromCartId: basket.mergedFrom[0] }]);
  }
  if (basket.coupon) {
    events.push([
      'COUPON_APPLIED',
      at(basket.couponAt ?? basket.activity),
      { code: basket.coupon },
    ]);
  }
  const [days, hours = 0] = basket.activity;
  if (basket.status === 'ABANDONED') events.push(['ABANDONED', ago(days - 3, hours), null]);
  if (basket.status === 'CONVERTED') {
    events.push(['CONVERTED', at(basket.activity), { orderId: basket.order }]);
  }
  if (basket.status === 'MERGED') {
    events.push(['MERGED_OUT', at(basket.activity), { intoCartId: basket.into }]);
  }
  if (basket.status === 'EXPIRED')
    events.push(['EXPIRED', at(basket.expired ?? basket.activity), null]);
  return events
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([type, createdAt, payload], index) => ({
      id: `${id}_e${index + 1}`,
      type,
      payload,
      createdAt,
    }));
}

function cartOf(n: number, basket: Basket): AdminCartDetailDto {
  const id = `cart_${n}`;
  const ref = basket.customer ? CUSTOMERS[basket.customer - 1] : undefined;
  const pincode = basket.pincode ?? ref?.pincode ?? null;
  const buyerState =
    ref?.stateCode ?? CUSTOMERS.find((c) => c.pincode === pincode)?.stateCode ?? null;
  const lastActivityAt = at(basket.activity);
  const coupon = basket.coupon ?? null;
  const entries: Entry[] = basket.items.map((item, position) => ({
    item,
    position,
    product: productNo(item.product),
    lineId: `${id}_l${position + 1}`,
  }));
  const inCart = entries.filter((entry) => !entry.item.later);
  const sellable = inCart.filter((entry) => entry.product.stage !== ARCHIVED);
  const priced = (entry: Entry, unitPaise: number): Priced => ({
    lineId: entry.lineId,
    product: entry.product,
    qty: entry.item.qty,
    unitPaise,
  });
  // A live re-quote at today's prices, and the total the shopper was last shown.
  const breakdown =
    basket.unpriced || sellable.length === 0
      ? null
      : quote(
          sellable.map((entry) => priced(entry, entry.product.pricePaise)),
          coupon,
          buyerState,
          `${id}:now`,
        );
  const lastQuote =
    inCart.length === 0
      ? null
      : quote(
          inCart.map((entry) => priced(entry, priceAt(entry.product, lastActivityAt))),
          coupon,
          buyerState,
          `${id}:last`,
        );
  const lines = entries.map((entry) => ({
    line: lineOf(entry, lastActivityAt),
    product: entry.product,
  }));
  const open = basket.status === 'ACTIVE' || basket.status === 'ABANDONED';
  return {
    id,
    status: basket.status,
    customerId: ref?.id ?? null,
    customerName: ref?.name ?? null,
    customerEmail: ref?.email ?? null,
    isGuest: !ref,
    itemCount: inCart.length,
    quantityTotal: sum(inCart.map((entry) => entry.item.qty)),
    lastQuotedTotalPaise: lastQuote?.grandTotalPaise ?? null,
    couponCode: coupon,
    pincode,
    lastActivityAt,
    ageHours: basket.created[0] * 24 + (basket.created[1] ?? 0),
    createdAt: at(basket.created),
    lines: lines.map(({ line }) => line),
    breakdown,
    issues: open ? issuesOf(lines, coupon, breakdown) : [],
    events: eventsOf(id, basket),
    mergedIntoCartId: basket.into ?? null,
    convertedOrderId: basket.order ?? null,
  };
}

/** The clean-up sweep marks a cart; it never deletes one. */
function closed(cart: AdminCartDetailDto, status: 'ABANDONED' | 'EXPIRED'): AdminCartDetailDto {
  const event: CartEventDto = {
    id: `${cart.id}_e${cart.events.length + 1}`,
    type: status,
    payload: { by: 'cleanup' },
    createdAt: ago(0),
  };
  return {
    ...cart,
    status,
    issues: status === 'EXPIRED' ? [] : cart.issues,
    events: [...cart.events, event],
  };
}

const rowOf = (cart: AdminCartDetailDto): AdminCartRowDto => ({
  id: cart.id,
  status: cart.status,
  customerId: cart.customerId,
  customerName: cart.customerName,
  customerEmail: cart.customerEmail,
  isGuest: cart.isGuest,
  itemCount: cart.itemCount,
  quantityTotal: cart.quantityTotal,
  lastQuotedTotalPaise: cart.lastQuotedTotalPaise,
  couponCode: cart.couponCode,
  pincode: cart.pincode,
  lastActivityAt: cart.lastActivityAt,
  ageHours: cart.ageHours,
  createdAt: cart.createdAt,
});

const CART_ORDER: Record<string, (row: AdminCartRowDto) => string | number> = {
  lastActivityAt: (row) => row.lastActivityAt,
  createdAt: (row) => row.createdAt,
  lastQuotedTotalPaise: (row) => row.lastQuotedTotalPaise ?? -1,
  itemCount: (row) => row.itemCount,
  quantityTotal: (row) => row.quantityTotal,
  ageHours: (row) => row.ageHours,
};

function cartStatsOf(carts: readonly AdminCartDetailDto[]): AdminCartStatsDto {
  const count = (status: CartStatus) => carts.filter((cart) => cart.status === status).length;
  const totals = {
    active: count('ACTIVE'),
    abandoned: count('ABANDONED'),
    converted: count('CONVERTED'),
    merged: count('MERGED'),
    expired: count('EXPIRED'),
  };
  const valueOf = (list: readonly AdminCartDetailDto[]) =>
    sum(list.map((cart) => cart.lastQuotedTotalPaise ?? 0));
  // A merged cart's lines live on in the cart it joined: count them once.
  const valued = carts.filter((c) => c.lastQuotedTotalPaise !== null && c.status !== 'MERGED');
  const left = new Map<string, { name: string; sku: string; carts: number; quantity: number }>();
  for (const cart of carts.filter((c) => c.status === 'ABANDONED')) {
    for (const line of cart.lines.filter((l) => l.saveState === 'IN_CART')) {
      const seen = left.get(line.productId);
      left.set(line.productId, {
        name: line.name,
        sku: line.sku,
        carts: (seen?.carts ?? 0) + 1,
        quantity: (seen?.quantity ?? 0) + line.qty,
      });
    }
  }
  const decided = totals.abandoned + totals.converted;
  return {
    totals,
    abandonmentRateBp: decided > 0 ? Math.round((totals.abandoned * 10_000) / decided) : 0,
    averageValuePaise: valued.length > 0 ? Math.round(valueOf(valued) / valued.length) : 0,
    activeValuePaise: valueOf(carts.filter((cart) => cart.status === 'ACTIVE')),
    topAbandonedProducts: [...left.entries()]
      .map(([productId, product]) => ({ productId, ...product }))
      .sort((a, b) => b.carts - a.carts || b.quantity - a.quantity || a.name.localeCompare(b.name))
      .slice(0, 5),
  };
}

/* ---------------------------------------------------------------- wishlists */

interface Saved {
  product: ProductRef;
  addedAt: string;
  addedPricePaise: number;
}

interface Wishlist {
  id: string;
  customerId: string;
  name: string;
  isPublic: boolean;
  items: Saved[];
}

/** Products many shoppers save. */
const FAVOURITES = [64, 1, 49, 7, 19, 55, 2, 14, 33, 39];
const WISHERS = [
  1, 2, 3, 4, 6, 7, 8, 9, 10, 12, 13, 15, 16, 17, 18, 19, 21, 23, 25, 26, 27, 28, 29, 32, 34, 36,
];
const NAMED_LISTS: [customer: number, name: string, isPublic: boolean, products: number[]][] = [
  [1, 'New flat: living room', true, [33, 3, 32, 31]],
  [7, 'Haveli lobby shortlist', true, [64, 21, 37, 15]],
  [10, 'Pooja room ideas', false, [15, 9, 25]],
  [26, 'Wedding gifts', true, [63, 31, 25]],
];

function createWishlists(): Wishlist[] {
  const live = PRODUCTS.filter((product) => product.stage <= 2);
  const saved = (product: ProductRef, days: number, hours: number): Saved => {
    const addedAt = ago(days, hours);
    return { product, addedAt, addedPricePaise: priceAt(product, addedAt) };
  };
  const lists: Wishlist[] = WISHERS.map((n, i) => {
    const products = new Set<ProductRef>([
      productNo(pick(FAVOURITES, i)),
      productNo(pick(FAVOURITES, i * 3 + 1)),
      pick(live, i * 7 + 3),
      ...(i % 3 === 0 ? [pick(live, i * 5 + 11)] : []),
      ...(i % 4 === 1 ? [pick(live, i * 11 + 2), pick(live, i + 20)] : []),
    ]);
    return {
      id: `wl_${i + 1}`,
      customerId: `cus_${n}`,
      name: 'My wishlist',
      isPublic: false,
      items: [...products].map((product, k) =>
        saved(product, 2 + ((i * 17 + k * 29) % 80), (i + k) % 12),
      ),
    };
  });
  NAMED_LISTS.forEach(([n, name, isPublic, products], i) => {
    lists.push({
      id: `wl_${WISHERS.length + i + 1}`,
      customerId: `cus_${n}`,
      name,
      isPublic,
      items: products.map((product, k) => saved(productNo(product), 3 + i * 9 + k, k)),
    });
  });
  return lists;
}

function wishlistStatsOf(lists: readonly Wishlist[]): AdminWishlistStatsDto {
  const items = lists.flatMap((list) => list.items);
  const counts = new Map<ProductRef, number>();
  const drops = new Map<ProductRef, { added: number; watchers: number }>();
  for (const item of items) {
    counts.set(item.product, (counts.get(item.product) ?? 0) + 1);
    if (item.product.pricePaise < item.addedPricePaise) {
      const drop = drops.get(item.product);
      drops.set(item.product, {
        added: Math.max(drop?.added ?? 0, item.addedPricePaise),
        watchers: (drop?.watchers ?? 0) + 1,
      });
    }
  }
  return {
    mostWishlisted: [...counts.entries()]
      .sort(([a, x], [b, y]) => y - x || a.name.localeCompare(b.name))
      .slice(0, 8)
      .map(([product, count]) => ({
        productId: product.id,
        name: product.name,
        sku: product.sku,
        count,
      })),
    priceDropCandidates: [...drops.entries()]
      .map(([product, drop]) => ({
        productId: product.id,
        name: product.name,
        addedPricePaise: drop.added,
        currentPricePaise: product.pricePaise,
        dropPaise: drop.added - product.pricePaise,
        watchers: drop.watchers,
      }))
      .sort((a, b) => b.watchers - a.watchers || b.dropPaise - a.dropPaise),
    totals: {
      lists: lists.length,
      items: items.length,
      publicLists: lists.filter((list) => list.isPublic).length,
    },
  };
}

/* ---------------------------------------------------------------- enquiries */

/** Active admins whose role can read enquiries (`GET /admin/enquiries/assignees`), by name. */
const ASSIGNEES: Assignee[] = ADMINS.filter(
  (admin) =>
    admin.status === 'ACTIVE' &&
    ['SUPER_ADMIN', 'ADMIN', 'ORDER_MANAGER', 'CONTENT_MANAGER', 'AUDITOR'].includes(
      admin.roleCode,
    ),
)
  .map(({ id, name }) => ({ id, name }))
  .sort((a, b) => a.name.localeCompare(b.name));

/** Someone who is not a customer: spam, mostly. */
interface Stranger {
  name: string;
  email: string | null;
  phone: string | null;
}

interface Lead {
  form: string;
  status: EnquiryStatus;
  /** cus_n, or a stranger. */
  from: number | Stranger;
  /** Sent while signed out (or unable to sign in): no customer id. */
  signedOut?: boolean;
  /** Only this contact was given. */
  only?: 'email' | 'phone';
  at: string;
  updated?: string;
  /** Where the work is, when it is not the customer's own city. */
  site?: [city: string, pincode: string];
  company?: string;
  message: string;
  quantity?: number;
  /** Rupees. */
  budget?: number;
  category?: string;
  product?: number;
  details?: Record<string, string | number | boolean>;
  assignee?: string;
  note?: string;
  version?: number;
}

const SEO_SPAMMER: Stranger = {
  name: 'Digital Growth Experts',
  email: 'rank.booster@seo-growth.example',
  phone: null,
};

const LEADS: Lead[] = [
  /* ------------------------------------------------------------ contract work */
  {
    form: 'contract-work',
    status: 'QUOTED',
    from: 7,
    site: ['Udaipur', '313001'],
    company: 'Rathore Haveli Hotels Pvt. Ltd.',
    at: ago(19, 3),
    updated: ago(5, 1),
    message:
      'We are restoring a 42-room heritage haveli on Lake Pichola as a boutique hotel and need furniture for every room, the lobby and a rooftop restaurant: carved sheesham beds, writing desks, luggage racks, lounge chairs and about 60 dining chairs. We want a Rajasthani look with antique brass fittings. Can your team visit the site and quote?',
    quantity: 42,
    budget: 1_20_00_000,
    details: {
      projectType: 'Heritage hotel',
      roomCount: 42,
      includesLobby: true,
      restaurantCovers: 60,
      woodPreference: 'Sheesham',
      finish: 'Antique walnut, brass fittings',
      targetOpening: 'September 2027',
      siteVisitRequested: true,
    },
    assignee: 'adm_2',
    note: 'Site visit done 28 Nov with Farhan. Quote CW-Q-2611-014 sent 2 Dec: ₹1.14 crore for 42 rooms, lobby and restaurant, 16 weeks. Client wants a sample bed in antique walnut before signing; follow up on 10 Dec.',
    version: 5,
  },
  {
    form: 'contract-work',
    status: 'NEW',
    from: 17,
    signedOut: true,
    company: 'DeskHive Coworking',
    at: ago(0, 3),
    message:
      'Opening a 120-seat co-working floor in Whitefield in February. Looking for long desks, phone-booth stools, two boardroom tables and lounge seating in light acacia. Please share a catalogue and lead times.',
    quantity: 120,
    budget: 38_00_000,
    details: { projectType: 'Co-working space', seats: 120, meetingRooms: 2 },
  },
  {
    form: 'contract-work',
    status: 'CONTACTED',
    from: 26,
    company: 'Marine Drive Café',
    at: ago(6, 2),
    updated: ago(4, 5),
    message:
      'We are refitting our café on Marine Drive: 18 tables (two-seaters and four-seaters) and 64 chairs that can take the sea air. Teak preferred. We open again on 15 January.',
    quantity: 82,
    budget: 14_50_000,
    details: { projectType: 'Café', tables: 18, chairs: 64, outdoorSeating: true },
    assignee: 'adm_5',
    note: 'Called on 3 Dec. Sent teak and acacia finish samples by courier; she wants a quote with outdoor-grade lacquer.',
    version: 3,
  },
  {
    form: 'contract-work',
    status: 'QUOTED',
    from: 13,
    company: 'Shri Vidya Niketan Senior Secondary School',
    at: ago(28, 4),
    updated: ago(9),
    message:
      "Our new library needs 40 reading tables for four students each, 12 tall bookshelves and a librarian's counter. Furniture must be sturdy and without sharp corners.",
    quantity: 53,
    budget: 18_00_000,
    details: {
      projectType: 'School library',
      readingTables: 40,
      bookshelves: 12,
      deliveryBy: 'Before the April 2027 session',
    },
    assignee: 'adm_2',
    note: 'Quoted ₹16.4 lakh (CW-Q-2611-009) in mango wood with rounded corners. The principal’s committee meets on 15 Dec.',
    version: 4,
  },
  {
    form: 'contract-work',
    status: 'CONTACTED',
    from: 4,
    company: 'Sanjeevani Multispeciality Hospital',
    at: ago(11, 6),
    updated: ago(8),
    message:
      'We need waiting-area benches for 150 people across three floors, plus 20 side tables. Upholstery must be wipe-clean and the frames must not have gaps where dirt collects.',
    quantity: 170,
    budget: 22_00_000,
    details: {
      projectType: 'Hospital waiting area',
      seatingCapacity: 150,
      floors: 3,
      fabric: 'Wipe-clean leatherette',
    },
    assignee: 'adm_1',
    note: 'Their infection-control team wants a sample bench. Asked the workshop for a three-seater prototype by 20 Dec.',
    version: 2,
  },
  {
    form: 'contract-work',
    status: 'NEW',
    from: 15,
    company: 'Brahmaputra View Homestay',
    at: ago(1, 4),
    message:
      'Eight-room homestay near Uzan Bazar. We need beds, side tables, wardrobes and a dining set for 12. Budget is tight; simple designs are fine.',
    quantity: 8,
    budget: 9_00_000,
    details: { projectType: 'Homestay', roomCount: 8, diningSeats: 12 },
  },
  {
    form: 'contract-work',
    status: 'QUOTED',
    from: 21,
    company: 'Aparna Skyline Developers',
    at: ago(35),
    updated: ago(12, 2),
    message:
      'We need two fully furnished 3 BHK show flats for our new tower in Kondapur by mid-January: living, dining and bedrooms, staged for buyers.',
    quantity: 2,
    budget: 16_00_000,
    details: { projectType: 'Builder show flats', flats: 2, bhk: 3, handoverBy: '15 January 2027' },
    assignee: 'adm_2',
    note: 'Quote sent for both flats at ₹14.8 lakh with a buy-back option on the show furniture. Waiting for their marketing head.',
    version: 4,
  },
  {
    form: 'contract-work',
    status: 'CLOSED',
    from: 22,
    signedOut: true,
    company: 'Kalyani Forge Ltd.',
    at: ago(96),
    updated: ago(61),
    message:
      'Our corporate guest house in Koregaon Park has six rooms and needs complete furniture, including a six-seater dining table and a study desk in every room.',
    quantity: 6,
    budget: 11_00_000,
    details: { projectType: 'Corporate guest house', roomCount: 6 },
    assignee: 'adm_6',
    note: 'Won: they ordered through the storefront (two orders) after the quote. Closed.',
    version: 6,
  },
  {
    form: 'contract-work',
    status: 'CONTACTED',
    from: 27,
    company: 'Awadh Mahal Banquets',
    at: ago(4, 7),
    updated: ago(2, 1),
    message:
      'We are replacing the chairs and round tables in our banquet hall: 300 chairs and 30 round tables for ten. They must stack and survive weddings every weekend.',
    quantity: 330,
    budget: 21_00_000,
    details: { projectType: 'Banquet hall', chairs: 300, roundTables: 30, stackable: true },
    assignee: 'adm_4',
    note: 'A stackable sheesham frame is not possible; offered acacia with a steel core. Call again on Monday.',
    version: 2,
  },
  {
    form: 'contract-work',
    status: 'CLOSED',
    from: 28,
    company: 'Malhotra Dental Studio',
    at: ago(70),
    updated: ago(48),
    message:
      'Reception desk, waiting sofas and storage for three treatment cabins in our new clinic in Sector 9.',
    quantity: 9,
    budget: 4_50_000,
    assignee: 'adm_5',
    note: 'Lost: went with a local carpenter on price. Keep for the second branch next year.',
    version: 4,
  },
  {
    form: 'contract-work',
    status: 'QUOTED',
    from: 25,
    company: 'Hotel Pink Pearl',
    at: ago(23, 5),
    updated: ago(14),
    message:
      'Refurbishing 24 rooms of our hotel near MI Road: beds, wardrobes, luggage racks and a writing desk per room. We would like to reuse the old brass handles.',
    quantity: 24,
    budget: 30_00_000,
    details: { projectType: 'Hotel refurbishment', roomCount: 24, reuseFittings: true },
    assignee: 'adm_2',
    note: 'Quoted ₹27.6 lakh, 12 weeks. Refitting their brass handles adds ₹400 a piece.',
    version: 3,
  },
  {
    form: 'contract-work',
    status: 'NEW',
    from: 14,
    signedOut: true,
    company: 'Kalinga Residency',
    at: ago(2, 1),
    message:
      'Student hostel with 200 beds in Patia. We need single beds with under-bed storage, study tables and shared wardrobes. Please send per-bed pricing.',
    quantity: 200,
    budget: 40_00_000,
    details: { projectType: 'Student hostel', beds: 200, studyTables: 200 },
  },
  {
    form: 'contract-work',
    status: 'CONTACTED',
    from: 16,
    company: 'Chamundi Hills Retreat',
    at: ago(16, 2),
    updated: ago(10),
    message:
      'The 16 cottages at our resort need verandah swings, beds and a carved reception counter. Weather-proof finish, please.',
    quantity: 16,
    budget: 26_00_000,
    details: { projectType: 'Resort', cottages: 16, outdoorFurniture: true },
    assignee: 'adm_5',
    note: 'Sent swing chair options. She asked for a video call with the carver.',
    version: 2,
  },
  {
    form: 'contract-work',
    status: 'QUOTED',
    from: 23,
    company: 'Tiwari & Sons, Chartered Accountants',
    at: ago(30, 2),
    updated: ago(21),
    message:
      'Office in Salt Lake Sector V: 22 workstations, three cabins and a conference table for ten.',
    quantity: 26,
    budget: 12_00_000,
    details: { projectType: 'Office', workstations: 22, cabins: 3 },
    assignee: 'adm_4',
    note: 'Quote CW-Q-2611-003 sent: ₹10.9 lakh. Asked for 10% off for a cheque payment; not approved yet.',
    version: 4,
  },
  {
    form: 'contract-work',
    status: 'CLOSED',
    from: 32,
    company: 'Prana Yoga Shala',
    at: ago(52),
    updated: ago(31),
    message: 'Low benches, shoe racks and cubbies for 40 students at our yoga studio.',
    quantity: 40,
    budget: 2_80_000,
    assignee: 'adm_5',
    note: 'Won. Delivered on 5 Nov; she shared photos for our Instagram.',
    version: 5,
  },
  {
    form: 'contract-work',
    status: 'NEW',
    from: 33,
    signedOut: true,
    company: 'Irfan Stays',
    at: ago(0, 1),
    message:
      'Ten studio apartments for short stays in Koramangala. Each needs a compact bed, a sofa-cum-bed, a dining nook and a TV unit.',
    quantity: 10,
    budget: 15_00_000,
    details: { projectType: 'Serviced apartments', units: 10 },
  },
  {
    form: 'contract-work',
    status: 'CONTACTED',
    from: 12,
    company: 'The Brew Room',
    at: ago(9, 3),
    updated: ago(7),
    message:
      'Café-bar in Sector 26: a long bar counter in reclaimed teak, 14 bar stools and 10 tables.',
    quantity: 25,
    budget: 8_50_000,
    details: { projectType: 'Café-bar', barStools: 14, tables: 10, reclaimedWood: true },
    assignee: 'adm_1',
    note: 'Reclaimed teak is available from the Saharanpur yard. Waiting for measurements.',
    version: 2,
  },
  {
    form: 'contract-work',
    status: 'QUOTED',
    from: 29,
    signedOut: true,
    company: 'Narmada Business Hotel',
    at: ago(44),
    updated: ago(26),
    message:
      '30 rooms, simple and durable: a bed, a wardrobe and a desk in each. We need GST invoices for input credit.',
    quantity: 30,
    budget: 24_00_000,
    details: { projectType: 'Business hotel', roomCount: 30, gstInvoiceRequired: true },
    assignee: 'adm_2',
    note: 'Quoted ₹22.1 lakh with GST invoices. The owner wants delivery staggered over two months.',
    version: 3,
  },
  {
    form: 'contract-work',
    status: 'NEW',
    from: 24,
    signedOut: true,
    company: 'Little Lotus Preschool',
    at: ago(3, 2),
    message:
      'Child-height tables and chairs for 60 children, low open shelves and a reading corner. A non-toxic finish is a must.',
    quantity: 60,
    budget: 3_50_000,
    details: { projectType: 'Preschool', children: 60, nonToxicFinish: true },
  },
  {
    form: 'contract-work',
    status: 'CLOSED',
    from: 9,
    company: 'Amer Courtyard Weddings',
    at: ago(82),
    updated: ago(55),
    message: '40 carved chairs and two raja-rani thrones for our mandap set-up.',
    quantity: 42,
    budget: 6_00_000,
    assignee: 'adm_4',
    note: 'Won: both payments received. The thrones were made to order in six weeks.',
    version: 6,
  },
  {
    form: 'contract-work',
    status: 'CONTACTED',
    from: 5,
    signedOut: true,
    company: 'Kulkarni Infotech',
    at: ago(21, 6),
    updated: ago(19),
    message: '40 workstations and two meeting rooms for our office in HITEC City.',
    quantity: 42,
    budget: 14_00_000,
    details: { projectType: 'Office', workstations: 40, meetingRooms: 2 },
    assignee: 'adm_4',
    note: 'His customer account is blocked for refusing COD orders: insist on an advance if this goes ahead.',
    version: 2,
  },
  {
    form: 'contract-work',
    status: 'SPAM',
    from: SEO_SPAMMER,
    at: ago(5, 3),
    updated: ago(5),
    message:
      'Dear Sir/Madam, we will get your website on the 1st page of Google in 7 days. 100% guaranteed results. Reply for a FREE audit!!!',
    version: 2,
  },
  {
    form: 'contract-work',
    status: 'SPAM',
    from: { name: 'Ramesh Timber Traders', email: null, phone: '+91 90000 12345' },
    at: ago(31, 4),
    updated: ago(30),
    message: 'We supply teak and sal logs in bulk, 500 CFT minimum. Best rates. Call now.',
    version: 2,
  },
  {
    form: 'contract-work',
    status: 'QUOTED',
    from: 2,
    company: 'Carter Road Co-living',
    at: ago(39),
    updated: ago(17),
    message:
      '14 rooms in a co-living building off Carter Road: a bed, wardrobe, desk and chair per room, plus a common lounge.',
    quantity: 14,
    budget: 13_00_000,
    assignee: 'adm_5',
    note: 'Quoted ₹12.2 lakh. She asked to swap the wardrobes for open racks to save cost; revised quote pending.',
    version: 4,
  },
  {
    form: 'contract-work',
    status: 'CLOSED',
    from: 18,
    company: 'Kavya’s Bake House',
    at: ago(120),
    updated: ago(101),
    message: '10 tables and 36 chairs for a bakery café in Bandra West.',
    quantity: 46,
    budget: 3_00_000,
    assignee: 'adm_5',
    note: 'Lost on budget: she went with ready-made metal chairs.',
    version: 4,
  },
  {
    form: 'contract-work',
    status: 'NEW',
    from: 35,
    signedOut: true,
    company: 'Swaminathan Eye Care',
    at: ago(0, 6),
    message:
      'Reception counter, 20 waiting chairs and cabinets for the optometry room of our clinic in Defence Colony.',
    quantity: 22,
    budget: 5_00_000,
  },
  {
    form: 'contract-work',
    status: 'CONTACTED',
    from: 1,
    company: 'Mehta Design Studio',
    at: ago(13, 2),
    updated: ago(11),
    message:
      'We are moving our studio to Whitefield: 12 workstations, a ten-seater conference table in sheesham and a pantry counter.',
    quantity: 14,
    budget: 9_00_000,
    details: { projectType: 'Design studio', workstations: 12, conferenceSeats: 10 },
    assignee: 'adm_1',
    note: 'Existing customer (two orders). Offered the trade discount; he wants to see the conference table at the Bengaluru store.',
    version: 3,
  },

  /* --------------------------------------------------------------- bulk orders */
  {
    form: 'bulk-order',
    status: 'QUOTED',
    from: 19,
    site: ['Gurugram', '122002'],
    company: 'Verma & Associates LLP',
    product: 44,
    at: ago(8, 2),
    updated: ago(3, 4),
    message:
      'We are fitting out our new office in Cyber City, Gurugram, and would like 60 Aranya Rosewood Study Desks (the site shows them out of stock) with matching chairs. Can you make them in six weeks and deliver to the 9th floor?',
    quantity: 60,
    budget: 24_00_000,
    details: { deliveryFloor: 9, liftAvailable: true, chairsNeeded: 60, gstInvoiceRequired: true },
    assignee: 'adm_4',
    note: 'The workshop can make 60 desks in seven weeks. Quoted ₹21.6 lakh with chairs; their GSTIN 06AAFFV1234K1Z9 is noted for the invoice.',
    version: 4,
  },
  {
    form: 'bulk-order',
    status: 'CONTACTED',
    from: 8,
    company: 'Sheikh Hospitality',
    product: 9,
    at: ago(10, 1),
    updated: ago(6),
    message: 'We need 40 Saanjh bedside tables for our hotel in Bodakdev. Is there a bulk price?',
    quantity: 40,
    budget: 4_20_000,
    assignee: 'adm_4',
    note: 'Offered a 12% bulk discount; waiting for the purchase order.',
    version: 2,
  },
  {
    form: 'bulk-order',
    status: 'NEW',
    from: 34,
    company: 'Glow Salon & Spa',
    product: 31,
    at: ago(0, 9),
    message: '25 wall mirrors for our salons across Mumbai. Can you fix them on site?',
    quantity: 25,
  },
  {
    form: 'bulk-order',
    status: 'QUOTED',
    from: 3,
    company: 'Shah Caterers',
    product: 43,
    at: ago(26),
    updated: ago(15),
    message:
      'We need 120 dining chairs (60 sets of two) for a staff canteen in Okhla. They will be used every day.',
    quantity: 60,
    budget: 13_00_000,
    assignee: 'adm_4',
    note: 'Quoted ₹12.1 lakh. They asked for anti-scratch glides on every leg.',
    version: 3,
  },
  {
    form: 'bulk-order',
    status: 'CLOSED',
    from: 6,
    company: 'Nest Coworking',
    product: 3,
    at: ago(58),
    updated: ago(40),
    message: '15 coffee tables for the lounges of our two co-working spaces in Pune.',
    quantity: 15,
    budget: 4_00_000,
    assignee: 'adm_2',
    note: 'Won. Delivered in two lots.',
    version: 5,
  },
  {
    form: 'bulk-order',
    status: 'CLOSED',
    from: 11,
    signedOut: true,
    company: 'Kaur Associates',
    product: 63,
    at: ago(48),
    updated: ago(37),
    message:
      '200 wood care kits as Diwali gifts for our clients, with our logo on the box if possible.',
    quantity: 200,
    budget: 20_000,
    assignee: 'adm_5',
    note: 'Logo sleeves were not possible this year; she bought 200 kits without branding. Closed.',
    version: 4,
  },
  {
    form: 'bulk-order',
    status: 'NEW',
    from: 36,
    company: 'Trivedi College of Nursing',
    product: 55,
    at: ago(1, 1),
    message:
      '30 queen beds for staff quarters in Besant Nagar. Please quote with delivery and installation.',
    quantity: 30,
    budget: 15_00_000,
  },
  {
    form: 'bulk-order',
    status: 'SPAM',
    from: { name: 'Global Furniture Export Co.', email: 'sales@cheap-chairs.example', phone: null },
    at: ago(17, 4),
    updated: ago(17),
    message: 'We export 1000+ plastic chairs every month at factory price. Become our dealer!!',
    version: 2,
  },

  /* ---------------------------------------------------------- custom furniture */
  {
    form: 'custom-furniture',
    status: 'CONTACTED',
    from: 10,
    at: ago(7, 5),
    updated: ago(5, 2),
    message:
      'I would like a hand-carved rosewood pooja mandir, about 4 ft wide and 6 ft tall, with a Gajalakshmi panel at the top, small bells and two drawers for lamps and incense.',
    quantity: 1,
    budget: 3_50_000,
    details: {
      width: '4 ft',
      height: '6 ft',
      wood: 'Rosewood',
      carvingMotif: 'Gajalakshmi with a lotus border',
      drawers: 2,
      bellsRequired: true,
    },
    assignee: 'adm_5',
    note: 'Sent two reference designs from the Saharanpur carvers. She prefers design B; quote with brass bells to follow.',
    version: 2,
  },
  {
    form: 'custom-furniture',
    status: 'NEW',
    from: 8,
    category: 'cat_mirrors',
    at: ago(0, 4),
    message:
      'Can you make a jharokha-style carved frame for a 5 × 3 ft mirror for our entrance foyer? Antique white finish.',
    quantity: 1,
    budget: 85_000,
    details: { mirrorSize: '5 × 3 ft', finish: 'Antique white' },
  },
  {
    form: 'custom-furniture',
    status: 'QUOTED',
    from: 21,
    category: 'cat_dining_tables',
    at: ago(18),
    updated: ago(9),
    message:
      'Looking for a twelve-seater dining table in teak, like the Maharaja set but with plain upholstered chairs and no glass top.',
    quantity: 1,
    budget: 6_00_000,
    details: { seats: 12, wood: 'Teak', glassTop: false },
    assignee: 'adm_2',
    note: 'Quoted ₹5.4 lakh, 10 weeks. He is comparing with a Jodhpur workshop.',
    version: 3,
  },
  {
    form: 'custom-furniture',
    status: 'NEW',
    from: 15,
    only: 'phone',
    category: 'cat_swings',
    at: ago(2, 6),
    message:
      'A teak oonjal for our verandah: 5 ft seat, brass chains and carved peacock ends. Please call; I don’t check email.',
    quantity: 1,
    budget: 1_20_000,
    details: { seatWidth: '5 ft', wood: 'Teak', chains: 'Brass' },
  },
  {
    form: 'custom-furniture',
    status: 'CONTACTED',
    from: 22,
    signedOut: true,
    category: 'cat_beds',
    at: ago(12, 3),
    updated: ago(10),
    message:
      'A bunk bed for two boys (7 and 10) with storage stairs and a study desk underneath. The room is 10 × 11 ft.',
    quantity: 1,
    budget: 1_40_000,
    details: { roomSize: '10 × 11 ft', children: 2, storageStairs: true },
    assignee: 'adm_5',
    note: 'Sent a 3D sketch. She wants rounded edges and a ladder instead of stairs.',
    version: 3,
  },
  {
    form: 'custom-furniture',
    status: 'QUOTED',
    from: 4,
    at: ago(33),
    updated: ago(20),
    message:
      'A Chettinad-style carved main door with a brass-studded frame, 7 × 4 ft, for our home in Besant Nagar.',
    quantity: 1,
    budget: 2_10_000,
    details: { doorSize: '7 × 4 ft', style: 'Chettinad', brassStuds: true },
    assignee: 'adm_1',
    note: 'Quoted ₹1.96 lakh with fitting. Our Chennai partner took the measurements.',
    version: 4,
  },
  {
    form: 'custom-furniture',
    status: 'CLOSED',
    from: 13,
    category: 'cat_bookshelves',
    at: ago(88),
    updated: ago(52),
    message: 'A 14 ft wall of bookshelves with a rolling ladder for my home library.',
    quantity: 1,
    budget: 2_40_000,
    assignee: 'adm_5',
    note: 'Won. Installed on 15 Oct.',
    version: 5,
  },
  {
    form: 'custom-furniture',
    status: 'CLOSED',
    from: 12,
    at: ago(64),
    updated: ago(60),
    message:
      'Can you restore my grandmother’s rosewood almirah? The doors have warped and one carving has broken off.',
    quantity: 1,
    assignee: 'adm_1',
    note: 'We don’t do restoration. Referred him to a restorer in Kolkata. Closed.',
    version: 3,
  },
  {
    form: 'custom-furniture',
    status: 'SPAM',
    from: { name: 'Earn From Home', email: 'jobs@quick-income.example', phone: '+91 99999 00000' },
    at: ago(3, 7),
    updated: ago(3, 2),
    message: 'Earn ₹50,000 per day from home!! No investment. WhatsApp now.',
    version: 2,
  },

  /* ---------------------------------------------------------- product enquiries */
  {
    form: 'product-enquiry',
    status: 'NEW',
    from: 34,
    product: 64,
    at: ago(0, 2),
    message:
      'Can the Maharaja twelve-seater be made with eight chairs instead of twelve? What is the delivery time to Bandra?',
    quantity: 1,
  },
  {
    form: 'product-enquiry',
    status: 'CONTACTED',
    from: 32,
    product: 14,
    at: ago(5, 6),
    updated: ago(4),
    message: 'When will the Trikon Rosewood swing chair be back in stock? I would like two.',
    quantity: 2,
    assignee: 'adm_4',
    note: 'The next batch leaves the workshop on 18 Dec. Promised to call her.',
    version: 2,
  },
  {
    form: 'product-enquiry',
    status: 'QUOTED',
    from: 29,
    product: 2,
    at: ago(15, 2),
    updated: ago(8),
    message:
      'Is the Trikon L-shaped sectional available with the chaise on the right and in grey fabric?',
    quantity: 1,
    budget: 1_00_000,
    assignee: 'adm_2',
    note: 'A right-hand chaise in grey is possible made to order: ₹97,999, five weeks. Quote sent.',
    version: 3,
  },
  {
    form: 'product-enquiry',
    status: 'CLOSED',
    from: 26,
    product: 8,
    at: ago(40),
    updated: ago(39),
    message: 'Does the Aranya wardrobe come assembled? Our lift door is only 3 ft wide.',
    assignee: 'adm_4',
    note: 'It ships flat-packed and is assembled at home. Answered on a call; closed.',
    version: 3,
  },
  {
    form: 'product-enquiry',
    status: 'CONTACTED',
    from: 3,
    product: 49,
    at: ago(3, 3),
    updated: ago(2),
    message: 'Can I see the Kaveri Rosewood sofa in a store in Delhi before buying?',
    assignee: 'adm_5',
    note: 'The Delhi experience centre has it on display. Shared the address and timings on WhatsApp.',
    version: 2,
  },
  {
    form: 'product-enquiry',
    status: 'NEW',
    from: 6,
    product: 7,
    at: ago(1, 8),
    message: 'Love the hand-carved headboard. Can the Amber queen bed be made in king size?',
  },
  {
    form: 'product-enquiry',
    status: 'CLOSED',
    from: 18,
    only: 'email',
    product: 63,
    at: ago(27, 5),
    updated: ago(27),
    message:
      'Is the polish safe for both teak and rosewood? And for a dining table that is wiped every day?',
    assignee: 'adm_5',
    note: 'Yes to both. Answered by email.',
    version: 3,
  },
  {
    form: 'product-enquiry',
    status: 'QUOTED',
    from: 1,
    product: 26,
    at: ago(9, 1),
    updated: ago(6, 2),
    message:
      'I would like to see a sample of the honey finish before ordering the Trikon dining table. Can you courier a swatch to Whitefield?',
    assignee: 'adm_1',
    note: 'Swatch couriered (DTDC Z12345678). Quoted the table with six chairs at ₹1,39,999.',
    version: 3,
  },

  /* ------------------------------------------------------------ home interiors */
  {
    form: 'home-interiors',
    status: 'CONTACTED',
    from: 6,
    at: ago(14, 2),
    updated: ago(11),
    message:
      'We move into a 3 BHK in Amanora Gateway in February: the living room, dining and two bedrooms to be done in one go.',
    budget: 12_00_000,
    details: { bhk: 3, carpetAreaSqft: 1450, possession: 'February 2027' },
    assignee: 'adm_5',
    note: 'Designer call booked for 9 Dec, 6 pm.',
    version: 2,
  },
  {
    form: 'home-interiors',
    status: 'QUOTED',
    from: 10,
    at: ago(46),
    updated: ago(22),
    message:
      'Furnishing our new villa in Kakkanad: Kerala style, lots of rosewood and teak, four bedrooms.',
    budget: 28_00_000,
    details: { bhk: 4, style: 'Kerala traditional', carpetAreaSqft: 3200 },
    assignee: 'adm_2',
    note: 'Quote ₹26.5 lakh for four bedrooms, living and dining. Payment in three milestones.',
    version: 4,
  },
  {
    form: 'home-interiors',
    status: 'NEW',
    from: 17,
    signedOut: true,
    at: ago(2, 9),
    message: 'A 2 BHK in Whitefield to rent out furnished. Durable, mid-range, ready by 1 January.',
    budget: 4_00_000,
    details: { bhk: 2, readyBy: '1 January 2027' },
  },
  {
    form: 'home-interiors',
    status: 'CLOSED',
    from: 2,
    at: ago(150),
    updated: ago(110),
    message: 'Penthouse in Bandra: the living room, a bar and the terrace.',
    budget: 18_00_000,
    assignee: 'adm_1',
    note: 'Won. Completed in August; she referred two neighbours.',
    version: 6,
  },
  {
    form: 'home-interiors',
    status: 'NEW',
    from: 28,
    at: ago(4, 1),
    updated: ago(3),
    message:
      'Farmhouse near Chandigarh: dining for 14, verandah seating and four bedrooms. A rustic look.',
    budget: 20_00_000,
    details: { bedrooms: 4, diningSeats: 14, style: 'Rustic' },
    assignee: 'adm_5',
    version: 2,
  },
  {
    form: 'home-interiors',
    status: 'CONTACTED',
    from: 21,
    at: ago(20, 4),
    updated: ago(16),
    message:
      'Duplex in Banjara Hills: we want the living room and the staircase landing done in teak.',
    budget: 9_50_000,
    assignee: 'adm_2',
    note: 'Measurements taken. The client is travelling until 12 Dec.',
    version: 2,
  },
];

function enquiryOf(n: number, lead: Lead): AdminEnquiryDto {
  const person = typeof lead.from === 'number' ? CUSTOMERS[lead.from - 1] : undefined;
  const contact: Stranger = typeof lead.from === 'number' ? CUSTOMERS[lead.from - 1]! : lead.from;
  const product = lead.product ? productNo(lead.product) : undefined;
  const categoryId = lead.category ?? product?.categoryId ?? null;
  const [city, pincode] = lead.site ?? [person?.city ?? null, person?.pincode ?? null];
  return {
    id: `enq_${n}`,
    formKey: lead.form,
    status: lead.status,
    name: contact.name,
    email: lead.only === 'phone' ? null : contact.email,
    phone: lead.only === 'email' ? null : contact.phone,
    city,
    categoryId,
    categoryName: CATEGORIES.find((category) => category.id === categoryId)?.name ?? null,
    productId: product?.id ?? null,
    assignedToId: lead.assignee ?? null,
    createdAt: lead.at,
    pincode,
    companyName: lead.company ?? null,
    message: lead.message,
    quantity: lead.quantity ?? null,
    budgetPaise: lead.budget === undefined ? null : rupees(lead.budget),
    productName: product?.name ?? null,
    customerId: person && !lead.signedOut ? person.id : null,
    source: 'WEB',
    details: lead.details ?? {},
    adminNote: lead.note ?? null,
    version: lead.version ?? 1,
    updatedAt: lead.updated ?? lead.at,
  };
}

/** Numbered as the database would: enq_1 is the oldest. */
function createEnquiries(): AdminEnquiryDto[] {
  return [...LEADS]
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .map((lead, index) => enquiryOf(index + 1, lead));
}

const summaryOfEnquiry = (e: AdminEnquiryDto): AdminEnquirySummaryDto => ({
  id: e.id,
  formKey: e.formKey,
  status: e.status,
  name: e.name,
  email: e.email,
  phone: e.phone,
  city: e.city,
  categoryId: e.categoryId,
  categoryName: e.categoryName,
  productId: e.productId,
  assignedToId: e.assignedToId,
  createdAt: e.createdAt,
});

const ENQUIRY_ORDER: Record<string, (e: AdminEnquiryDto) => string | number> = {
  createdAt: (e) => e.createdAt,
  updatedAt: (e) => e.updatedAt,
  status: (e) => ENQUIRY_STATUSES.indexOf(e.status),
  name: (e) => e.name.toLowerCase(),
};
