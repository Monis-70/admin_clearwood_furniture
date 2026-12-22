import type { QueryClient } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { OrderDocumentDto } from '@shared/types/fulfilment';

import { StatusBadge } from '@/components/patterns/status-badge';
import { AuthGate } from '@/lib/auth/guards';
import { API, account, callsTo, errorBody, guarded, ok, signInAs } from '@/tests/msw/backend';
import { notifySuccess } from '@/lib/notify';
import type * as Notify from '@/lib/notify';
import { server } from '@/tests/msw/server';
import { navigation } from '@/tests/navigation';
import { expectNoA11yViolations, renderWithProviders, testQueryClient } from '@/tests/render';

import { orderKeys } from './api';
import { AttentionScreen } from './attention-screen';
import { RETURN_STATUS } from './model';
import { NotificationsScreen } from './notifications-screen';
import { OrderViewScreen } from './order-view-screen';
import { OrdersScreen } from './orders-screen';
import { ReportsScreen } from './reports-screen';
import { ShipmentsScreen } from './shipments-screen';
import { reportLines } from './attention';

vi.mock('@/lib/notify', async (original) => ({
  ...(await original<typeof Notify>()),
  notifySuccess: vi.fn(),
}));

const V1 = '/api/v1/admin';
const meta = (n: number) => ({
  page: 1,
  limit: 25,
  total: n,
  totalPages: 1,
  hasNext: false,
  hasPrev: false,
});

const row = {
  id: 'ord_1',
  orderNumber: 'CW-1001',
  status: 'CONFIRMED',
  paymentStatus: 'PENDING',
  fulfillmentStatus: 'UNFULFILLED',
  customerName: 'Asha Rao',
  customerEmail: 'asha@example.test',
  isGuest: false,
  itemCount: 1,
  grandTotalPaise: 2_499_900,
  paidPaise: 0,
  refundedPaise: 0,
  couponCode: null,
  channel: 'WEB',
  hasFailedTransfer: false,
  placedAt: '2026-09-25T04:00:00.000Z',
  createdAt: '2026-09-25T04:00:00.000Z',
};
const item = {
  id: 'oi_1',
  productId: 'p1',
  variantId: null,
  sku: 'OSLO-3',
  productName: 'Oslo sofa',
  variantName: null,
  brandName: null,
  imageUrl: null,
  optionLabels: [],
  qty: 2,
  unitPricePaise: 1_249_950,
  baseUnitPricePaise: 1_249_950,
  lineSubtotalPaise: 2_499_900,
  lineDiscountPaise: 0,
  taxablePaise: 2_118_559,
  taxPaise: 381_341,
  taxRateBp: 1_800,
  cgstPaise: 190_670,
  sgstPaise: 190_671,
  igstPaise: 0,
  hsnCode: '9401',
  lineTotalPaise: 2_499_900,
  components: [],
  isMadeToOrder: false,
  leadTimeDays: null,
  fulfilledQty: 0,
  cancelledQty: 0,
  refundedQty: 0,
  refundedAmountPaise: 0,
  position: 0,
};
const detail = {
  ...row,
  order: {
    ...row,
    currency: 'INR',
    customerId: 'cus_1',
    contactEmail: 'asha@example.test',
    contactPhone: '+91 90000 00000',
    items: [item],
    shippingAddress: null,
    billingAddress: null,
    subtotalPaise: 2_499_900,
    discountPaise: 0,
    shippingPaise: 0,
    taxPaise: 381_341,
    cgstPaise: 190_670,
    sgstPaise: 190_671,
    igstPaise: 0,
    roundingPaise: 0,
    totalSavingsPaise: 0,
    duePaise: 2_499_900,
    placeOfSupply: 'KA',
    breakdown: {},
    pricingEngineVersion: '1',
    customerNote: null,
    giftMessage: null,
    estimatedDeliveryMinDays: null,
    estimatedDeliveryMaxDays: null,
    confirmedAt: null,
    cancelledAt: null,
    cancelReason: null,
    cancellable: true,
    cancelBlockedReason: null,
    expiresAt: null,
    version: 4,
  },
  payments: [],
  transfers: [],
  allocations: [],
  reservations: [],
  refunds: [],
  timeline: [],
  integrity: { orderId: 'ord_1', orderNumber: 'CW-1001', ok: true, checks: [] },
  // What the API allows on a confirmed order (backend order.service allowedActions, D10).
  allowedActions: [
    { action: 'CHANGE_STATUS', toStatuses: ['PROCESSING', 'READY_TO_SHIP'] },
    { action: 'CANCEL' },
    { action: 'SHIP' },
    { action: 'ISSUE_INVOICE' },
  ],
};
const shipment = {
  id: 'sh_1',
  shipmentNumber: 'SH-1',
  orderId: 'ord_1',
  orderNumber: 'CW-1001',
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
  isCod: true,
  codAmountPaise: 2_499_900,
  shippingCostPaise: 0,
  package: {
    weightGrams: 40_000,
    lengthMm: 2_000,
    widthMm: 900,
    heightMm: 800,
    packageCount: 1,
    packagingType: 'BOX',
    declaredValuePaise: 2_499_900,
  },
  pickupLocationCode: null,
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
  items: [
    {
      id: 'si_1',
      orderItemId: 'oi_1',
      sku: 'OSLO-3',
      productName: 'Oslo sofa',
      variantName: null,
      qty: 1,
    },
  ],
  events: [],
  version: 1,
  createdAt: '2026-09-25T05:00:00.000Z',
  // What the API allows on a draft parcel (backend shipmentAllowedActions).
  allowedActions: [
    { action: 'CHANGE_STATUS', toStatuses: ['READY', 'CANCELLED'] },
    { action: 'ASSIGN_AWB' },
    { action: 'CANCEL' },
  ],
};
/** One line of the server's `remaining` (backend `shipmentService.remainingQuantities`). */
const left = (counts: { shipped: number; remaining: number }) => ({
  orderItemId: 'oi_1',
  sku: 'OSLO-3',
  productName: 'Oslo sofa',
  variantName: null,
  ordered: 2,
  cancelled: 0,
  withdrawn: 0,
  ...counts,
});

function render(
  ui: React.ReactElement,
  role: 'ADMIN' | 'ORDER_MANAGER' | 'CONTENT_MANAGER',
  path: string,
  search = '',
  queryClient?: QueryClient,
) {
  signInAs(account({ role }));
  navigation.reset(path, search);
  return renderWithProviders(<AuthGate>{ui}</AuthGate>, queryClient ? { queryClient } : {});
}

describe('Orders', () => {
  it('lists orders and refuses the screen to roles without order access', async () => {
    server.use(
      http.get(
        `${API}/admin/orders`,
        guarded(() => ok([row], 200, meta(1))),
      ),
    );
    const { unmount } = render(<OrdersScreen />, 'ORDER_MANAGER', '/orders');
    const table = await screen.findByRole('table', { name: 'Orders' });
    expect(within(table).getByRole('link', { name: 'CW-1001' })).toHaveAttribute(
      'href',
      '/orders/view?id=ord_1',
    );
    expect(within(table).getByText('Confirmed')).toBeInTheDocument();
    expect(screen.getByText('Online payment starts later')).toBeInTheDocument();
    unmount();

    render(<OrdersScreen />, 'CONTENT_MANAGER', '/orders');
    expect(await screen.findByText("You don't have access to orders")).toBeInTheDocument();
  });

  it('says the order status and the payment status in their own columns', async () => {
    server.use(
      http.get(
        `${API}/admin/orders`,
        guarded(() =>
          ok(
            [
              {
                ...row,
                id: 'ord_2',
                orderNumber: 'CW-1002',
                status: 'CANCELLED',
                paymentStatus: 'CANCELLED',
              },
            ],
            200,
            meta(1),
          ),
        ),
      ),
    );
    render(<OrdersScreen />, 'ORDER_MANAGER', '/orders');
    const table = await screen.findByRole('table', { name: 'Orders' });
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    const cells = within(within(table).getByRole('link', { name: 'CW-1002' }).closest('tr')!)
      .getAllByRole('cell')
      .map((c) => c.textContent);
    expect(cells[headers.indexOf('Status')]).toContain('Stopped; stock returned.');
    expect(cells[headers.indexOf('Status')]).not.toContain('The payment was cancelled.');
    expect(cells[headers.indexOf('Payment')]).toContain('The payment was cancelled.');
  });

  it("lists one customer's orders when the customer page links here, and says so", async () => {
    const searches: string[] = [];
    server.use(
      http.get(
        `${API}/admin/orders`,
        guarded((_, request) => {
          searches.push(new URL(request.url).search);
          return ok([row], 200, meta(1));
        }),
      ),
    );
    const user = userEvent.setup();
    render(<OrdersScreen />, 'ORDER_MANAGER', '/orders', 'customerId=cus_1');
    expect(await screen.findByText('Only this customer’s orders are listed.')).toBeInTheDocument();
    // Any request of this screen, not only the first: a list left over from a test before may land
    // here. The notice comes from the URL at once; the request may still be on its way.
    await waitFor(() =>
      expect(searches.map((s) => new URLSearchParams(s).get('customerId'))).toContain('cus_1'),
    );
    expect(screen.getByRole('link', { name: 'Open the customer' })).toHaveAttribute(
      'href',
      '/customers/view?id=cus_1',
    );

    await user.click(screen.getByRole('button', { name: 'Show all orders' }));
    await waitFor(() => expect(new URLSearchParams(searches.at(-1)).has('customerId')).toBe(false));
    expect(screen.queryByText('Only this customer’s orders are listed.')).not.toBeInTheDocument();
  });

  it('finds refunded orders by their payment status, not by their status (A-078)', async () => {
    const searches: string[] = [];
    server.use(
      http.get(
        `${API}/admin/orders`,
        guarded((_, request) => {
          searches.push(new URL(request.url).search);
          return ok([row], 200, meta(1));
        }),
      ),
    );
    const user = userEvent.setup();
    render(<OrdersScreen />, 'ORDER_MANAGER', '/orders');
    const status = await screen.findByRole('combobox', { name: 'Status' });
    const statuses = within(status)
      .getAllByRole('option')
      .map((o) => o.getAttribute('value'));
    expect(statuses).toContain('DELIVERED');
    expect(statuses).not.toContain('REFUNDED');
    expect(statuses).not.toContain('PARTIALLY_REFUNDED');

    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Payment' }),
      'PARTIALLY_REFUNDED',
    );
    await waitFor(() =>
      expect(new URLSearchParams(searches.at(-1)).get('paymentStatus')).toBe('PARTIALLY_REFUNDED'),
    );
    expect(new URLSearchParams(searches.at(-1)).has('status')).toBe(false);
  });

  it('says an unknown order no longer exists, as the page heading, with a way back', async () => {
    server.use(
      http.get(
        `${API}/admin/orders/ord_gone`,
        guarded(() => errorBody(404, 'NOT_FOUND', 'Order not found')),
      ),
    );
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_gone');
    expect(await screen.findByRole('heading', { level: 1, name: 'Order not found' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to orders' })).toHaveAttribute('href', '/orders');
  });

  it('reads the overview in words: method, refund status, the GST heads charged, no refund notice before payment', async () => {
    let current: unknown = {
      ...detail,
      payments: [
        {
          id: 'pay_1',
          status: 'CAPTURED',
          amountPaise: 2_499_900,
          method: 'NETBANKING',
          provider: 'RAZORPAY',
        },
      ],
      refunds: [{ id: 'rf_1', status: 'REQUESTED', amountPaise: 100_000, refundNumber: 'RF-1' }],
      order: { ...detail.order, paidPaise: 2_499_900 },
    };
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(current)),
      ),
    );
    const { unmount } = render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1');
    expect(await screen.findByText('Net banking')).toBeInTheDocument();
    expect(screen.getByText('Requested')).toBeInTheDocument();
    const gst = screen.getByText(/\(CGST .+, SGST .+\)$/);
    expect(gst).not.toHaveTextContent('IGST');
    expect(screen.getByRole('link', { name: 'Payments and refunds' })).toHaveAttribute(
      'href',
      '/orders/view?id=ord_1&tab=payments',
    );
    unmount();

    const payments = render(
      <OrderViewScreen />,
      'ORDER_MANAGER',
      '/orders/view',
      'id=ord_1&tab=payments',
    );
    const refunds = await screen.findByRole('list', { name: 'Refunds' });
    expect(within(refunds).getByText('RF-1')).toBeInTheDocument();
    expect(screen.getByText('Online refunds start later')).toBeInTheDocument();
    await expectNoA11yViolations(payments.container);
    payments.unmount();

    // Nothing paid and nothing to refund: the refunds notice is noise.
    current = detail;
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1&tab=payments');
    expect(await screen.findByText('No refund has been asked for.')).toBeVisible();
    expect(screen.queryByText('Online refunds start later')).not.toBeInTheDocument();
  });

  it('offers each order action only while the API lists it (L6)', async () => {
    let current: unknown = {
      ...detail,
      status: 'CANCELLED',
      paymentStatus: 'CANCELLED',
      order: {
        ...detail.order,
        status: 'CANCELLED',
        cancellable: false,
        cancelBlockedReason: 'CANCELLED',
      },
      allowedActions: [],
    };
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(current)),
      ),
    );
    const { unmount } = render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Order CW-1001' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Change status' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ship items' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
    unmount();

    // A-078: a refund that failed gives a delivered order a unit to ship; the API says so.
    current = {
      ...detail,
      status: 'DELIVERED',
      fulfillmentStatus: 'PARTIALLY_FULFILLED',
      order: { ...detail.order, status: 'DELIVERED', cancellable: false },
      allowedActions: [{ action: 'SHIP' }],
    };
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1');
    expect(await screen.findByRole('button', { name: 'Ship items' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change status' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
  });

  it('labels the shipping state apart from the date it was placed (UX-44)', async () => {
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(detail)),
      ),
    );
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1');
    const shipping = await screen.findByText(/^Shipping: /);
    expect(shipping).toHaveTextContent(
      /^Shipping: (Not shipped|Partly shipped|Shipped|Cancelled)$/,
    );
    // The date has a line of its own, so a phone never ends a line on a separator.
    const facts = shipping.parentElement!;
    expect(facts).not.toHaveTextContent('·');
    const placed = screen.getByText(/^Placed /);
    expect(facts).not.toContainElement(placed);
    expect(facts.nextElementSibling).toBe(placed);
  });
  it('names the order in the browser tab (UX-83)', async () => {
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(detail)),
      ),
    );
    document.title = 'Order · ClearWood Admin';
    const { unmount } = render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1');
    await waitFor(() =>
      expect(document.title).toBe(`Order ${detail.orderNumber} · ClearWood Admin`),
    );
    unmount();
    expect(document.title).toBe('Order · ClearWood Admin');
  });
  it('shows what the server allows when a status change is refused', async () => {
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(detail)),
      ),
      http.post(
        `${API}/admin/orders/ord_1/status`,
        guarded(
          () =>
            // L6: allowedActions is a hint; a change in between still answers with the route's code.
            errorBody(409, 'INVALID_ORDER_TRANSITION', 'That step is not allowed', {
              from: 'CONFIRMED',
              to: 'READY_TO_SHIP',
              allowed: ['PROCESSING', 'READY_TO_SHIP', 'CANCELLED'],
            }),
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    const { container } = render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1');

    expect(await screen.findByRole('heading', { name: 'Order CW-1001' })).toBeInTheDocument();
    await expectNoA11yViolations(container);
    await user.click(screen.getByRole('button', { name: 'Change status' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('New status'), 'READY_TO_SHIP');
    await user.click(within(dialog).getByRole('button', { name: 'Change status' }));

    expect(
      await within(dialog).findByText(/can move to: Processing, Ready to ship, Cancelled/),
    ).toBeInTheDocument();
    // A-200: nothing ticked sends no visibility (the change shows; the note stays with the team).
    expect(callsTo(`${V1}/orders/ord_1/status`, 'POST')[0]!.body).toEqual({
      status: 'READY_TO_SHIP',
    });
  });

  it('answers a status only its own action sets with that action (ADM-08)', async () => {
    let action = 'CANCEL';
    // A hint gone stale (L6): the route still refuses, with the action that sets that status.
    const stale = {
      ...detail,
      allowedActions: [
        { action: 'CHANGE_STATUS', toStatuses: ['PROCESSING', 'SHIPPED'] },
        { action: 'CANCEL' },
      ],
    };
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(stale)),
      ),
      http.post(
        `${API}/admin/orders/ord_1/status`,
        guarded(
          () =>
            errorBody(
              422,
              'STATUS_REQUIRES_ACTION',
              action === 'CANCEL'
                ? 'Use Cancel order instead: it puts the stock back and starts any refund.'
                : 'Refunds are made from the order’s refunds, not by changing its status.',
              {
                from: 'CONFIRMED',
                to: 'SHIPPED',
                action,
                allowed: ['PROCESSING'],
                field: 'status',
              },
            ),
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    const { container, unmount } = render(
      <OrderViewScreen />,
      'ORDER_MANAGER',
      '/orders/view',
      'id=ord_1',
    );

    await user.click(await screen.findByRole('button', { name: 'Change status' }));
    let dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('New status'), 'SHIPPED');
    await user.click(within(dialog).getByRole('button', { name: 'Change status' }));
    expect(
      await within(dialog).findByText(
        'Use Cancel order instead: it puts the stock back and starts any refund.',
      ),
    ).toBeInTheDocument();
    // b5bd676 names `status`: under the choice, with focus there.
    const choice = within(dialog).getByLabelText('New status');
    expect(choice).toHaveAccessibleDescription(
      expect.stringContaining('Use Cancel order instead: it puts the stock back'),
    );
    await waitFor(() => expect(choice).toHaveFocus());
    await expectNoA11yViolations(container);
    await user.click(within(dialog).getByRole('button', { name: 'Open Cancel order' }));
    expect(await screen.findByRole('dialog', { name: 'Cancel CW-1001?' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /Change the status/ })).not.toBeInTheDocument();
    unmount();

    action = 'REFUND';
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1');
    await user.click(await screen.findByRole('button', { name: 'Change status' }));
    dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('New status'), 'SHIPPED');
    await user.click(within(dialog).getByRole('button', { name: 'Change status' }));
    expect(
      await within(dialog).findByRole('link', { name: "Go to the order's refunds" }),
    ).toHaveAttribute('href', '/orders/view?id=ord_1&tab=payments');
    expect(within(dialog).queryByRole('button', { name: 'Open Cancel order' })).toBeNull();
  });

  it('shows a staff note to the customer only when ticked, and says whose each note is (A-200, UX-45)', async () => {
    const timeline = [
      {
        id: 'tl_1',
        fromStatus: 'PENDING_PAYMENT',
        toStatus: 'CONFIRMED',
        note: 'Called to confirm the address',
        actorType: 'ADMIN_USER',
        actorName: 'Priya Sharma',
        isCustomerVisible: true,
        noteIsCustomerVisible: false,
        createdAt: '2026-09-25T04:10:00.000Z',
      },
      {
        id: 'tl_2',
        fromStatus: 'CONFIRMED',
        toStatus: 'PROCESSING',
        note: 'Your sofa is being made',
        actorType: 'ADMIN_USER',
        actorName: 'Priya Sharma',
        isCustomerVisible: true,
        noteIsCustomerVisible: true,
        createdAt: '2026-09-25T05:10:00.000Z',
      },
    ];
    const audit = (
      id: string,
      actorType: string,
      actorName: string | null,
      from: string,
      to: string,
    ) => ({
      id,
      actorType,
      actorId: null,
      actorName,
      actorEmail: null,
      realm: null,
      action: 'UPDATE',
      entity: 'Order',
      entityId: 'ord_1',
      severity: 'INFO',
      requestId: null,
      ip: null,
      userAgent: null,
      meta: { from, to },
      changes: { before: { status: from }, after: { status: to } },
      createdAt: '2026-09-25T05:10:00.000Z',
    });
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok({ ...detail, timeline })),
      ),
      http.get(
        `${API}/admin/audit-logs`,
        guarded(() =>
          ok(
            [
              audit('aud_2', 'ADMIN_USER', 'Priya Sharma', 'CONFIRMED', 'PROCESSING'),
              audit('aud_1', 'SYSTEM', null, 'PENDING_PAYMENT', 'CONFIRMED'),
            ],
            200,
            meta(2),
          ),
        ),
      ),
      http.post(
        `${API}/admin/orders/ord_1/status`,
        guarded(() => ok(detail), { csrf: true }),
      ),
    );
    const user = userEvent.setup();
    render(<OrderViewScreen />, 'ADMIN', '/orders/view', 'id=ord_1&tab=history');
    const history = await screen.findByRole('list', { name: 'Order history' });
    const [made, confirmed] = within(history).getAllByRole('listitem');
    expect(made).toHaveTextContent('Your sofa is being made');
    expect(made).toHaveTextContent('Shown to the customer');
    expect(confirmed).toHaveTextContent('Team only');
    expect(
      await screen.findByText('Status changed from Confirmed to Processing'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Status changed from Awaiting payment to Confirmed'),
    ).toBeInTheDocument();
    // A change no person made reads System (the checkout, a job, a courier).
    expect(screen.getByText(/^System ·/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Change status' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(
        'The customer always sees the new status, never who changed it. Your note stays with the team unless you tick the box.',
      ),
    ).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText('New status'), 'PROCESSING');
    await user.type(within(dialog).getByLabelText(/^Note/), 'Your sofa is being made');
    await user.click(within(dialog).getByLabelText('Show this note to the customer'));
    await user.click(within(dialog).getByRole('button', { name: 'Change status' }));
    await waitFor(() => expect(callsTo(`${V1}/orders/ord_1/status`, 'POST')).toHaveLength(1));
    expect(callsTo(`${V1}/orders/ord_1/status`, 'POST')[0]!.body).toEqual({
      status: 'PROCESSING',
      note: 'Your sofa is being made',
      isCustomerVisible: true,
    });
  });

  it('offers only the statuses the API allows now (L6)', async () => {
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(detail)),
      ),
    );
    const user = userEvent.setup();
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1');

    await user.click(await screen.findByRole('button', { name: 'Change status' }));
    const dialog = await screen.findByRole('dialog');
    const offered = within(within(dialog).getByLabelText('New status'))
      .getAllByRole('option')
      .map((option) => option.getAttribute('value'));
    expect(offered).toEqual(['', 'PROCESSING', 'READY_TO_SHIP']);
    expect(
      within(dialog).getByText(
        'Only the steps the server allows now are offered. Cancelling, refunds and returns have their own actions.',
      ),
    ).toBeInTheDocument();
  });

  it('offers Cancel only while the API lists it, and says why not (L6)', async () => {
    const blocked = (reason: string) => ({
      ...detail,
      status: 'DELIVERED',
      order: {
        ...detail.order,
        status: 'DELIVERED',
        cancellable: false,
        cancelBlockedReason: reason,
      },
      allowedActions: [],
    });
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(blocked('DELIVERED'))),
      ),
    );
    const { container, unmount } = render(
      <OrderViewScreen />,
      'ORDER_MANAGER',
      '/orders/view',
      'id=ord_1',
    );
    expect(
      await screen.findByText("This order has been delivered, so it can't be cancelled."),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
    unmount();

    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(blocked('A_REASON_FROM_A_LATER_PHASE'))),
      ),
    );
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1');
    expect(await screen.findByText("This order can't be cancelled now.")).toBeInTheDocument();
  });

  it('lists the stock of the order: a cancelled sale reads as returned to stock', async () => {
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() =>
          ok({
            ...detail,
            status: 'CANCELLED',
            reservations: [
              {
                id: 'res_1',
                variantId: 'var_1',
                sku: 'OSLO-3',
                qty: 2,
                status: 'RETURNED',
                reservedAt: '2026-09-25T04:00:00.000Z',
                expiresAt: '2026-09-25T04:30:00.000Z',
                consumedAt: '2026-09-25T04:05:00.000Z',
                releasedAt: '2026-09-26T09:00:00.000Z',
                releaseReason: 'ORDER_CANCELLED',
              },
            ],
          }),
        ),
      ),
    );
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1');

    const stock = await screen.findByRole('table', { name: /Stock held, sold or returned/ });
    expect(within(stock).getByText('OSLO-3')).toBeInTheDocument();
    expect(within(stock).getByText('Returned to stock (order cancelled)')).toBeInTheDocument();
  });

  it('cancels only after the order number is typed', async () => {
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(detail)),
      ),
      http.post(
        `${API}/admin/orders/ord_1/cancel`,
        guarded(() => ok({ ...detail, status: 'CANCELLED' }), { csrf: true }),
      ),
    );
    const user = userEvent.setup();
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1');

    await user.click(await screen.findByRole('button', { name: 'Cancel order' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Cancel order' });
    expect(confirm).toBeDisabled();
    await user.selectOptions(within(dialog).getByLabelText('Reason'), 'OUT_OF_STOCK');
    // A-200: the reason and note reach the customer only when ticked.
    expect(
      within(dialog).getByText(
        'The customer always sees that the order was cancelled. Unless you tick this, the reason and note stay with the team.',
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByLabelText('Show the reason and note to the customer'));
    await user.type(within(dialog).getByLabelText(/Type CW-1001 to confirm/), 'CW-1001');
    await user.click(confirm);

    await waitFor(() => expect(callsTo(`${V1}/orders/ord_1/cancel`, 'POST')).toHaveLength(1));
    expect(callsTo(`${V1}/orders/ord_1/cancel`, 'POST')[0]!.body).toEqual({
      reason: 'OUT_OF_STOCK',
      isCustomerVisible: true,
    });
  });

  it('records the cash of a delivered COD order once, with one key per attempt (ADM-13, UX-42)', async () => {
    const codPayment = {
      id: 'pay_cod',
      provider: 'COD',
      method: 'COD',
      status: 'PENDING',
      attemptNumber: 1,
      amountPaise: 2_499_900,
      capturedPaise: 0,
      capturedAt: null,
      collectedById: null,
      collectionReference: null,
    };
    const delivered = (payment: object, paid: number) => ({
      ...detail,
      status: 'DELIVERED',
      paymentStatus: paid ? 'CAPTURED' : 'PENDING',
      payments: [payment],
      order: {
        ...detail.order,
        status: 'DELIVERED',
        paidPaise: paid,
        duePaise: 2_499_900 - paid,
        cancellable: false,
        cancelBlockedReason: 'DELIVERED',
      },
      allowedActions: paid ? [] : [{ action: 'RECORD_COD_COLLECTED' }],
    });
    let current: unknown = delivered(codPayment, 0);
    const keys: (string | null)[] = [];
    let attempts = 0;
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(current)),
      ),
      http.post(
        `${API}/admin/orders/ord_1/cod-collected`,
        guarded(
          (_a, request) => {
            keys.push(request.headers.get('idempotency-key'));
            attempts += 1;
            if (attempts === 1) return errorBody(500, 'INTERNAL_SERVER_ERROR', 'boom');
            current = delivered(
              {
                ...codPayment,
                status: 'CAPTURED',
                capturedPaise: 2_499_900,
                capturedAt: '2026-09-25T05:00:00.000Z',
                collectedById: 'adm_1',
                collectionReference: 'RUN-12',
              },
              2_499_900,
            );
            return ok({
              orderId: 'ord_1',
              orderNumber: 'CW-1001',
              paymentId: 'pay_cod',
              amountPaise: 2_499_900,
              collectedAt: '2026-09-25T05:00:00.000Z',
              collectedById: 'adm_1',
              reference: 'RUN-12',
            });
          },
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    const manager = render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1');
    expect(
      await screen.findByText('Cash due ₹24,999 — collection not recorded yet'),
    ).toBeInTheDocument();
    manager.unmount();
    // Recording the cash needs payment.cod.collect, which the seeded order manager lacks.
    const read = render(
      <OrderViewScreen />,
      'ORDER_MANAGER',
      '/orders/view',
      'id=ord_1&tab=payments',
    );
    expect(await screen.findByRole('list', { name: 'Payments' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record cash collected' })).toBeNull();
    read.unmount();

    const { container } = render(
      <OrderViewScreen />,
      'ADMIN',
      '/orders/view',
      'id=ord_1&tab=payments',
    );
    await user.click(await screen.findByRole('button', { name: 'Record cash collected' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record cash collected for CW-1001' });
    expect(within(dialog).getByText('₹24,999')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Reference (optional)'), 'RUN-12');
    const confirm = within(dialog).getByRole('button', { name: 'Record ₹24,999 collected' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Type CW-1001 to confirm'), 'CW-1001');
    await expectNoA11yViolations(container);
    await user.click(confirm);
    expect(await within(dialog).findByText('Something went wrong on our side')).toBeVisible();
    await user.click(confirm);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(callsTo(`${V1}/orders/ord_1/cod-collected`, 'POST')[1]!.body).toEqual({
      amountPaise: 2_499_900,
      reference: 'RUN-12',
    });
    expect(
      await screen.findByText(
        'Paid in cash: ₹24,999, recorded 25 Sep 2026, 10:30 IST (reference RUN-12)',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Recorded by you.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record cash collected' })).toBeNull();
  });

  it('says when the cash was already recorded, from the refusal', async () => {
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() =>
          ok({
            ...detail,
            status: 'OUT_FOR_DELIVERY',
            payments: [
              { id: 'pay_cod', provider: 'COD', method: 'COD', status: 'PENDING', amountPaise: 1 },
            ],
            order: { ...detail.order, status: 'OUT_FOR_DELIVERY' },
            // A hint gone stale: the route answers with what happened meanwhile.
            allowedActions: [{ action: 'RECORD_COD_COLLECTED' }],
          }),
        ),
      ),
      http.post(
        `${API}/admin/orders/ord_1/cod-collected`,
        guarded(
          () =>
            errorBody(
              409,
              'COD_ALREADY_COLLECTED',
              'The cash for order CW-1001 is already recorded.',
              {
                orderNumber: 'CW-1001',
                collectedAt: '2026-09-25T05:00:00.000Z',
              },
            ),
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<OrderViewScreen />, 'ADMIN', '/orders/view', 'id=ord_1&tab=payments');
    await user.click(await screen.findByRole('button', { name: 'Record cash collected' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Type CW-1001 to confirm'), 'CW-1001');
    await user.click(within(dialog).getByRole('button', { name: /^Record .+ collected$/ }));
    expect(
      await within(dialog).findByText('Already recorded on 25 Sep 2026, 10:30 IST.'),
    ).toBeVisible();
  });

  describe('refunds of cash on delivery (ADM-09)', () => {
    const codPaid = {
      id: 'pay_cod',
      provider: 'COD',
      method: 'COD',
      status: 'CAPTURED',
      attemptNumber: 1,
      amountPaise: 2_499_900,
      capturedPaise: 2_499_900,
      refundedPaise: 0,
      capturedAt: '2026-09-25T05:00:00.000Z',
      collectedById: 'adm_2',
      collectionReference: null,
    };
    const refundOf = (status: string, extra: object = {}) => ({
      id: 'rf_1',
      refundNumber: 'CW-1001/R01',
      orderId: 'ord_1',
      paymentId: 'pay_cod',
      amountPaise: 1_249_950,
      status,
      reason: 'DAMAGED',
      reasonNote: null,
      isFullRefund: false,
      providerRefundId: null,
      requestedByType: 'ADMIN',
      approvedAt: null,
      processedAt: null,
      errorCode: null,
      errorDescription: null,
      payoutMethod: null,
      payoutReference: null,
      shippingPaise: 0,
      shippingTaxPaise: 0,
      roundingPaise: 0,
      createdAt: '2026-09-26T05:00:00.000Z',
      ...extra,
    });
    const paidOrder = (refunds: object[], extra: object = {}) => ({
      ...detail,
      status: 'DELIVERED',
      paymentStatus: 'CAPTURED',
      fulfillmentStatus: 'FULFILLED',
      payments: [codPaid],
      refunds,
      order: {
        ...detail.order,
        status: 'DELIVERED',
        paidPaise: 2_499_900,
        duePaise: 0,
        cancellable: false,
        cancelBlockedReason: 'DELIVERED',
      },
      allowedActions: [{ action: 'REFUND' }],
      ...extra,
    });
    const computation = (extra: object = {}) => ({
      lines: [{ orderItemId: 'oi_1', sku: 'OSLO-3', qty: 1, amountPaise: 1_249_950 }],
      goodsPaise: 1_059_280,
      taxPaise: 190_670,
      shippingPaise: 0,
      shippingCgstPaise: 0,
      shippingSgstPaise: 0,
      shippingIgstPaise: 0,
      roundingPaise: 0,
      totalPaise: 1_249_950,
      isFullRefund: false,
      ...extra,
    });

    it('asks for a refund from the API preview, with one key per attempt', async () => {
      let current: unknown = paidOrder([]);
      const keys: (string | null)[] = [];
      server.use(
        http.get(
          `${API}/admin/orders/ord_1`,
          guarded(() => ok(current)),
        ),
        http.post(
          `${API}/admin/orders/CW-1001/refunds/preview`,
          guarded(() => ok({ computation: computation(), canExecute: true, blockedReason: null }), {
            csrf: true,
          }),
        ),
        http.post(
          `${API}/admin/orders/CW-1001/refunds`,
          guarded(
            (_a, request) => {
              keys.push(request.headers.get('idempotency-key'));
              current = paidOrder([refundOf('REQUESTED')]);
              return ok(refundOf('REQUESTED'), 201);
            },
            { csrf: true },
          ),
        ),
      );
      const user = userEvent.setup();
      const { container } = render(
        <OrderViewScreen />,
        'ADMIN',
        '/orders/view',
        'id=ord_1&tab=payments',
      );
      await user.click(await screen.findByRole('button', { name: 'Raise a refund' }));
      const dialog = await screen.findByRole('dialog', { name: 'Refund CW-1001' });
      const ask = within(dialog).getByRole('button', { name: 'Ask for this refund' });
      expect(ask).toBeDisabled();
      await user.type(within(dialog).getByLabelText('Units of Oslo sofa to refund'), '1');
      await user.selectOptions(within(dialog).getByLabelText('Reason'), 'DAMAGED');
      const figures = await within(dialog).findByRole('region', { name: 'What goes back' });
      expect(within(figures).getByText('Oslo sofa × 1')).toBeVisible();
      expect(within(figures).getAllByText('₹12,499.50')).toHaveLength(2);
      expect(within(figures).getByText(/GST included: ₹1,906\.70\./)).toBeVisible();
      await expectNoA11yViolations(container);
      await waitFor(() => expect(ask).toBeEnabled());
      expect(callsTo(`${V1}/orders/CW-1001/refunds/preview`, 'POST').at(-1)!.body).toEqual({
        lines: [{ orderItemId: 'oi_1', qty: 1 }],
        reason: 'CUSTOMER_REQUEST',
      });
      await user.click(ask);

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(callsTo(`${V1}/orders/CW-1001/refunds`, 'POST')[0]!.body).toEqual({
        lines: [{ orderItemId: 'oi_1', qty: 1 }],
        reason: 'DAMAGED',
      });
      expect(keys[0]).toBeTruthy();
      const refunds = await screen.findByRole('list', { name: 'Refunds' });
      expect(within(refunds).getByText('CW-1001/R01')).toBeVisible();
      // A cash-on-delivery order involves no online money: no gateway notice.
      expect(screen.queryByText('Online refunds start later')).toBeNull();
    });

    it("shows the preview's refusal as it comes and asks for nothing", async () => {
      server.use(
        http.get(
          `${API}/admin/orders/ord_1`,
          guarded(() => ok(paidOrder([]))),
        ),
        http.post(
          `${API}/admin/orders/CW-1001/refunds/preview`,
          guarded(
            () =>
              errorBody(
                422,
                'REFUND_CALCULATION_INVALID',
                'Only 2 unit(s) of OSLO-3 can still be refunded',
              ),
            { csrf: true },
          ),
        ),
      );
      const user = userEvent.setup();
      render(<OrderViewScreen />, 'ADMIN', '/orders/view', 'id=ord_1&tab=payments');
      await user.click(await screen.findByRole('button', { name: 'Raise a refund' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText('Units of Oslo sofa to refund'), '3');
      expect(
        await within(dialog).findByText('Only 2 unit(s) of OSLO-3 can still be refunded'),
      ).toBeVisible();
      expect(within(dialog).getByRole('button', { name: 'Ask for this refund' })).toBeDisabled();
      expect(callsTo(`${V1}/orders/CW-1001/refunds`, 'POST')).toHaveLength(0);
    });

    // b6a8017: `lines.N` counts the lines sent; only the chair is sent, so N = 0 is the chair.
    const nook = { ...item, id: 'oi_2', sku: 'NOOK-1', productName: 'Nook chair', qty: 1 };
    const twoLines = () => {
      const base = paidOrder([]);
      return { ...base, order: { ...base.order, items: [item, nook] } };
    };
    const lineRefusal = (available: number, requested: number) =>
      errorBody(
        422,
        'REFUND_CALCULATION_INVALID',
        `Only ${available} unit(s) of NOOK-1 can still be refunded`,
        { orderItemId: 'oi_2', requested, available, field: 'lines.0.qty' },
      );

    it('shows the preview refusing a line on that line, read against the lines sent (b6a8017)', async () => {
      server.use(
        http.get(
          `${API}/admin/orders/ord_1`,
          guarded(() => ok(twoLines())),
        ),
        http.post(
          `${API}/admin/orders/CW-1001/refunds/preview`,
          guarded(() => lineRefusal(1, 2), { csrf: true }),
        ),
      );
      const user = userEvent.setup();
      render(<OrderViewScreen />, 'ADMIN', '/orders/view', 'id=ord_1&tab=payments');
      await user.click(await screen.findByRole('button', { name: 'Raise a refund' }));
      const dialog = await screen.findByRole('dialog');
      const chair = within(dialog).getByLabelText('Units of Nook chair to refund');
      await user.type(chair, '2');
      const words = 'Only 1 unit(s) of NOOK-1 can still be refunded';
      expect(await within(dialog).findByText(words)).toBeVisible();
      expect(within(dialog).getAllByText(words)).toHaveLength(1);
      expect(chair).toHaveAttribute('aria-invalid', 'true');
      expect(chair).toHaveAccessibleDescription(words);
      expect(within(dialog).getByText(words).closest('tr')).toBe(chair.closest('tr'));
      expect(within(dialog).getByLabelText('Units of Oslo sofa to refund')).not.toHaveAttribute(
        'aria-invalid',
      );
      expect(
        within(dialog).getByText('Fix the line marked above to see what the refund comes to.'),
      ).toBeVisible();
      expect(within(dialog).getByRole('button', { name: 'Ask for this refund' })).toBeDisabled();
    });

    it('puts the request refusing a line on that line, with focus there and the units kept (b6a8017)', async () => {
      server.use(
        http.get(
          `${API}/admin/orders/ord_1`,
          guarded(() => ok(twoLines())),
        ),
        http.post(
          `${API}/admin/orders/CW-1001/refunds/preview`,
          guarded(
            () =>
              ok({
                computation: computation({
                  lines: [{ orderItemId: 'oi_2', sku: 'NOOK-1', qty: 1, amountPaise: 1_249_950 }],
                }),
                canExecute: true,
                blockedReason: null,
              }),
            { csrf: true },
          ),
        ),
        http.post(
          `${API}/admin/orders/CW-1001/refunds`,
          guarded(() => lineRefusal(0, 1), { csrf: true }),
        ),
      );
      const user = userEvent.setup();
      render(<OrderViewScreen />, 'ADMIN', '/orders/view', 'id=ord_1&tab=payments');
      await user.click(await screen.findByRole('button', { name: 'Raise a refund' }));
      const dialog = await screen.findByRole('dialog');
      const chair = within(dialog).getByLabelText('Units of Nook chair to refund');
      await user.type(chair, '1');
      const ask = within(dialog).getByRole('button', { name: 'Ask for this refund' });
      await waitFor(() => expect(ask).toBeEnabled());
      await user.click(ask);

      const words = 'Only 0 unit(s) of NOOK-1 can still be refunded';
      expect(await within(dialog).findByText(words)).toBeVisible();
      // On its line only: not at the top of the dialog as well.
      expect(within(dialog).getAllByText(words)).toHaveLength(1);
      expect(chair).toHaveAccessibleDescription(words);
      await waitFor(() => expect(chair).toHaveFocus());
      expect(chair).toHaveValue('1');
    });

    it('approves a requested refund, then records its payout with the UTR, typed and keyed', async () => {
      let current: unknown = paidOrder([refundOf('REQUESTED')]);
      const keys: (string | null)[] = [];
      server.use(
        http.get(
          `${API}/admin/orders/ord_1`,
          guarded(() => ok(current)),
        ),
        http.post(
          `${API}/admin/refunds/rf_1/approve`,
          guarded(
            () => {
              current = paidOrder([refundOf('APPROVED')]);
              return ok(refundOf('APPROVED'));
            },
            { csrf: true },
          ),
        ),
        http.post(
          `${API}/admin/refunds/rf_1/execute`,
          guarded(
            (_a, request) => {
              keys.push(request.headers.get('idempotency-key'));
              const paid = refundOf('PROCESSED', {
                payoutMethod: 'UPI',
                payoutReference: 'UTR-ABC123',
                processedAt: '2026-09-27T05:00:00.000Z',
              });
              current = paidOrder([paid]);
              return ok(paid);
            },
            { csrf: true },
          ),
        ),
      );
      const user = userEvent.setup();
      render(<OrderViewScreen />, 'ADMIN', '/orders/view', 'id=ord_1&tab=payments');
      await user.click(await screen.findByRole('button', { name: 'Approve refund CW-1001/R01' }));
      const confirm = await screen.findByRole('alertdialog', {
        name: 'Approve refund CW-1001/R01?',
      });
      await user.click(within(confirm).getByRole('button', { name: 'Approve refund' }));
      await waitFor(() => expect(callsTo(`${V1}/refunds/rf_1/approve`, 'POST')).toHaveLength(1));

      await user.click(
        await screen.findByRole('button', { name: 'Record payout of refund CW-1001/R01' }),
      );
      const dialog = await screen.findByRole('dialog', {
        name: 'Record the payout of refund CW-1001/R01',
      });
      expect(
        within(dialog).getByText(
          'Pay the customer first, then record it here: the system does not move cash-on-delivery money.',
        ),
      ).toBeVisible();
      const record = within(dialog).getByRole('button', { name: 'Record payout' });
      await user.click(within(dialog).getByRole('radio', { name: 'UPI' }));
      await user.type(within(dialog).getByLabelText('Payment reference (UTR)'), 'UTR-ABC123');
      expect(record).toBeDisabled();
      await user.type(within(dialog).getByLabelText('Type CW-1001 to confirm'), 'CW-1001');
      await user.click(record);

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(callsTo(`${V1}/refunds/rf_1/execute`, 'POST')[0]!.body).toEqual({
        payout: { method: 'UPI', reference: 'UTR-ABC123' },
      });
      expect(keys[0]).toBeTruthy();
      expect(
        await screen.findByText(
          'Paid by UPI, reference UTR-ABC123 · recorded 27 Sep 2026, 10:30 IST',
        ),
      ).toBeVisible();
      expect(screen.queryByRole('button', { name: /Record payout/ })).toBeNull();
    });

    it('leaves a refund of an online payment to the gateway, and says so (L3, UX-43)', async () => {
      server.use(
        http.get(
          `${API}/admin/orders/ord_1`,
          guarded(() =>
            ok({
              ...paidOrder([refundOf('APPROVED', { paymentId: 'pay_1' })]),
              payments: [
                {
                  id: 'pay_1',
                  provider: 'RAZORPAY',
                  method: 'UPI',
                  status: 'CAPTURED',
                  attemptNumber: 1,
                  amountPaise: 2_499_900,
                  capturedPaise: 2_499_900,
                  capturedAt: '2026-09-25T05:00:00.000Z',
                },
              ],
            }),
          ),
        ),
      );
      render(<OrderViewScreen />, 'ADMIN', '/orders/view', 'id=ord_1&tab=payments');
      expect(await screen.findByText('Online refunds start later')).toBeVisible();
      expect(
        screen.getByText('An online refund: it is paid once online payment starts.'),
      ).toBeVisible();
      expect(
        screen.queryByRole('button', { name: /Record payout|Approve|Raise a refund/ }),
      ).toBeNull();
    });

    it("offers the delivery charge once every unit went back, and shows a refund's parts", async () => {
      const everyUnit = {
        ...paidOrder([
          refundOf('PROCESSED', {
            amountPaise: 2_449_950,
            shippingPaise: 0,
            roundingPaise: 50,
            processedAt: '2026-09-27T05:00:00.000Z',
          }),
        ]),
      };
      const withDelivery = {
        ...everyUnit,
        order: {
          ...everyUnit.order,
          shippingPaise: 50_000,
          refundedPaise: 2_449_950,
          items: [{ ...item, refundedQty: 2 }],
        },
      };
      server.use(
        http.get(
          `${API}/admin/orders/ord_1`,
          guarded(() => ok(withDelivery)),
        ),
        http.post(
          `${API}/admin/orders/CW-1001/refunds/preview`,
          guarded(
            () =>
              ok({
                computation: computation({
                  lines: [],
                  goodsPaise: 0,
                  taxPaise: 7_627,
                  shippingPaise: 42_373,
                  shippingCgstPaise: 3_813,
                  shippingSgstPaise: 3_814,
                  totalPaise: 50_000,
                  isFullRefund: true,
                }),
                canExecute: true,
                blockedReason: null,
              }),
            { csrf: true },
          ),
        ),
      );
      const user = userEvent.setup();
      render(<OrderViewScreen />, 'ADMIN', '/orders/view', 'id=ord_1&tab=payments');
      const refunds = await screen.findByRole('list', { name: 'Refunds' });
      expect(within(refunds).getByText('Rounding ₹0.50')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Raise a refund' })).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Refund delivery charge' }));
      const dialog = await screen.findByRole('dialog', {
        name: 'Refund the delivery charge of CW-1001',
      });
      const figures = await within(dialog).findByRole('region', { name: 'What goes back' });
      expect(within(figures).getByText('Delivery charge')).toBeVisible();
      expect(within(figures).getAllByText('₹500')).toHaveLength(2);
      expect(within(figures).getByText(/This refund closes out the order\./)).toBeVisible();
      expect(callsTo(`${V1}/orders/CW-1001/refunds/preview`, 'POST').at(-1)!.body).toEqual({
        lines: [],
        reason: 'CUSTOMER_REQUEST',
        includeShipping: true,
      });
    });

    it("issues a processed refund's credit note once, with its key (ADM-50)", async () => {
      const keys: (string | null)[] = [];
      server.use(
        http.get(
          `${API}/admin/orders/ord_1`,
          guarded(() => ok(paidOrder([refundOf('PROCESSED')]))),
        ),
        http.post(
          `${API}/admin/refunds/rf_1/credit-note`,
          guarded(
            (_a, request) => {
              keys.push(request.headers.get('idempotency-key'));
              return ok(
                {
                  id: 'doc_9',
                  type: 'CREDIT_NOTE',
                  documentNumber: 'CN/26-27/000004',
                  totalPaise: 1_249_950,
                  taxPaise: 190_670,
                  sizeBytes: 1,
                  checksum: 'x',
                  issuedAt: '2026-09-28T05:00:00.000Z',
                },
                201,
              );
            },
            { csrf: true },
          ),
        ),
      );
      const user = userEvent.setup();
      render(<OrderViewScreen />, 'ADMIN', '/orders/view', 'id=ord_1&tab=payments');
      await user.click(
        await screen.findByRole('button', { name: 'Issue credit note for refund CW-1001/R01' }),
      );
      const confirm = await screen.findByRole('alertdialog', {
        name: 'Issue the credit note for refund CW-1001/R01?',
      });
      await user.click(within(confirm).getByRole('button', { name: 'Issue credit note' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
      expect(callsTo(`${V1}/refunds/rf_1/credit-note`, 'POST')).toHaveLength(1);
      expect(keys[0]).toBeTruthy();
    });

    it('keeps a credit-note refusal on its refund and never asks again (ADM-50)', async () => {
      server.use(
        http.get(
          `${API}/admin/orders/ord_1`,
          guarded(() => ok(paidOrder([refundOf('PROCESSED')]))),
        ),
        http.post(
          `${API}/admin/refunds/rf_1/credit-note`,
          guarded(
            () =>
              errorBody(
                422,
                'CREDIT_NOTE_NOT_ISSUABLE',
                'This refund records no items, delivery charge or rounding, so a credit note could not state the tax it reverses. A refund of a payment the order did not take needs none; for an older cancellation refund, prepare the credit note by hand.',
                { status: 'PROCESSED', reason: 'NO_PARTS' },
              ),
            { csrf: true },
          ),
        ),
      );
      const user = userEvent.setup();
      render(<OrderViewScreen />, 'ADMIN', '/orders/view', 'id=ord_1&tab=payments');
      await user.click(
        await screen.findByRole('button', { name: 'Issue credit note for refund CW-1001/R01' }),
      );
      const confirm = await screen.findByRole('alertdialog');
      await user.click(within(confirm).getByRole('button', { name: 'Issue credit note' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
      const refunds = screen.getByRole('list', { name: 'Refunds' });
      expect(
        await within(refunds).findByText(
          /for an older cancellation refund, prepare the credit note by hand\./,
        ),
      ).toBeVisible();
      expect(within(refunds).queryByRole('button', { name: /credit note/i })).toBeNull();
      expect(callsTo(`${V1}/refunds/rf_1/credit-note`, 'POST')).toHaveLength(1);
    });
  });

  it('puts the money check in words: failed checks first, in the units the server gives, with what to do', async () => {
    const checks = [
      {
        name: 'committed_order_consumed_its_stock',
        ok: true,
        expected: 0,
        actual: 0,
        message: 'a confirmed order must not still be holding stock it never took off',
        unit: 'count',
      },
      {
        name: 'closed_order_holds_no_money',
        ok: false,
        expected: 0,
        actual: 2_499_900,
        message: 'a cancelled, expired or failed order must refund everything captured for it',
        unit: 'money',
      },
      {
        name: 'shipped_within_ordered_OSLO-3',
        ok: false,
        expected: 2,
        actual: 3,
        message: 'sum(ShipmentItem.qty) must never exceed ordered minus cancelled',
        unit: 'count',
      },
      {
        name: 'refunded_igst_within_invoice',
        ok: false,
        expected: 381_341,
        actual: 400_000,
        message: "the IGST booked refunds give back must never exceed the order's IGST",
        unit: 'money',
      },
      {
        name: 'check_from_a_later_phase',
        ok: false,
        expected: 100_000,
        actual: 150_000,
        message: 'A sentence from the server.',
        unit: 'money',
      },
      {
        name: 'refund_lines_match_OSLO-3',
        ok: true,
        expected: 1,
        actual: 1,
        message: 'OrderItem.refundedQty must equal the units of its booked refunds',
        unit: 'count',
      },
      {
        name: 'another_check_from_a_later_phase',
        ok: true,
        expected: 7,
        actual: 7,
        message: 'Another sentence from the server.',
        unit: 'count',
      },
    ];
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() =>
          ok({
            ...detail,
            status: 'CANCELLED',
            integrity: { ...detail.integrity, ok: false, checks },
          }),
        ),
      ),
    );
    const { container } = render(
      <OrderViewScreen />,
      'ORDER_MANAGER',
      '/orders/view',
      'id=ord_1&tab=integrity',
    );

    const failing = within(
      await screen.findByRole('list', { name: 'Checks that fail' }),
    ).getAllByRole('listitem');
    expect(screen.getByText('4 of 7 checks fail. Each one says what to do.')).toBeInTheDocument();
    expect(failing[0]).toHaveTextContent('A closed order keeps no money');
    expect(failing[0]).toHaveTextContent(/Expected ₹\s?0, found ₹\s?24,999/);
    expect(failing[0]).toHaveTextContent(/What to do: .*refunded in full/);
    expect(failing[1]).toHaveTextContent('No more shipped than ordered (SKU OSLO-3)');
    expect(failing[1]).toHaveTextContent('Expected 2, found 3');
    expect(failing[2]).toHaveTextContent('No more IGST is refunded than the invoice charged');
    expect(failing[2]).toHaveTextContent(/Expected ₹\s?3,813.41, found ₹\s?4,000/);
    expect(failing[2]).toHaveTextContent(/What to do: Raise no further refund/);
    // BC-42: a check the admin has no words for yet still shows its figures in the server's unit.
    expect(failing[3]).toHaveTextContent('check_from_a_later_phase');
    expect(failing[3]).toHaveTextContent('A sentence from the server.');
    expect(failing[3]).toHaveTextContent(/Expected ₹\s?1,000, found ₹\s?1,500/);
    expect(failing[3]).not.toHaveTextContent('What to do');
    // Passing checks carry no figures: a limit would read "expected X, found 0" as if it failed.
    expect(screen.getByText('The other 3 checks pass')).toBeInTheDocument();
    const passing = within(screen.getByRole('list', { name: 'Checks that pass' })).getAllByRole(
      'listitem',
    );
    expect(passing[0]).toHaveTextContent('The confirmed order has taken its stock off');
    expect(passing[0]).not.toHaveTextContent(/What to do|Expected/);
    expect(passing[1]).toHaveTextContent('The units refunded match the refunds (SKU OSLO-3)');
    expect(passing[2]).toHaveTextContent('another_check_from_a_later_phase');
    expect(passing[2]).toHaveTextContent('Another sentence from the server.');
    expect(passing[2]).not.toHaveTextContent('Expected');
    await expectNoA11yViolations(container);
  });

  it("words each parcel's cash on delivery by where the parcel is, with the server's amounts", async () => {
    const parcel = (n: number, status: string, codAmountPaise: number) => ({
      ...shipment,
      id: `sh_${n}`,
      shipmentNumber: `SH-${n}`,
      status,
      codAmountPaise,
    });
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(detail)),
      ),
      http.get(
        `${API}/admin/orders/CW-1001/shipments`,
        guarded(() =>
          ok({
            shipments: [
              parcel(1, 'READY', 2_499_900),
              parcel(2, 'DRAFT', 0),
              parcel(3, 'DELIVERED', 1_000_000),
              parcel(4, 'RTO_INITIATED', 500_000),
            ],
          }),
        ),
      ),
    );
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1&tab=fulfilment');

    const list = await screen.findByRole('list', { name: 'Shipments' });
    expect(
      await within(list).findByText(/^Cash on delivery: ₹\s?24,999 to collect$/),
    ).toBeInTheDocument();
    expect(within(list).getByText('Cash on delivery: Nothing to collect')).toBeInTheDocument();
    expect(
      within(list).getByText(/^Cash on delivery: ₹\s?10,000 was due on delivery$/),
    ).toBeInTheDocument();
    expect(
      within(list).getByText(/^Cash on delivery: ₹\s?5,000, not collected: coming back to us$/),
    ).toBeInTheDocument();
  });

  it('lists the documents and downloads one only through its number', async () => {
    // The re-pinned type (backend 29227b1): no orderId, shipmentId, mimeType or downloadUrl.
    const invoice: OrderDocumentDto = {
      id: 'doc_1',
      type: 'TAX_INVOICE',
      documentNumber: 'INV/26/0001',
      totalPaise: 2_499_900,
      taxPaise: 381_341,
      sizeBytes: 2_950,
      checksum: 'sha256-3f9a',
      issuedAt: '2026-09-25T06:00:00.000Z',
    };
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(detail)),
      ),
      http.get(
        `${API}/admin/orders/CW-1001/documents`,
        guarded(() => ok([invoice])),
      ),
      http.get(
        `${API}/admin/documents/:documentNumber/download`,
        guarded(
          () =>
            new HttpResponse('%PDF-1.7', {
              headers: {
                'content-type': 'application/pdf',
                'content-disposition': 'attachment; filename="INV-26-0001.pdf"',
              },
            }),
        ),
      ),
    );
    const createObjectURL = vi.fn(() => 'blob:invoice');
    const original = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    onTestFinished(() => void Object.assign(URL, original));
    const user = userEvent.setup();
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1&tab=documents');

    const list = await screen.findByRole('list', { name: 'Order documents' });
    expect(within(list).getByText('Tax invoice')).toBeInTheDocument();
    // Its date as the PDF prints it: the IST day, DD/MM/YYYY (backend b285be9).
    expect(within(list).getByText('Dated 25/09/2026')).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: /^Download\s*INV\/26\/0001$/ }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
    expect(callsTo(`${V1}/documents/INV%2F26%2F0001/download`, 'GET')).toHaveLength(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('ships by hand in one step: the courier with its AWB, AWB_TAKEN on its field (UX-46)', async () => {
    let attempts = 0;
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(detail)),
      ),
      http.get(
        `${API}/admin/orders/CW-1001/shipments`,
        guarded(() => ok({ shipments: [], remaining: [left({ shipped: 0, remaining: 2 })] })),
      ),
      http.post(
        `${API}/admin/orders/CW-1001/shipments`,
        guarded(
          () => {
            attempts += 1;
            return attempts === 1
              ? errorBody(409, 'AWB_TAKEN', 'AWB DL123456 is already on shipment SH-9', {
                  field: 'awbNumber',
                  awbNumber: 'DL123456',
                  shipmentNumber: 'SH-9',
                  orderNumber: 'CW-0999',
                  courierName: 'Delhivery',
                })
              : ok({ ...shipment, status: 'AWB_ASSIGNED', awbNumber: 'DL123457' }, 201);
          },
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1&tab=fulfilment');
    await user.click(await screen.findByRole('button', { name: 'Ship items' }));
    const dialog = await screen.findByRole('dialog');
    const awb = within(dialog).getByLabelText('Tracking number (AWB)');
    await user.type(awb, 'DL123456');
    await user.click(within(dialog).getByRole('button', { name: 'Create shipment' }));
    // shipmentCreateBodySchema: an AWB goes with its courier; nothing is sent.
    expect(within(dialog).getByLabelText('Courier')).toHaveAccessibleDescription(
      'An AWB needs the courier it belongs to',
    );
    expect(callsTo(`${V1}/orders/CW-1001/shipments`, 'POST')).toHaveLength(0);

    await user.type(within(dialog).getByLabelText('Courier'), 'Delhivery');
    await user.type(
      within(dialog).getByLabelText('Tracking link (https)'),
      'https://track.example/DL123456',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Create shipment' }));
    await waitFor(() =>
      expect(awb).toHaveAccessibleDescription(
        'AWB DL123456 is already on parcel SH-9 of order CW-0999 (Delhivery). Check the number on the docket.',
      ),
    );
    await waitFor(() => expect(awb).toHaveFocus());
    expect(callsTo(`${V1}/orders/CW-1001/shipments`, 'POST')[0]!.body).toEqual({
      manual: true,
      items: [{ orderItemId: 'oi_1', qty: 2 }],
      courierName: 'Delhivery',
      awbNumber: 'DL123456',
      trackingUrl: 'https://track.example/DL123456',
    });

    await user.clear(awb);
    await user.type(awb, 'DL123457');
    await user.click(within(dialog).getByRole('button', { name: 'Create shipment' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(callsTo(`${V1}/orders/CW-1001/shipments`, 'POST')).toHaveLength(2);
  });

  it('creates a manual shipment with an idempotency key, re-reads the parcels and issues the invoice once', async () => {
    const keys: (string | null)[] = [];
    let created = false;
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(detail)),
      ),
      http.get(
        `${API}/admin/orders/CW-1001/shipments`,
        guarded(() =>
          ok({
            shipments: created ? [shipment] : [],
            remaining: [left({ shipped: created ? 1 : 0, remaining: created ? 1 : 2 })],
          }),
        ),
      ),
      http.post(
        `${API}/admin/orders/CW-1001/shipments`,
        guarded(
          (_a, request) => {
            keys.push(request.headers.get('idempotency-key'));
            created = true;
            return ok({ ...shipment, codAmountPaise: 0 }, 201);
          },
          { csrf: true },
        ),
      ),
      http.get(
        `${API}/admin/orders/CW-1001/documents`,
        guarded(() => ok([])),
      ),
      http.post(
        `${API}/admin/orders/CW-1001/documents/invoice`,
        guarded(
          (_a, request) => {
            keys.push(request.headers.get('idempotency-key'));
            return ok({ type: 'TAX_INVOICE', documentNumber: 'INV/26/0001', issuedAt: '' }, 201);
          },
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1&tab=fulfilment');

    await user.click(await screen.findByRole('button', { name: 'Ship items' }));
    const dialog = await screen.findByRole('dialog');
    const qty = within(dialog).getByLabelText('Quantity of Oslo sofa to ship');
    await user.clear(qty);
    await user.type(qty, '1');
    await user.click(within(dialog).getByRole('button', { name: 'Create shipment' }));
    await waitFor(() => expect(callsTo(`${V1}/orders/CW-1001/shipments`, 'POST')).toHaveLength(1));
    expect(callsTo(`${V1}/orders/CW-1001/shipments`, 'POST')[0]!.body).toEqual({
      manual: true,
      items: [{ orderItemId: 'oi_1', qty: 1 }],
    });

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // The parcel list is read again; the amount shown is the server's, not the create response's.
    const parcels = await screen.findByRole('list', { name: 'Shipments' });
    expect(
      await within(parcels).findByText(/Cash on delivery: ₹\s?24,999 to collect/),
    ).toBeInTheDocument();
    expect(callsTo(`${V1}/orders/CW-1001/shipments`, 'GET').length).toBeGreaterThanOrEqual(2);
    await user.click(screen.getByRole('tab', { name: 'Documents' }));
    await user.click(await screen.findByRole('button', { name: 'Issue tax invoice' }));
    // A permanent document: nothing is issued until the operator confirms.
    const confirm = await screen.findByRole('alertdialog', {
      name: 'Issue the tax invoice for CW-1001?',
    });
    expect(callsTo(`${V1}/orders/CW-1001/documents/invoice`, 'POST')).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Issue tax invoice' }));
    await waitFor(() =>
      expect(callsTo(`${V1}/orders/CW-1001/documents/invoice`, 'POST')).toHaveLength(1),
    );
    expect(keys).toHaveLength(2);
    expect(keys.every((k) => typeof k === 'string' && k.length > 10)).toBe(true);
  });

  it('offers only what the server says is left to ship, never units already in a packed parcel', async () => {
    // One of the two sofas sits in a packed parcel; the order line still says nothing is fulfilled.
    let counts = { shipped: 1, remaining: 1 };
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(detail)),
      ),
      http.get(
        `${API}/admin/orders/CW-1001/shipments`,
        guarded(() =>
          ok({ shipments: [{ ...shipment, status: 'READY' }], remaining: [left(counts)] }),
        ),
      ),
    );
    const user = userEvent.setup();
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1');

    await user.click(await screen.findByRole('button', { name: 'Ship items' }));
    const dialog = await screen.findByRole('dialog');
    const qty = await within(dialog).findByLabelText('Quantity of Oslo sofa to ship');
    expect(qty).toHaveValue('1');
    expect(within(qty.closest('tr')!).getAllByRole('cell')[1]).toHaveTextContent('1');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Both sofas are in parcels now: the dialog says so and offers nothing to create.
    counts = { shipped: 2, remaining: 0 };
    await user.click(screen.getByRole('button', { name: 'Ship items' }));
    const again = await screen.findByRole('dialog');
    expect(await within(again).findByText('Nothing left to ship')).toBeInTheDocument();
    expect(
      within(again).queryByRole('button', { name: 'Create shipment' }),
    ).not.toBeInTheDocument();
    expect(callsTo(`${V1}/orders/CW-1001/shipments`, 'POST')).toHaveLength(0);
  });

  it('shows a refused shipment line on that line, read against the items sent (b5bd676)', async () => {
    const chair = {
      ...left({ shipped: 0, remaining: 1 }),
      orderItemId: 'oi_2',
      sku: 'NOOK-1',
      productName: 'Nook chair',
      ordered: 1,
    };
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(detail)),
      ),
      http.get(
        `${API}/admin/orders/CW-1001/shipments`,
        guarded(() =>
          ok({ shipments: [], remaining: [left({ shipped: 0, remaining: 2 }), chair] }),
        ),
      ),
      http.post(
        `${API}/admin/orders/CW-1001/shipments`,
        guarded(
          () =>
            errorBody(422, 'SHIPMENT_OVER_QUANTITY', 'Only 1 of NOOK-1 is left to ship', {
              orderItemId: 'oi_2',
              requested: 2,
              remaining: 1,
              field: 'items.0.qty',
            }),
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1&tab=fulfilment');

    await user.click(await screen.findByRole('button', { name: 'Ship items' }));
    const dialog = await screen.findByRole('dialog');
    // Only the chair is sent, so `items.0` is the chair, not the table's first row.
    await user.clear(await within(dialog).findByLabelText('Quantity of Oslo sofa to ship'));
    const units = within(dialog).getByLabelText('Quantity of Nook chair to ship');
    await user.clear(units);
    await user.type(units, '2');
    await user.click(within(dialog).getByRole('button', { name: 'Create shipment' }));

    const words = 'Only 1 of NOOK-1 is left to ship';
    expect(await within(dialog).findByText(words)).toBeVisible();
    expect(within(dialog).getAllByText(words)).toHaveLength(1);
    expect(units).toHaveAccessibleDescription(words);
    expect(units).toHaveAttribute('aria-invalid', 'true');
    await waitFor(() => expect(units).toHaveFocus());
    expect(units).toHaveValue('2');
    expect(within(dialog).getByLabelText('Quantity of Oslo sofa to ship')).not.toHaveAttribute(
      'aria-invalid',
    );
    expect(callsTo(`${V1}/orders/CW-1001/shipments`, 'POST')[0]!.body).toMatchObject({
      items: [{ orderItemId: 'oi_2', qty: 2 }],
    });
  });

  it('says which units a refund took off the shipping before dispatch (A-078)', async () => {
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(detail)),
      ),
      http.get(
        `${API}/admin/orders/CW-1001/shipments`,
        guarded(() =>
          ok({
            shipments: [],
            remaining: [{ ...left({ shipped: 0, remaining: 1 }), withdrawn: 1 }],
          }),
        ),
      ),
    );
    const user = userEvent.setup();
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1');

    await user.click(await screen.findByRole('button', { name: 'Ship items' }));
    const dialog = await screen.findByRole('dialog');
    const qty = await within(dialog).findByLabelText('Quantity of Oslo sofa to ship');
    expect(qty).toHaveValue('1');
    expect(within(qty.closest('tr')!).getByText('Refunded before dispatch: 1')).toBeVisible();
  });

  it('says what the empty shipping list will hold (UX-82)', async () => {
    server.use(
      http.get(
        `${API}/admin/orders/ord_1`,
        guarded(() => ok(detail)),
      ),
      http.get(
        `${API}/admin/orders/CW-1001/shipments`,
        guarded(() => ok({ shipments: [], remaining: [] })),
      ),
    );
    render(<OrderViewScreen />, 'ORDER_MANAGER', '/orders/view', 'id=ord_1&tab=fulfilment');
    expect(await screen.findByText('Nothing shipped yet')).toBeVisible();
    expect(
      screen.getByText('Each parcel sent for this order appears here, with its tracking.'),
    ).toBeVisible();
  });
});

describe('Shipments', () => {
  it('records a tracking number and shows the cash on delivery from a fresh read only', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let reads = 0;
    server.use(
      http.get(
        `${API}/admin/shipments`,
        guarded(() => ok([shipment], 200, meta(1))),
      ),
      http.get(
        `${API}/admin/shipments/SH-1`,
        guarded(async () => {
          reads += 1;
          if (reads === 1) {
            await held;
            return ok(shipment);
          }
          // The re-read after the tracking number fails once (an overloaded API, say).
          if (reads === 2) return errorBody(500, 'INTERNAL_SERVER_ERROR', 'Something went wrong');
          // The tracking number moved the amount: another parcel of the order now collects part.
          return ok({
            ...shipment,
            awbNumber: 'DL123456',
            status: 'AWB_ASSIGNED',
            codAmountPaise: 1_999_900,
          });
        }),
      ),
      http.post(
        `${API}/admin/shipments/SH-1/awb`,
        guarded(() => ok({ ...shipment, awbNumber: 'DL123456', status: 'AWB_ASSIGNED' }), {
          csrf: true,
        }),
      ),
    );
    // An amount from an earlier visit is still in the cache.
    const queryClient = testQueryClient();
    queryClient.setQueryData(orderKeys.shipment('SH-1'), { ...shipment, codAmountPaise: 999_900 });
    const user = userEvent.setup();
    render(<ShipmentsScreen />, 'ORDER_MANAGER', '/orders/shipments', 'n=SH-1', queryClient);

    const sheet = await screen.findByRole('dialog');
    expect(await within(sheet).findByText('Checking the amount…')).toBeInTheDocument();
    expect(within(sheet).queryByText(/₹\s?9,999/)).not.toBeInTheDocument();
    release();
    expect(await within(sheet).findByText(/₹\s?24,999 to collect/)).toBeInTheDocument();

    await user.click(within(sheet).getByRole('button', { name: 'Add tracking number' }));
    const dialog = await screen.findByRole('dialog', { name: /Tracking number for SH-1/ });
    await user.type(within(dialog).getByLabelText('Courier'), 'Delhivery');
    await user.type(within(dialog).getByLabelText('Tracking (AWB) number'), 'DL123456');
    await user.click(within(dialog).getByRole('button', { name: 'Save tracking number' }));

    await waitFor(() => expect(callsTo(`${V1}/shipments/SH-1/awb`, 'POST')).toHaveLength(1));
    expect(callsTo(`${V1}/shipments/SH-1/awb`, 'POST')[0]!.body).toEqual({
      manualAwb: 'DL123456',
      manualCourierName: 'Delhivery',
    });
    // A failed re-read never falls back to the amount read before the write.
    expect(await within(sheet).findByText("Couldn't check the amount")).toBeInTheDocument();
    expect(within(sheet).queryByText(/₹\s?24,999/)).not.toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Check the amount again' }));
    expect(await within(sheet).findByText(/₹\s?19,999 to collect/)).toBeInTheDocument();
  });

  it('dates a manual step when it happened, in India time, and says a later moment is refused (267959a)', async () => {
    const picked = {
      ...shipment,
      status: 'AWB_ASSIGNED',
      awbNumber: 'DL123457',
      allowedActions: [
        {
          action: 'CHANGE_STATUS',
          toStatuses: ['PICKED_UP', 'CANCELLATION_REQUESTED', 'CANCELLED'],
        },
        { action: 'CANCEL' },
      ],
    };
    let answered = 0;
    server.use(
      http.get(
        `${API}/admin/shipments`,
        guarded(() => ok([picked], 200, meta(1))),
      ),
      http.get(
        `${API}/admin/shipments/SH-1`,
        guarded(() => ok(picked)),
      ),
      http.post(
        `${API}/admin/shipments/SH-1/status`,
        guarded(
          () => {
            answered += 1;
            return answered === 1
              ? errorBody(422, 'VALIDATION_ERROR', 'Request validation failed', [
                  {
                    location: 'body',
                    path: 'occurredAt',
                    code: 'custom',
                    message: 'In the future',
                  },
                ])
              : ok({ ...picked, status: 'PICKED_UP' });
          },
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<ShipmentsScreen />, 'ORDER_MANAGER', '/orders/shipments', 'n=SH-1');
    const sheet = await screen.findByRole('dialog');
    await user.click(await within(sheet).findByRole('button', { name: 'Update status' }));
    const dialog = await screen.findByRole('dialog', { name: /^Update SH-1/ });
    expect(
      within(dialog).getByText(
        'What you write here is for the team. Customers see our standard words.',
      ),
    ).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText('New status'), 'PICKED_UP');
    const day = within(dialog).getByLabelText('Day');
    await user.type(day, '2026-12-21');
    await user.type(within(dialog).getByLabelText('Time (optional)'), '18:30');
    await user.click(within(dialog).getByRole('button', { name: 'Save update' }));
    await waitFor(() =>
      expect(day).toHaveAccessibleDescription(
        expect.stringContaining('That is later than now. Enter when it actually happened.'),
      ),
    );
    expect(callsTo(`${V1}/shipments/SH-1/status`, 'POST')[0]!.body).toMatchObject({
      status: 'PICKED_UP',
      occurredAt: '2026-12-21T18:30',
    });
  });

  it('says a cancel of a collected parcel is a request to the courier (8cc3cc2)', async () => {
    const out = {
      ...shipment,
      status: 'OUT_FOR_DELIVERY',
      awbNumber: 'DL123457',
      allowedActions: [{ action: 'CANCEL' }],
    };
    server.use(
      http.get(
        `${API}/admin/shipments`,
        guarded(() => ok([out], 200, meta(1))),
      ),
      http.get(
        `${API}/admin/shipments/SH-1`,
        guarded(() => ok(out)),
      ),
      http.post(
        `${API}/admin/shipments/SH-1/cancel`,
        guarded(() => ok({ ...out, status: 'CANCELLATION_REQUESTED', allowedActions: [] }), {
          csrf: true,
        }),
      ),
    );
    const user = userEvent.setup();
    render(<ShipmentsScreen />, 'ORDER_MANAGER', '/orders/shipments', 'n=SH-1');
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).queryByRole('button', { name: 'Update status' })).not.toBeInTheDocument();
    await user.click(await within(sheet).findByRole('button', { name: 'Cancel shipment' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel SH-1?' });
    expect(
      within(dialog).getByText(
        'What you write here is for the team. Customers see our standard words.',
      ),
    ).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Reason'), 'Customer moved house');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel shipment' }));
    await waitFor(() =>
      expect(notifySuccess).toHaveBeenCalledWith(
        'Cancellation requested from the courier. The parcel stays with them until they confirm it.',
      ),
    );
  });

  it('decides a delivery problem only as it lists, sends the day as a date, and shows a settled one settled (A-210, c6becc1)', async () => {
    const ndr = (id: string, status: string, allowed: string[]) => ({
      id,
      shipmentId: 'sh_1',
      shipmentNumber: 'SH-1',
      orderId: 'ord_1',
      orderNumber: 'CW-1001',
      awbNumber: 'DL123457',
      reason: 'Customer not available',
      reasonCode: null,
      attemptCount: 1,
      status,
      actionTaken: null,
      actionNote: null,
      actedById: null,
      actedAt: null,
      raisedAt: '2026-12-20T05:00:00.000Z',
      allowedActions: allowed.map((action) => ({ action })),
    });
    server.use(
      http.get(
        `${API}/admin/shipments`,
        guarded(() => ok([shipment], 200, meta(1))),
      ),
      http.get(
        `${API}/admin/ndr`,
        guarded(() =>
          ok(
            [ndr('ndr_1', 'OPEN', ['REATTEMPT', 'RETURN']), ndr('ndr_2', 'RESOLVED', [])],
            200,
            meta(2),
          ),
        ),
      ),
      http.post(
        `${API}/admin/ndr/ndr_1/action`,
        guarded(
          () =>
            errorBody(422, 'VALIDATION_ERROR', 'Request validation failed', [
              { location: 'body', path: 'reattemptDate', code: 'custom', message: 'Past' },
            ]),
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<ShipmentsScreen />, 'ORDER_MANAGER', '/orders/shipments');
    await user.click(await screen.findByRole('tab', { name: 'Delivery problems' }));
    const list = await screen.findByRole('list', { name: 'Delivery problems' });
    const rows = within(list).getAllByRole('listitem');
    expect(within(rows[1]!).getByText('Settled')).toBeInTheDocument();
    expect(within(rows[1]!).queryByRole('button', { name: /Decide/ })).not.toBeInTheDocument();
    await user.click(within(rows[0]!).getByRole('button', { name: /Decide/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByRole('radio')).toHaveLength(2);
    await user.click(within(dialog).getByRole('radio', { name: /another delivery attempt/ }));
    const day = within(dialog).getByLabelText('Try again on');
    await user.type(day, '2026-12-24');
    await user.click(within(dialog).getByRole('button', { name: 'Record action' }));
    await waitFor(() =>
      expect(day).toHaveAccessibleDescription('Pick the day the courier should try again.'),
    );
    expect(callsTo(`${V1}/ndr/ndr_1/action`, 'POST')[0]!.body).toEqual({
      action: 'REATTEMPT',
      reattemptDate: '2026-12-24',
    });
  });

  it('links the parcel to where the customer follows it (UX-46)', async () => {
    const booked = {
      ...shipment,
      status: 'AWB_ASSIGNED',
      awbNumber: 'DL123457',
      providerCourierName: 'Delhivery',
      trackingUrl: 'https://track.example/DL123457',
      allowedActions: [],
    };
    server.use(
      http.get(
        `${API}/admin/shipments`,
        guarded(() => ok([booked], 200, meta(1))),
      ),
      http.get(
        `${API}/admin/shipments/SH-1`,
        guarded(() => ok(booked)),
      ),
    );
    render(<ShipmentsScreen />, 'ORDER_MANAGER', '/orders/shipments', 'n=SH-1');
    const sheet = await screen.findByRole('dialog');
    expect(
      await within(sheet).findByRole('link', { name: 'https://track.example/DL123457' }),
    ).toHaveAttribute('href', 'https://track.example/DL123457');
    expect(within(sheet).getByText('Delhivery')).toBeInTheDocument();
  });

  it('offers nothing on a finished parcel, never calls a requested cancel done, and weighs in kg', async () => {
    let current: unknown = {
      ...shipment,
      status: 'DELIVERED',
      deliveredAt: '2026-09-27T05:00:00.000Z',
      allowedActions: [],
    };
    server.use(
      http.get(
        `${API}/admin/shipments`,
        guarded(() => ok([shipment], 200, meta(1))),
      ),
      http.get(
        `${API}/admin/shipments/SH-1`,
        guarded(() => ok(current)),
      ),
    );
    const { unmount } = render(<ShipmentsScreen />, 'ORDER_MANAGER', '/orders/shipments', 'n=SH-1');
    const sheet = await screen.findByRole('dialog');
    expect(await within(sheet).findByText('40 kg')).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: 'Update status' })).not.toBeInTheDocument();
    expect(
      within(sheet).queryByRole('button', { name: 'Cancel shipment' }),
    ).not.toBeInTheDocument();
    unmount();

    current = {
      ...shipment,
      status: 'CANCELLATION_REQUESTED',
      cancelReason: 'Address changed',
      allowedActions: [
        {
          action: 'CHANGE_STATUS',
          toStatuses: ['CANCELLED', 'IN_TRANSIT', 'DELIVERED', 'RTO_INITIATED'],
        },
        { action: 'CANCEL' },
      ],
    };
    render(<ShipmentsScreen />, 'ORDER_MANAGER', '/orders/shipments', 'n=SH-1');
    const again = await screen.findByRole('dialog');
    expect(await within(again).findByText('Cancellation asked because')).toBeInTheDocument();
    expect(within(again).getByRole('button', { name: 'Update status' })).toBeInTheDocument();
  });

  it('links a delivery problem to its parcel and its order and says the decision in words', async () => {
    server.use(
      http.get(
        `${API}/admin/shipments`,
        guarded(() => ok([shipment], 200, meta(1))),
      ),
      http.get(
        `${API}/admin/ndr`,
        guarded(() =>
          ok(
            [
              {
                id: 'ndr_1',
                shipmentId: 'sh_1',
                shipmentNumber: 'SH-1',
                orderNumber: 'CW-1001',
                awbNumber: 'DL123456',
                reason: 'Customer not available',
                reasonCode: null,
                attemptCount: 1,
                status: 'OPEN',
                actionTaken: 'CONTACT_BUYER',
                actionNote: null,
                actedById: null,
                actedAt: null,
                raisedAt: '2026-09-26T05:00:00.000Z',
              },
            ],
            200,
            meta(1),
          ),
        ),
      ),
    );
    const user = userEvent.setup();
    render(<ShipmentsScreen />, 'ORDER_MANAGER', '/orders/shipments');
    await user.click(await screen.findByRole('tab', { name: 'Delivery problems' }));
    const list = await screen.findByRole('list', { name: 'Delivery problems' });
    expect(within(list).getByRole('link', { name: 'SH-1' })).toHaveAttribute(
      'href',
      '/orders/shipments?n=SH-1',
    );
    expect(within(list).getByRole('link', { name: 'Order CW-1001' })).toHaveAttribute(
      'href',
      '/orders?q=CW-1001',
    );
    expect(within(list).getByText('Decided: Contact the customer')).toBeInTheDocument();
  });
});

describe('Needs attention', () => {
  const base = (kind: string, orderId: string | null, orderNumber: string | null) => ({
    kind,
    orderId,
    orderNumber,
    canRetry: false,
  });
  const queue = {
    refunds: [
      {
        ...base('CAPTURE_ON_CLOSED_ORDER', 'ord_2', 'CW-1002'),
        id: 'ref_1',
        refundNumber: 'CW-1002/R01',
        status: 'REQUESTED',
        amountPaise: 2_499_900,
        executionAttempt: 0,
        executionLockedAt: null,
        providerRefundId: null,
        capacityHeldPaise: 0,
        reason: 'The order is closed but still holds this money. Approve and execute the refund.',
      },
    ],
    reversals: [
      {
        ...base('REVERSAL_FAILED', null, null),
        id: 'rev_1',
        refundNumber: null,
        status: 'FAILED',
        amountPaise: 50_000,
        error: null,
        reason:
          "Razorpay refused to take this partner's share back. Retry it once the cause is fixed.",
        canRetry: true,
      },
    ],
    stock: [
      {
        ...base('STOCK_NOT_TAKEN', 'ord_1', 'CW-1001'),
        id: 'res_1',
        orderStatus: 'CONFIRMED',
        variantId: 'var_1',
        qty: 2,
        status: 'RESERVED',
        reason:
          'The order is confirmed but this stock was never taken off. The reconciliation sweep retries it; if it keeps failing, check the variant.',
      },
    ],
    transfers: [],
    webhooks: [],
    orders: [
      {
        ...base('FOLLOW_UP_FAILING', 'ord_3', 'CW-1003'),
        status: 'CONFIRMED',
        paymentStatus: 'CAPTURED',
        followUpAttempts: 5,
        error: 'SMTP timeout',
        reason:
          "What follows this order's confirmation (its stock, its Route transfers, the confirmation email) has failed 5 times: SMTP timeout. It keeps retrying on its own; fix the cause.",
      },
    ],
    cod: [
      {
        ...base('COD_UNCOLLECTED', 'ord_4', 'CW-1004'),
        status: 'DELIVERED',
        duePaise: 1_999_900,
        deliveredAt: '2026-09-20T06:30:00.000Z',
        daysSinceDelivery: 5,
        reason:
          'Delivered 5 days ago, and the ₹19,999 collected on delivery is not recorded. Get the cash from the crew or courier, then record it with "COD collected".',
      },
    ],
    outbox: [
      {
        ...base('OUTBOX_DEAD', 'ord_5', 'CW-1005'),
        id: 'obx_1',
        topic: 'order.confirmed',
        aggregateType: 'Order',
        aggregateId: 'ord_5',
        attempts: 8,
        error: 'Redis unavailable',
        failedAt: '2026-09-25T04:30:00.000Z',
        reason:
          'A background update failed after 8 tries: order.confirmed for Order ord_5. Nothing retries it, so the search index, the storefront or a count may stay out of date. Pass the error on to the technical team; for a catalogue or content record, saving the record again sends a fresh update.',
      },
    ],
    // A-020 (86dba3f, 0f01162): always sent since 64b1136.
    signIns: [],
    oneTimeCodes: [],
    total: 6,
  };
  const report = {
    scanned: 3,
    confirmed: 0,
    released: 0,
    expired: 0,
    waiting: 1,
    unreachable: 2,
    capturedWithoutTransfers: [],
    allocationMismatches: [],
    orphanReservations: 0,
    closedChecked: 0,
    refundsRequested: 1,
    transfersRepaired: 0,
    stepsFailed: ['transfer legs'],
    draftsExpired: 1,
    reservedMismatches: [{ variantId: 'var_9', sku: 'OSLO-3', reservedQty: 3, heldQty: 2 }],
  };
  const serveQueue = () =>
    server.use(
      http.get(
        `${API}/admin/payments/attention`,
        guarded(() => ok(queue)),
      ),
    );

  it('counts every entry of a group, and says when the API lists only a page of them (af4f71f)', async () => {
    const cut = { total: 120, truncated: true };
    const whole = (n: number) => ({ total: n, truncated: false });
    server.use(
      http.get(
        `${API}/admin/payments/attention`,
        guarded(() =>
          ok({
            ...queue,
            total: 125,
            counts: {
              refunds: cut,
              reversals: whole(1),
              stock: { total: 40, truncated: true },
              transfers: whole(0),
              webhooks: whole(0),
              orders: whole(1),
              outbox: whole(1),
              signIns: whole(0),
              oneTimeCodes: whole(0),
            },
          }),
        ),
      ),
    );
    render(<AttentionScreen />, 'ORDER_MANAGER', '/orders/attention');
    expect(await screen.findByText('125 entries waiting for a person.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Refunds (120)' })).toBeInTheDocument();
    expect(screen.getByText('Showing the newest 1 of 120.')).toBeInTheDocument();
    expect(screen.getByText('Showing the oldest 1 of 40.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Orders (1)' })).toBeInTheDocument();
  });

  it('words route transfers owed and not made as the handoff does (f1d4597)', () => {
    const lines = reportLines({ ...report, capturedWithoutTransfers: ['ord_7'] });
    expect(lines.map((line) => line.text)).toContain(
      'Route transfers owed and not made: the worker makes them; check the order if it stays listed (1)',
    );
  });

  it("groups the entries as the API does, each with its kind, the server's reason, who settles it and its order", async () => {
    serveQueue();
    const { container } = render(<AttentionScreen />, 'ORDER_MANAGER', '/orders/attention');

    expect(await screen.findByText('6 entries waiting for a person.')).toBeInTheDocument();
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual([
      'Refunds (1)',
      'Payout reversals (1)',
      'Stock (1)',
      'Orders (1)',
      'Cash on delivery (1)',
      'Background updates (1)',
    ]);
    const only = (group: string) =>
      within(screen.getByRole('list', { name: group })).getByRole('listitem');

    const refund = only('Refunds');
    expect(refund).toHaveTextContent('Money on a closed order');
    expect(refund).toHaveTextContent(/₹\s?24,999 · CW-1002\/R01 · requested/);
    expect(within(refund).getByRole('link', { name: 'Order CW-1002' })).toHaveAttribute(
      'href',
      '/orders/view?id=ord_2&tab=payments',
    );
    expect(refund).toHaveTextContent('Settled by the next check or by a person.');

    const reversal = only('Payout reversals');
    expect(reversal).toHaveTextContent("Razorpay refused to take this partner's share back.");
    expect(reversal).toHaveTextContent('retrying from the admin starts with online payment');
    expect(within(reversal).queryByRole('link')).not.toBeInTheDocument();

    const stock = only('Stock');
    expect(stock).toHaveTextContent('Stock never taken off');
    expect(stock).toHaveTextContent('2 units · on hold · order confirmed');
    expect(within(stock).getByRole('link', { name: 'Order CW-1001' })).toHaveAttribute(
      'href',
      '/orders/view?id=ord_1',
    );

    expect(only('Orders')).toHaveTextContent('Steps after confirmation failing');
    expect(only('Orders')).toHaveTextContent('confirmed · paid · 5 attempts');

    // A-129 (b275f69): the reason word for word, with the topic, record, attempts, time and error;
    // the order linked on its overview; nothing claims a retry or a sweep settles it.
    const outbox = only('Background updates');
    expect(outbox).toHaveTextContent('Background update failed');
    expect(outbox).toHaveTextContent(
      /order\.confirmed · Order ord_5 · 8 attempts · failed 25 Sep 2026, 10:00\sIST · Redis unavailable/,
    );
    expect(outbox).toHaveTextContent(queue.outbox[0]!.reason);
    expect(within(outbox).getByRole('link', { name: 'Order CW-1005' })).toHaveAttribute(
      'href',
      '/orders/view?id=ord_5',
    );
    expect(outbox).not.toHaveTextContent(/Settled by the next check|retried/);
    expect(within(outbox).queryByRole('button')).not.toBeInTheDocument();

    const cod = only('Cash on delivery');
    expect(cod).toHaveTextContent('Cash not recorded');
    expect(cod).toHaveTextContent(/₹\s?19,999 due · delivered 20 Sep 2026, 12:00 IST · 5 days ago/);
    expect(cod).toHaveTextContent('record it with "COD collected"');
    expect(within(cod).getByRole('link', { name: 'Order CW-1004' })).toHaveAttribute(
      'href',
      '/orders/view?id=ord_4&tab=payments',
    );

    expect(screen.queryByRole('button', { name: /retry|approve|execute/i })).toBeNull();
    await expectNoA11yViolations(container);
  });

  it('runs reconciliation once confirmed, shows its report in words and reads the queue again', async () => {
    serveQueue();
    server.use(
      http.post(
        `${API}/admin/orders/reconcile`,
        guarded(() => ok(report), { csrf: true }),
      ),
    );
    const user = userEvent.setup();
    render(<AttentionScreen />, 'ORDER_MANAGER', '/orders/attention');
    await screen.findByText('6 entries waiting for a person.');

    await user.click(screen.getByRole('button', { name: 'Run reconciliation' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Run reconciliation now?' });
    expect(callsTo(`${V1}/orders/reconcile`)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Run reconciliation' }));

    const found = await screen.findByRole('list', { name: 'What the run found' });
    expect(
      screen.getByText(/Reconciliation ran at .* IST: some things need a person/),
    ).toBeVisible();
    const lines = within(found)
      .getAllByRole('listitem')
      .map((line) => line.textContent);
    expect(lines).toEqual([
      'Orders waiting for an online payment checked: 3 orders. Confirmed: 0. Closed unpaid, with their stock given back: 0.',
      'Waiting for the bank: 1A payment is authorised, or may still be confirmed late. The stock stays held until it’s captured or the bank gives up.',
      'Couldn’t check: 2Razorpay couldn’t be reached. These orders are checked again on the next run.',
      "Refunds asked for: 1Each appears in its order's refunds as Requested.",
      'Checkouts that never finished, closed with their stock given back: 1',
      "Reserved stock doesn't add up for OSLO-3: the variant says 3 reserved, its holds add up to 2.Check the variant's stock against its history in Inventory.",
      'Confirming partner payouts with RazorpayThis step failed and runs again on the next sweep.',
    ]);
    expect(callsTo(`${V1}/orders/reconcile`, 'POST')[0]?.body).toEqual({});
    await waitFor(() => expect(callsTo(`${V1}/payments/attention`)).toHaveLength(2));
  });

  it('says so when reconciliation is already running, inside the dialog', async () => {
    serveQueue();
    server.use(
      http.post(
        `${API}/admin/orders/reconcile`,
        guarded(
          () =>
            errorBody(
              409,
              'RECONCILIATION_RUNNING',
              'Reconciliation is already running. Try again in a minute.',
            ),
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<AttentionScreen />, 'ORDER_MANAGER', '/orders/attention');
    await user.click(await screen.findByRole('button', { name: 'Run reconciliation' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Run reconciliation now?' });
    await user.click(within(dialog).getByRole('button', { name: 'Run reconciliation' }));

    expect(await within(dialog).findByText('Already running')).toBeVisible();
    expect(
      within(dialog).getByText('Reconciliation is already running. Try again in a minute.'),
    ).toBeVisible();
    expect(screen.queryByRole('list', { name: 'What the run found' })).toBeNull();
  });

  it('is refused to roles that cannot read refunds', async () => {
    render(<AttentionScreen />, 'CONTENT_MANAGER', '/orders/attention');
    expect(
      await screen.findByText("You don't have access to the attention queue"),
    ).toBeInTheDocument();
    expect(callsTo(`${V1}/payments/attention`)).toHaveLength(0);
  });
});

describe('Return statuses', () => {
  it('shows a return being completed as "Completing…" with what it means', () => {
    renderWithProviders(<StatusBadge status="COMPLETING" registry={RETURN_STATUS} />);
    expect(screen.getByText('Completing…')).toBeInTheDocument();
    expect(screen.getByText(/restock, then the refund/)).toBeInTheDocument();
  });
});

describe('Notification log', () => {
  it('names channels properly, keeps expected skips calm and names each order by its number (UX-16)', async () => {
    const log = (id: string, extra: object) => ({
      id,
      event: 'ORDER_CONFIRMED',
      channel: 'EMAIL',
      recipient: 'asha@example.test',
      status: 'SENT',
      orderId: 'ord_1',
      orderNumber: 'CW/2026-27/000123',
      shipmentId: null,
      error: null,
      sentAt: null,
      createdAt: '2026-09-25T04:00:00.000Z',
      ...extra,
    });
    server.use(
      http.get(
        `${API}/admin/notifications/logs`,
        guarded(() =>
          ok(
            [
              log('n_1', { status: 'SKIPPED', error: 'E-mail delivery is on hold' }),
              log('n_2', {
                channel: 'WHATSAPP',
                recipient: '+91 90000 00000',
                status: 'FAILED',
                error: 'Not a WhatsApp number',
                // 867b7cf: a dispatch for an id no order has logs its failure, with no number.
                orderId: 'ord_gone',
                orderNumber: null,
              }),
              log('n_3', { channel: 'SMS', orderId: null, orderNumber: null }),
            ],
            200,
            meta(3),
          ),
        ),
      ),
    );
    render(<NotificationsScreen />, 'ORDER_MANAGER', '/orders/notifications');
    const table = await screen.findByRole('table', { name: 'Notification log' });
    expect(within(table).getByText('E-mail')).toBeInTheDocument();
    expect(within(table).getByText('WhatsApp')).toBeInTheDocument();
    expect(within(table).getByText('E-mail delivery is on hold')).not.toHaveClass(
      'text-destructive',
    );
    expect(within(table).getByText('Not a WhatsApp number')).toHaveClass('text-destructive');
    expect(
      within(table).getByRole('link', { name: 'Open order CW/2026-27/000123' }),
    ).toHaveAttribute('href', '/orders/view?id=ord_1');
    const gone = within(table).getByText('Not a WhatsApp number').closest('tr')!;
    expect(within(gone).getByText('Order not found')).toBeInTheDocument();
    expect(within(gone).queryByRole('link')).toBeNull();
    expect(within(table).getAllByRole('link')).toHaveLength(1);
    expect(screen.getByText('Messages to customers are not sent yet')).toBeInTheDocument();
  });
});

describe('Reports', () => {
  it('offers only the reports the role may run and shows totals', async () => {
    let asked: URLSearchParams | null = null;
    server.use(
      http.get(
        `${API}/admin/reports`,
        guarded((_a, request) => {
          asked = new URL(request.url).searchParams;
          return asked.get('format') === 'json'
            ? ok({
                kind: 'SALES_SUMMARY',
                rowCount: 3,
                totals: { orders: 3, revenuePaise: 7_500_000, grossMarginPaise: 1_000_000 },
              })
            : new HttpResponse('a,b\n1,2\n', { headers: { 'content-type': 'text/csv' } });
        }),
      ),
    );
    const user = userEvent.setup();
    render(<ReportsScreen />, 'ORDER_MANAGER', '/orders/reports');

    const kind = await screen.findByLabelText('Report');
    const labels = within(kind)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(labels).toEqual([
      'Sales summary',
      'GST by HSN code',
      'Top products',
      'Inventory movement',
    ]);
    await user.click(screen.getByRole('button', { name: 'Show totals' }));
    const totals = await screen.findByLabelText('Report totals');
    expect(within(totals).getByText(/₹\s?75,000/)).toBeInTheDocument();
    // In words, not the API's keys; a key the screen does not know yet still reads as words.
    expect(
      within(totals)
        .getAllByRole('term')
        .map((t) => t.textContent),
    ).toEqual(['Rows', 'Orders', 'Revenue', 'Gross margin']);
    expect(asked!.get('kind')).toBe('SALES_SUMMARY');
    expect(asked!.get('format')).toBe('json');
  });

  it('defaults to the last 30 IST days and sends the days as picked, `to` the last day', async () => {
    // 01:30 IST on 7 December is still 6 December in UTC.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-06T20:00:00.000Z'));
    onTestFinished(() => void vi.useRealTimers());
    let asked: URLSearchParams | null = null;
    server.use(
      http.get(
        `${API}/admin/reports`,
        guarded((_a, request) => {
          asked = new URL(request.url).searchParams;
          return ok({ kind: 'SALES_SUMMARY', rowCount: 0, totals: {} });
        }),
      ),
    );
    const user = userEvent.setup();
    render(<ReportsScreen />, 'ORDER_MANAGER', '/orders/reports');

    expect(await screen.findByLabelText('To')).toHaveValue('2026-12-07');
    expect(screen.getByLabelText('From')).toHaveValue('2026-11-07');
    await user.click(screen.getByRole('button', { name: 'Show totals' }));
    await waitFor(() => expect(asked).not.toBeNull());
    // L5: date-only days; the API keeps the whole of `to` in India time, so no day is added.
    expect(asked!.get('from')).toBe('2026-11-07');
    expect(asked!.get('to')).toBe('2026-12-07');

    // A whole financial year is 365 days apart and fits.
    asked = null;
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-04-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2027-03-31' } });
    await user.click(screen.getByRole('button', { name: 'Show totals' }));
    await waitFor(() => expect(asked).not.toBeNull());
    expect([asked!.get('from'), asked!.get('to')]).toEqual(['2026-04-01', '2027-03-31']);

    // 366 calendar days is the most the API accepts (1 April to 1 April); one more is refused.
    asked = null;
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2027-04-02' } });
    await user.click(screen.getByRole('button', { name: 'Show totals' }));
    expect(await screen.findByText('A report may cover at most 366 days.')).toBeInTheDocument();
    expect(asked).toBeNull();
  });

  it("says the API's refusal of a day in words: one that does not exist, or a range over the cap", async () => {
    let refusal: { path: string; code: string; message: string } = {
      path: 'from',
      code: 'invalid_date',
      message: 'Invalid date',
    };
    server.use(
      http.get(
        `${API}/admin/reports`,
        guarded(() =>
          errorBody(422, 'VALIDATION_ERROR', 'Request validation failed', [
            { location: 'query', ...refusal },
          ]),
        ),
      ),
    );
    const user = userEvent.setup();
    render(<ReportsScreen />, 'ORDER_MANAGER', '/orders/reports');

    await user.click(await screen.findByRole('button', { name: 'Show totals' }));
    expect(await screen.findByText('Pick a date that exists.')).toBeInTheDocument();

    refusal = { path: 'to', code: 'custom', message: 'a report may not span more than 366 days' };
    await user.click(screen.getByRole('button', { name: 'Show totals' }));
    expect(await screen.findByText('A report may cover at most 366 days.')).toBeInTheDocument();
  });
});
