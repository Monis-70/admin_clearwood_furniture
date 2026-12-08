import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, callsTo, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { navigation } from '@/tests/navigation';
import { expectNoA11yViolations, renderWithProviders } from '@/tests/render';

import { CartsScreen } from './carts-screen';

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
  id: 'cart_1',
  status: 'ABANDONED',
  customerId: 'cus_1',
  customerName: 'Kiran Shah',
  customerEmail: 'kiran@example.test',
  isGuest: false,
  itemCount: 2,
  quantityTotal: 3,
  lastQuotedTotalPaise: 4_599_900,
  couponCode: null,
  pincode: '560001',
  lastActivityAt: '2026-09-20T04:00:00.000Z',
  ageHours: 120,
  createdAt: '2026-09-19T04:00:00.000Z',
};

const stats = {
  totals: { active: 12, abandoned: 4, converted: 30, merged: 2, expired: 1 },
  abandonmentRateBp: 1_428,
  averageValuePaise: 3_200_000,
  activeValuePaise: 38_400_000,
  topAbandonedProducts: [
    { productId: 'p1', name: 'Oslo sofa', sku: 'OSLO-3', carts: 3, quantity: 3 },
  ],
};

function render(
  role: 'SUPER_ADMIN' | 'CONTENT_MANAGER',
  search = '',
  figures: Record<string, unknown> | 'held' = stats,
) {
  server.use(
    http.get(
      `${API}/admin/carts`,
      guarded(() => ok([row], 200, meta(1))),
    ),
    http.get(
      `${API}/admin/carts/stats`,
      // 'held': the figures never arrive, so the loading state stays on screen.
      guarded(() => (figures === 'held' ? new Promise<never>(() => {}) : ok(figures))),
    ),
    http.post(
      `${API}/admin/carts/cleanup`,
      guarded(() => ok({ abandoned: 5, expired: 2 }), { csrf: true }),
    ),
    http.get(
      `${API}/admin/wishlists/stats`,
      guarded(() =>
        ok({
          mostWishlisted: [{ productId: 'p1', name: 'Oslo sofa', sku: 'OSLO-3', count: 9 }],
          priceDropCandidates: [],
          totals: { lists: 20, items: 55, publicLists: 3 },
        }),
      ),
    ),
  );
  signInAs(account({ role }));
  navigation.reset('/carts', search);
  return renderWithProviders(
    <AuthGate>
      <CartsScreen />
    </AuthGate>,
  );
}

describe('CartsScreen', () => {
  it('shows cart figures and runs the clean-up only after an explicit acknowledgement', async () => {
    const user = userEvent.setup();
    const { container } = render('SUPER_ADMIN');

    // UX-81: one percent rule, exact to the basis point (1,428 bp).
    expect(await screen.findByText('14.28%')).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Carts' });
    expect(within(table).getByText('Kiran Shah')).toBeInTheDocument();
    expect(within(table).getByText('Abandoned')).toBeInTheDocument();
    await expectNoA11yViolations(container);

    await user.click(screen.getByRole('button', { name: 'Clean up old carts' }));
    const dialog = await screen.findByRole('dialog');
    const run = within(dialog).getByRole('button', { name: 'Run clean-up' });
    expect(run).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Mark carts abandoned after/), '48');
    await user.click(within(dialog).getByLabelText(/cannot be restored/));
    await user.click(run);

    await waitFor(() => expect(callsTo(`${V1}/carts/cleanup`, 'POST')).toHaveLength(1));
    expect(callsTo(`${V1}/carts/cleanup`, 'POST')[0]!.body).toEqual({ abandonAfterHours: 48 });
    expect(await within(dialog).findByText(/5 carts marked abandoned, 2/)).toBeInTheDocument();
  });

  it('shows wishlist activity on its tab', async () => {
    render('SUPER_ADMIN', 'tab=wishlists');
    const list = await screen.findByRole('list', { name: 'Most wished for' });
    expect(within(list).getByText('Oslo sofa')).toBeInTheDocument();
    expect(screen.getByText('No saved product is cheaper now.')).toBeInTheDocument();
  });

  it('explains the missing permission to roles without customer access', async () => {
    render('CONTENT_MANAGER');
    expect(
      await screen.findByText("You don't have access to carts and wishlists"),
    ).toBeInTheDocument();
    expect(callsTo(`${V1}/carts`, 'GET')).toHaveLength(0);
  });
});

describe('UX-65: cart figures in place and in words', () => {
  it('shows the average cart in whole rupees, like the figures beside it', async () => {
    render('SUPER_ADMIN', '', { ...stats, averageValuePaise: 3_249_950 });
    const label = await screen.findByText('Average cart');
    await waitFor(() => expect(label.nextElementSibling).toHaveTextContent(/^₹32,500$/));
  });

  it('draws the figures at their final size while they load', async () => {
    render('SUPER_ADMIN', '', 'held');
    expect(await screen.findByText('Loading cart figures…')).toHaveAttribute('role', 'status');
    for (const label of [
      'Active carts',
      'Value in active carts',
      'Abandonment rate',
      'Average cart',
    ])
      expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByText('Most often left in abandoned carts')).toBeInTheDocument();
    expect(screen.getByText('Average cart').closest('dl')).toHaveAttribute('aria-busy', 'true');
  });

  it('names each issue level in words', async () => {
    server.use(
      http.get(
        `${API}/admin/carts/cart_1`,
        guarded(() =>
          ok({
            ...row,
            lines: [],
            breakdown: null,
            events: [],
            mergedIntoCartId: null,
            convertedOrderId: null,
            issues: [
              {
                lineId: null,
                code: 'COUPON_INVALID',
                severity: 'INFO',
                message: 'Coupon expired.',
              },
              {
                lineId: 'l1',
                code: 'OUT_OF_STOCK',
                severity: 'BLOCKING',
                message: 'Oslo sofa is out of stock.',
              },
            ],
          }),
        ),
      ),
    );
    render('SUPER_ADMIN', 'id=cart_1');
    const sheet = await screen.findByRole('dialog');
    expect(await within(sheet).findByText('Note')).toBeInTheDocument();
    expect(within(sheet).getByText('Stops checkout')).toBeInTheDocument();
    expect(within(sheet).queryByText(/^(info|blocking)$/i)).toBeNull();
  });
});
