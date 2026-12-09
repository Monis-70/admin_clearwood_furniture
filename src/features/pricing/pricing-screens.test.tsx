import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { AuthGate } from '@/lib/auth/guards';
import type * as Notify from '@/lib/notify';
import { notifySuccess } from '@/lib/notify';
import { productDetail } from '@/tests/fixtures/catalog';
import { API, account, callsTo, errorBody, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { navigation } from '@/tests/navigation';
import { expectNoA11yViolations, renderWithProviders } from '@/tests/render';

import { CouponDialog } from './coupon-dialogs';
import { CouponsScreen } from './coupons-screen';
import { CustomerGroupsScreen } from './customer-groups-screen';
import { DiscountRulesScreen } from './discount-rules-screen';
import { PriceRulesScreen } from './price-rules-screen';
import type { CouponRow } from './promotions-api';
import { SimulatorScreen } from './simulator-screen';

vi.mock('@/lib/notify', async (original) => ({
  ...(await original<typeof Notify>()),
  notifySuccess: vi.fn(),
}));

const page = (items: unknown[]) =>
  ok(items, 200, {
    page: 1,
    limit: 25,
    total: items.length,
    totalPages: 1,
    hasNext: false,
    hasPrev: false,
  });

const lamp = productDetail({ id: 'prd_lamp', name: 'Diya Lamp', sku: 'LAMP-1' });

function serveCatalogSearch() {
  server.use(
    http.get(
      `${API}/admin/catalog/products`,
      guarded(() => page([lamp])),
    ),
    http.get(
      `${API}/admin/pricing/customer-groups`,
      guarded(() =>
        page([
          {
            id: 'grp_trade',
            code: 'TRADE',
            name: 'Trade partners',
            description: null,
            isDefault: false,
            priority: 200,
            discountBp: 500,
            isActive: true,
            version: 1,
            updatedAt: '2026-09-20T09:30:00.000Z',
          },
        ]),
      ),
    ),
  );
}

const breakdown = {
  currency: 'INR',
  lines: [
    {
      lineId: 'l1',
      productId: 'prd_lamp',
      variantId: null,
      qty: 2,
      baseUnitPaise: 250_000,
      unitPricePaise: 225_000,
      components: [
        {
          code: 'BASE',
          label: 'Base price',
          kind: 'BASE',
          amountPaise: 500_000,
          sourceType: 'PRODUCT',
        },
        {
          code: 'ADJ_1',
          label: 'Festive 10%',
          kind: 'ADJUSTMENT',
          amountPaise: -50_000,
          sourceType: 'ADJUSTMENT',
        },
      ],
      subtotalPaise: 450_000,
      discountPaise: 50_000,
      taxablePaise: 381_356,
      taxPaise: 68_644,
      taxRateBp: 1800,
      taxSplit: { cgstPaise: 34_322, sgstPaise: 34_322, igstPaise: 0 },
      totalPaise: 450_000,
      savingsPaise: 50_000,
      savingsPercentBp: 1000,
      isMadeToOrder: false,
    },
  ],
  components: [],
  subtotalPaise: 450_000,
  discountPaise: 50_000,
  shippingPaise: 0,
  taxPaise: 68_644,
  taxSplit: { cgstPaise: 34_322, sgstPaise: 34_322, igstPaise: 0 },
  roundingPaise: 0,
  grandTotalPaise: 450_000,
  totalSavingsPaise: 50_000,
  appliedRuleIds: ['adj_1'],
  placeOfSupply: {
    sellerStateCode: '27',
    buyerStateCode: '27',
    isIntraState: true,
    isFallback: false,
  },
  pricesIncludeTax: true,
  calculatedAt: '2026-09-26T10:00:00.000Z',
  engineVersion: 1,
  contextHash: 'abc',
};

function render(
  ui: React.ReactElement,
  role: 'SUPER_ADMIN' | 'CATALOG_MANAGER' | 'ORDER_MANAGER',
  path: string,
) {
  signInAs(account({ role }));
  const [pathname, search = ''] = path.split('?');
  navigation.reset(pathname, search);
  return renderWithProviders(<AuthGate>{ui}</AuthGate>);
}

describe('SimulatorScreen', () => {
  it('prices a sample cart through the API and lays out its breakdown and trace', async () => {
    serveCatalogSearch();
    server.use(
      http.get(
        `${API}/admin/catalog/price-adjustments/conflicts`,
        guarded(() =>
          ok([
            {
              scope: 'PRODUCT',
              priority: 100,
              window: { startsAt: null, endsAt: null },
              adjustmentIds: ['adj_1', 'adj_9'],
              names: ['Festive 10%', 'Diwali lamps'],
            },
          ]),
        ),
      ),
      http.post(
        `${API}/admin/pricing/simulate`,
        guarded(
          () =>
            ok({
              breakdown,
              // As the engine traces: a line's steps carry its line id, cart steps do not.
              trace: [
                { step: 'l1:base', ruleId: null, ruleName: 'Base price', matched: true },
                {
                  step: 'l1:adjustment',
                  ruleId: 'adj_1',
                  ruleName: 'Festive 10%',
                  matched: true,
                  amountPaise: -50_000,
                },
                {
                  step: 'l1:adjustment',
                  ruleId: 'adj_2',
                  ruleName: 'Bulk lamps',
                  matched: false,
                  reason: 'needs qty >= 5',
                },
                {
                  step: 'shipping',
                  ruleId: null,
                  ruleName: 'Delivery',
                  matched: false,
                  reason: 'no rate fits the cart',
                },
              ],
            }),
          { csrf: true },
        ),
      ),
    );
    const { container } = render(<SimulatorScreen />, 'CATALOG_MANAGER', '/pricing/simulator');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Find a product by name or SKU'), 'lamp');
    await user.click(await screen.findByRole('button', { name: 'Add Diya Lamp' }));
    const qty = screen.getByLabelText('Quantity of Diya Lamp');
    await user.clear(qty);
    await user.type(qty, '2');
    await user.type(screen.getByLabelText('Delivery pincode'), '400001');
    await user.click(screen.getByRole('button', { name: 'Price this cart' }));

    expect(await screen.findByText('Festive 10%', { selector: 'td' })).toBeInTheDocument();
    expect(callsTo('/api/v1/admin/pricing/simulate', 'POST')[0]!.body).toMatchObject({
      items: [{ productId: 'prd_lamp', qty: 2 }],
      pincode: '400001',
      channel: 'WEB',
      includeTrace: true,
    });
    // UX-68: grouped by line, then by step in the engine's order; cut-offs in words; collisions.
    const considered = screen.getByRole('group', { name: 'Rules considered' });
    const line = within(considered).getByRole('region', { name: 'Diya Lamp × 2' });
    const rules = within(line).getByRole('list', {
      name: 'Diya Lamp × 2: Price rules, the lowest priority number first',
    });
    expect(within(rules).getByText('Applied')).toBeInTheDocument();
    expect(within(rules).getByText('needs at least 5 in the line')).toBeInTheDocument();
    expect(await within(rules).findByText('Collides with “Diwali lamps”')).toBeInTheDocument();
    expect(
      within(line).getByRole('list', { name: 'Diya Lamp × 2: Base price' }),
    ).toBeInTheDocument();
    expect(within(considered).getByRole('region', { name: 'Whole cart' })).toHaveTextContent(
      'Delivery',
    );
    await expectNoA11yViolations(container);
  });

  it('says when the customer groups could not load, and loads them again on request (UX-70)', async () => {
    serveCatalogSearch();
    let failing = true;
    server.use(
      http.get(
        `${API}/admin/pricing/customer-groups`,
        guarded(() =>
          failing
            ? errorBody(503, 'SERVICE_UNAVAILABLE', 'Service unavailable')
            : page([
                {
                  id: 'grp_trade',
                  code: 'TRADE',
                  name: 'Trade partners',
                  description: null,
                  isDefault: false,
                  priority: 200,
                  discountBp: 500,
                  isActive: true,
                  version: 1,
                  updatedAt: '2026-09-20T09:30:00.000Z',
                },
              ]),
        ),
      ),
    );
    render(<SimulatorScreen />, 'SUPER_ADMIN', '/pricing/simulator');
    const group = await screen.findByLabelText('Customer group');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The customer groups could not be loaded, so the cart is priced as a guest.',
    );
    expect(group).toBeDisabled();
    expect(group).toHaveAccessibleDescription(/could not be loaded/);

    failing = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await within(group).findByRole('option', { name: 'Trade partners' }),
    ).toBeInTheDocument();
    expect(group).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('checks the sample cart before asking the API', async () => {
    serveCatalogSearch();
    render(<SimulatorScreen />, 'CATALOG_MANAGER', '/pricing/simulator');
    const user = userEvent.setup();
    // A role that cannot read customer groups is told why the choice is off (UX-70).
    expect(await screen.findByLabelText('Customer group')).toHaveAccessibleDescription(
      'Your role cannot read customer groups, so the cart is priced as a guest.',
    );
    await user.click(await screen.findByRole('button', { name: 'Price this cart' }));
    expect(await screen.findByText('Add at least one product.')).toBeInTheDocument();
    expect(callsTo('/api/v1/admin/pricing/simulate', 'POST')).toHaveLength(0);
  });
});

describe('PriceRulesScreen', () => {
  it('says when overlapping rules could not be checked, instead of showing nothing', async () => {
    let failing = true;
    server.use(
      http.get(
        `${API}/admin/catalog/price-adjustments`,
        guarded(() => page([])),
      ),
      http.get(
        `${API}/admin/catalog/price-adjustments/conflicts`,
        guarded(() =>
          failing ? errorBody(503, 'SERVICE_UNAVAILABLE', 'Service unavailable') : ok([]),
        ),
      ),
      http.get(
        `${API}/admin/catalog/categories/tree`,
        guarded(() => ok([])),
      ),
      http.get(
        `${API}/admin/catalog/attributes`,
        guarded(() => page([])),
      ),
    );
    render(<PriceRulesScreen />, 'CATALOG_MANAGER', '/pricing/price-rules');
    expect(await screen.findByText('Overlapping rules could not be checked')).toBeVisible();

    failing = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() =>
      expect(screen.queryByText('Overlapping rules could not be checked')).not.toBeInTheDocument(),
    );
  });
});

describe('DiscountRulesScreen', () => {
  it('says when a rule has ended, has not started or is used up, never just "Active"', async () => {
    const rule = (id: string, extra: object) => ({
      id,
      code: id.toUpperCase(),
      name: `Rule ${id}`,
      scope: 'CART',
      priority: 1,
      stopFurtherRules: false,
      conditionsJson: '{"match":"ALL","conditions":[]}',
      actionsJson: '[{"type":"PERCENT","valueBp":500}]',
      startsAt: null,
      endsAt: null,
      isActive: true,
      usageLimit: null,
      usedCount: 0,
      version: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      ...extra,
    });
    server.use(
      http.get(
        `${API}/admin/pricing/discount-rules`,
        guarded(() =>
          page([
            rule('dr_ended', { endsAt: '2020-01-31T18:29:59.000Z' }),
            rule('dr_later', { startsAt: '2099-01-01T00:00:00.000Z' }),
            rule('dr_used', { usageLimit: 10, usedCount: 10 }),
            rule('dr_live', { usageLimit: 10, usedCount: 3 }),
          ]),
        ),
      ),
    );
    render(<DiscountRulesScreen />, 'CATALOG_MANAGER', '/pricing/discount-rules');
    const table = await screen.findByRole('table');
    const status = (name: string) =>
      within(within(table).getByText(name).closest('tr')!).getByText(
        /^(Active|Off|Ended|Scheduled|Used up)$/,
      ).textContent;
    expect(status('Rule dr_ended')).toBe('Ended');
    expect(status('Rule dr_later')).toBe('Scheduled');
    expect(status('Rule dr_used')).toBe('Used up');
    expect(status('Rule dr_live')).toBe('Active');
  });

  it('creates a rule from conditions and discounts written in plain words', async () => {
    serveCatalogSearch();
    server.use(
      http.get(
        `${API}/admin/pricing/discount-rules`,
        guarded(() => page([])),
      ),
      http.post(
        `${API}/admin/pricing/discount-rules`,
        guarded(
          async (_a, request) =>
            ok({ id: 'dr_1', ...((await request.clone().json()) as object) }, 201),
          {
            csrf: true,
          },
        ),
      ),
    );
    render(<DiscountRulesScreen />, 'CATALOG_MANAGER', '/pricing/discount-rules');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New rule' }));
    const dialog = await screen.findByRole('dialog', { name: 'New automatic discount' });
    await user.type(within(dialog).getByRole('textbox', { name: /^Name/ }), 'Big cart 5%');
    await user.type(within(dialog).getByRole('textbox', { name: /^Code/ }), 'BIG_CART_5');
    await user.type(within(dialog).getByLabelText('Value'), '50000');
    await user.type(within(dialog).getByLabelText('Percent'), '5');
    await user.type(within(dialog).getByLabelText('At most (₹, optional)'), '5000');
    await user.click(within(dialog).getByRole('button', { name: 'Create rule' }));

    await waitFor(() =>
      expect(callsTo('/api/v1/admin/pricing/discount-rules', 'POST')).toHaveLength(1),
    );
    expect(callsTo('/api/v1/admin/pricing/discount-rules', 'POST')[0]!.body).toMatchObject({
      code: 'BIG_CART_5',
      scope: 'CART',
      conditions: {
        match: 'ALL',
        conditions: [
          { field: 'cartSubtotalPaise', operator: 'GREATER_OR_EQUAL', value: 5_000_000 },
        ],
      },
      actions: [{ type: 'PERCENT', valueBp: 500, maxDiscountPaise: 500_000 }],
    });
  });

  it('refuses an empty condition before sending', async () => {
    server.use(
      http.get(
        `${API}/admin/pricing/discount-rules`,
        guarded(() => page([])),
      ),
    );
    render(<DiscountRulesScreen />, 'CATALOG_MANAGER', '/pricing/discount-rules');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New rule' }));
    const dialog = await screen.findByRole('dialog', { name: 'New automatic discount' });
    await user.type(within(dialog).getByRole('textbox', { name: /^Name/ }), 'Broken');
    await user.type(within(dialog).getByRole('textbox', { name: /^Code/ }), 'BROKEN');
    await user.type(within(dialog).getByLabelText('Percent'), '5');
    await user.click(within(dialog).getByRole('button', { name: 'Create rule' }));
    expect(
      await within(dialog).findByText('Condition 1: choose or enter a value.'),
    ).toBeInTheDocument();
    expect(callsTo('/api/v1/admin/pricing/discount-rules', 'POST')).toHaveLength(0);
  });
});

describe('CouponsScreen', () => {
  it('creates a coupon with an idempotency key and shows the API refusal of a duplicate code', async () => {
    let attempts = 0;
    server.use(
      http.get(
        `${API}/admin/pricing/coupons`,
        guarded(() => page([])),
      ),
      http.get(
        `${API}/admin/catalog/categories/tree`,
        guarded(() => ok([])),
      ),
      http.get(
        `${API}/admin/pricing/customer-groups`,
        guarded(() => page([])),
      ),
      http.post(
        `${API}/admin/pricing/coupons`,
        guarded(
          (_a, request) => {
            attempts += 1;
            expect(request.headers.get('idempotency-key')).toBeTruthy();
            return attempts === 1
              ? errorBody(409, 'CONFLICT', 'That coupon code already exists', { code: 'WELCOME10' })
              : ok({ id: 'cp_1' }, 201);
          },
          { csrf: true },
        ),
      ),
    );
    render(<CouponsScreen />, 'SUPER_ADMIN', '/pricing/coupons');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New coupon' }));
    const dialog = await screen.findByRole('dialog', { name: 'New coupon' });
    await user.type(within(dialog).getByRole('textbox', { name: /^Code/ }), 'welcome10');
    await user.type(within(dialog).getByRole('textbox', { name: /^Name/ }), 'Welcome offer');
    await user.type(within(dialog).getByRole('textbox', { name: /^Percentage/ }), '10');
    await user.click(within(dialog).getByRole('button', { name: 'Create coupon' }));
    expect(await within(dialog).findByText('That coupon code already exists')).toBeInTheDocument();
    expect(callsTo('/api/v1/admin/pricing/coupons', 'POST')[0]!.body).toMatchObject({
      code: 'WELCOME10',
      type: 'PERCENT',
      valueBp: 1000,
      appliesTo: null,
    });
  });

  it('keeps a window in India time: shown as stored, sent as typed, in any browser zone', async () => {
    // A browser far from India: the window must not move with the machine's zone.
    const zone = process.env.TZ;
    process.env.TZ = 'America/New_York';
    onTestFinished(() => {
      process.env.TZ = zone;
    });
    const stored: CouponRow = {
      id: 'cp_1',
      code: 'DIWALI',
      name: 'Diwali offer',
      type: 'PERCENT',
      valueBp: 1000,
      valuePaise: null,
      minSubtotalPaise: null,
      maxDiscountPaise: null,
      usageLimit: null,
      perCustomerLimit: null,
      usedCount: 0,
      startsAt: '2027-04-01T04:30:00.000Z',
      endsAt: null,
      isActive: true,
      isStackable: false,
      isAutoApply: false,
      firstOrderOnly: false,
      appliesToJson: null,
      description: null,
      termsText: null,
      version: 3,
      createdAt: '2026-11-01T06:00:00.000Z',
      updatedAt: '2026-11-01T06:00:00.000Z',
    };
    let sent: Record<string, unknown> | null = null;
    server.use(
      http.get(
        `${API}/admin/catalog/categories/tree`,
        guarded(() => ok([])),
      ),
      http.get(
        `${API}/admin/pricing/customer-groups`,
        guarded(() => page([])),
      ),
      http.patch(
        `${API}/admin/pricing/coupons/:id`,
        guarded(
          async (_a, request) => {
            sent = (await request.json()) as Record<string, unknown>;
            return errorBody(422, 'VALIDATION_ERROR', 'Request validation failed', [
              { location: 'body', path: 'endsAt', code: 'invalid_date', message: 'Invalid date' },
            ]);
          },
          { csrf: true },
        ),
      ),
    );
    signInAs(account({ role: 'SUPER_ADMIN' }));
    navigation.reset('/pricing/coupons');
    renderWithProviders(
      <AuthGate>
        <CouponDialog coupon={stored} onClose={() => undefined} onSaved={() => undefined} />
      </AuthGate>,
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Edit DIWALI' });

    // 04:30 UTC is 10:00 in India, wherever the browser is.
    expect(within(dialog).getByLabelText(/^Starts/)).toHaveValue('2027-04-01T10:00');
    fireEvent.change(within(dialog).getByLabelText(/^Ends/), {
      target: { value: '2027-04-30T23:30' },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(sent).not.toBeNull());
    // L5: as typed, India wall-clock time with no zone; never converted to UTC.
    expect(sent).toMatchObject({ startsAt: '2027-04-01T10:00', endsAt: '2027-04-30T23:30' });
    // The API's refusal of a date and time, in words, under its field.
    expect(await within(dialog).findByText('Pick a date and time that exist.')).toBeVisible();
  });

  it('explains the missing permission to a role without coupons', async () => {
    render(<CouponsScreen />, 'CATALOG_MANAGER', '/pricing/coupons');
    expect(
      await screen.findByRole('heading', { name: "You don't have access to coupons" }),
    ).toBeInTheDocument();
    expect(callsTo('/api/v1/admin/pricing/coupons')).toHaveLength(0);
  });
});

describe('CustomerGroupsScreen', () => {
  it('points to Customers to find an ID and links each member to their page', async () => {
    serveCatalogSearch();
    server.use(
      http.get(
        `${API}/admin/pricing/customer-groups/:id/members`,
        guarded(() =>
          ok([
            {
              id: 'cgm_1',
              customerId: 'cmuhdg3og008dr9gkp8k4fm0y',
              assignedAt: '2026-09-20T09:30:00.000Z',
            },
          ]),
        ),
      ),
    );
    render(<CustomerGroupsScreen />, 'ORDER_MANAGER', '/pricing/customer-groups?id=grp_trade');
    const member = await screen.findByRole('link', {
      name: 'Open customer cmuhdg3og008dr9gkp8k4fm0y',
    });
    expect(member).toHaveAttribute('href', '/customers/view?id=cmuhdg3og008dr9gkp8k4fm0y');
    expect(screen.getByRole('link', { name: 'Customers' })).toHaveAttribute('href', '/customers');
    expect(screen.queryByText(/no customer directory/)).not.toBeInTheDocument();
  });

  it('adds members by customer ID and refuses anything that is not one', async () => {
    serveCatalogSearch();
    server.use(
      http.get(
        `${API}/admin/pricing/customer-groups/:id/members`,
        guarded(() => ok([])),
      ),
      http.post(
        `${API}/admin/pricing/customer-groups/:id/members`,
        guarded(() => ok({ added: 1 }), { csrf: true }),
      ),
    );
    render(<CustomerGroupsScreen />, 'ORDER_MANAGER', '/pricing/customer-groups?id=grp_trade');
    const user = userEvent.setup();
    const box = await screen.findByLabelText('Add customers');
    await user.type(box, 'not an id');
    expect(screen.getByText(/Not a customer ID/)).toBeInTheDocument();
    await user.clear(box);
    await user.type(box, 'cmuhdg3og008dr9gkp8k4fm0y');
    await user.click(screen.getByRole('button', { name: 'Add 1 customer' }));
    await waitFor(() =>
      expect(
        callsTo('/api/v1/admin/pricing/customer-groups/grp_trade/members', 'POST')[0]?.body,
      ).toEqual({
        customerIds: ['cmuhdg3og008dr9gkp8k4fm0y'],
      }),
    );
    // A-129: a customer-group change reaches the storefront through the worker.
    await waitFor(() =>
      expect(notifySuccess).toHaveBeenCalledWith(
        'Saved. The storefront shows the change within a few seconds.',
        '1 customer added.',
      ),
    );
  });
});
