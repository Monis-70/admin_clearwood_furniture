import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { AuthGate } from '@/lib/auth/guards';
import type * as Notify from '@/lib/notify';
import { notifySuccess } from '@/lib/notify';
import { API, account, callsTo, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { navigation } from '@/tests/navigation';
import { renderWithProviders } from '@/tests/render';

import { CustomerViewScreen } from '../customers/customer-view-screen';
import { AttentionScreen } from '../orders/attention-screen';

vi.mock('@/lib/notify', async (original) => ({
  ...(await original<typeof Notify>()),
  notifySuccess: vi.fn(),
}));

type Role = 'SUPER_ADMIN' | 'ORDER_MANAGER';

function render(ui: React.ReactElement, role: Role, path: string, search = '') {
  signInAs(account({ role }));
  navigation.reset(path, search);
  return renderWithProviders(<AuthGate>{ui}</AuthGate>);
}

const meta = (n: number) => ({
  page: 1,
  limit: 50,
  total: n,
  totalPages: 1,
  hasNext: false,
  hasPrev: false,
});

const queue = (over: Record<string, unknown> = {}) => ({
  refunds: [],
  reversals: [],
  stock: [],
  transfers: [],
  webhooks: [],
  orders: [],
  cod: [],
  outbox: [],
  signIns: [
    {
      kind: 'SIGN_IN_MANY_CLIENTS',
      orderId: null,
      orderNumber: null,
      reason: 'Failed sign-ins from 6 devices or networks in an hour.',
      canRetry: false,
      realm: 'ADMIN',
      accountId: 'adm_9',
      account: 'meera.iyer@clearwood.test',
      clients: 6,
      raisedAt: '2026-12-11T09:00:00.000Z',
    },
  ],
  oneTimeCodes: [
    {
      kind: 'OTP_CEILING_REACHED',
      orderId: null,
      orderNumber: null,
      reason: 'This number was sent the most codes an hour allows.',
      canRetry: false,
      destination: '919845011223',
      sent: 10,
      ceiling: 10,
    },
  ],
  total: 2,
  ...over,
});

describe('Needs attention: sign-ins and one-time codes (A-020, D1)', () => {
  it('lists both, links a sign-in to its account, and lets a super admin clear its blocks', async () => {
    let answers = 0;
    server.use(
      http.get(
        `${API}/admin/payments/attention`,
        guarded(() => {
          answers += 1;
          return ok(answers === 1 ? queue() : queue({ signIns: [], total: 1 }));
        }),
      ),
      http.delete(
        `${API}/admin/users/adm_9/sign-in-throttles`,
        guarded(() => ok({ cleared: 2 }), { csrf: true }),
      ),
    );
    const user = userEvent.setup();
    render(<AttentionScreen />, 'SUPER_ADMIN', '/orders/attention');

    const signIns = await screen.findByRole('list', { name: 'Sign-ins' });
    expect(within(signIns).getByText('Sign-in failures from many devices')).toBeInTheDocument();
    expect(
      within(signIns).getByText('Failed sign-ins from 6 devices or networks in an hour.'),
    ).toBeInTheDocument();
    expect(within(signIns).getByRole('link', { name: 'Open the account' })).toHaveAttribute(
      'href',
      '/system/users?id=adm_9',
    );
    const codes = screen.getByRole('list', { name: 'One-time codes' });
    expect(within(codes).getByText(/919845011223 · 10 codes of 10 this hour/)).toBeInTheDocument();

    await user.click(await within(signIns).findByRole('button', { name: 'Clear sign-in blocks' }));
    await waitFor(() =>
      expect(callsTo('/api/v1/admin/users/adm_9/sign-in-throttles', 'DELETE')).toHaveLength(1),
    );
    expect(notifySuccess).toHaveBeenCalledWith(
      'Sign-in blocks cleared: 2. They can try again now.',
    );
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Sign-ins' })).toBeNull());
  });

  it('offers no clear to an admin who is not a super admin', async () => {
    server.use(
      http.get(
        `${API}/admin/payments/attention`,
        guarded(() => ok(queue())),
      ),
    );
    render(<AttentionScreen />, 'ORDER_MANAGER', '/orders/attention');
    expect(await screen.findByRole('list', { name: 'One-time codes' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear sign-in blocks' })).toBeNull();
  });
});

describe('A customer’s sign-in blocks (A-020, D1)', () => {
  const customer = {
    id: 'cus_1',
    name: 'Kiran Shah',
    email: 'kiran@example.test',
    phone: '9876543210',
    status: 'ACTIVE',
    emailVerified: true,
    phoneVerified: false,
    lastLoginAt: '2026-11-30T04:00:00.000Z',
    createdAt: '2026-09-01T04:00:00.000Z',
    marketingOptIn: true,
    acceptsWhatsapp: false,
    // 77be6e0: one device's cooldown, never the account's.
    lockedUntil: '2099-01-01T10:00:00.000Z',
    statusReason: null,
    statusChangedAt: null,
    closedAt: null,
    version: 3,
  };
  const serveCustomer = () =>
    server.use(
      http.get(
        `${API}/admin/customers/:id`,
        guarded(() => ok(customer)),
      ),
    );

  it('lists each device’s block, and the account is never called locked', async () => {
    serveCustomer();
    server.use(
      http.get(
        `${API}/admin/customers/cus_1/sign-in-throttles`,
        guarded(() =>
          ok(
            [
              {
                id: 'thr_1',
                client: '49.207.204.18',
                failures: 5,
                level: 2,
                cooldownUntil: '2099-01-01T10:00:00.000Z',
                lastFailureAt: '2026-12-11T09:58:00.000Z',
              },
            ],
            200,
            meta(1),
          ),
        ),
      ),
    );
    render(<CustomerViewScreen />, 'ORDER_MANAGER', '/customers/view', 'id=cus_1');
    const blocks = await screen.findByRole('list', { name: 'Sign-in blocks' });
    expect(within(blocks).getByText('49.207.204.18')).toBeInTheDocument();
    expect(within(blocks).getByText(/^Waits until /)).toBeInTheDocument();
    expect(within(blocks).getByText(/^5 failed attempts · last /)).toBeInTheDocument();
    // Clearing is a super admin's.
    expect(screen.queryByRole('button', { name: 'Clear sign-in blocks' })).toBeNull();
    expect(screen.getByText('A device waits until')).toBeInTheDocument();
    expect(screen.queryByText(/^Sign-in locked/)).toBeNull();
  });

  it('says how long blocks are kept when there are none', async () => {
    serveCustomer();
    render(<CustomerViewScreen />, 'SUPER_ADMIN', '/customers/view', 'id=cus_1');
    expect(
      await screen.findByText('Sign-in blocks are forgotten after 24 hours without a failure.'),
    ).toBeInTheDocument();
  });
});
