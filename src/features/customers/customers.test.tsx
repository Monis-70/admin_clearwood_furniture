import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import type { AdminCustomerDto, AdminCustomerSummaryDto } from '@shared/types/auth';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, callsTo, errorBody, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { navigation } from '@/tests/navigation';
import { expectNoA11yViolations, renderWithProviders } from '@/tests/render';

import { customerKeys } from './api';
import { CustomerViewScreen } from './customer-view-screen';
import { CustomersScreen } from './customers-screen';

const DETAIL = '/api/v1/admin/customers/cus_1';
const STATUS = `${DETAIL}/status`;
const meta = (n: number) => ({
  page: 1,
  limit: 25,
  total: n,
  totalPages: 1,
  hasNext: false,
  hasPrev: false,
});

const summary = (over: Partial<AdminCustomerSummaryDto> = {}): AdminCustomerSummaryDto => ({
  id: 'cus_1',
  name: 'Kiran Shah',
  email: 'kiran@example.test',
  phone: '9876543210',
  status: 'ACTIVE',
  emailVerified: true,
  phoneVerified: false,
  lastLoginAt: '2026-11-30T04:00:00.000Z',
  createdAt: '2026-09-01T04:00:00.000Z',
  ...over,
});

const detail = (over: Partial<AdminCustomerDto> = {}): AdminCustomerDto => ({
  ...summary(),
  marketingOptIn: true,
  acceptsWhatsapp: false,
  lockedUntil: null,
  statusReason: null,
  statusChangedAt: null,
  closedAt: null,
  version: 3,
  ...over,
});

function renderList(search = '') {
  signInAs(account({ role: 'ORDER_MANAGER' }));
  navigation.reset('/customers', search);
  return renderWithProviders(
    <AuthGate>
      <CustomersScreen />
    </AuthGate>,
  );
}

function renderCustomer() {
  signInAs(account({ role: 'ORDER_MANAGER' }));
  navigation.reset('/customers/view', 'id=cus_1');
  return renderWithProviders(
    <AuthGate>
      <CustomerViewScreen />
    </AuthGate>,
  );
}

async function openStatusDialog(button: 'Block…' | 'Unblock…', title: string, reason: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: button }));
  const dialog = await screen.findByRole('dialog', { name: title });
  await user.type(within(dialog).getByLabelText('Reason'), reason);
  return { user, dialog };
}

describe('Customers', () => {
  it('lists customers in the handoff words, a closed account without contact, and searches from 2 characters', async () => {
    const searches: URLSearchParams[] = [];
    server.use(
      http.get(
        `${API}/admin/customers`,
        guarded((_, request) => {
          searches.push(new URL(request.url).searchParams);
          return ok(
            [
              summary(),
              summary({
                id: 'cus_2',
                name: 'Old Name',
                email: 'left@example.test',
                phone: '9000000000',
                status: 'CLOSED',
                lastLoginAt: null,
              }),
            ],
            200,
            meta(2),
          );
        }),
      ),
    );
    const { container } = renderList('q=k');
    const table = await screen.findByRole('table', { name: 'Customers' });
    for (const header of ['Name', 'Email', 'Phone', 'Status', 'Joined', 'Last sign-in']) {
      expect(
        within(table).getByRole('columnheader', { name: new RegExp(`^${header}`) }),
      ).toBeInTheDocument();
    }
    expect(within(table).getByRole('link', { name: 'Kiran Shah' })).toHaveAttribute(
      'href',
      '/customers/view?id=cus_1',
    );
    expect(within(table).getByRole('link', { name: 'Closed account' })).toBeInTheDocument();
    expect(within(table).queryByText('Old Name')).not.toBeInTheDocument();
    expect(within(table).queryByText('left@example.test')).not.toBeInTheDocument();
    expect(within(table).getByText('Never')).toBeInTheDocument();
    expect(
      within(screen.getByRole('combobox', { name: 'Status' }))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Status: All', 'Active', 'Blocked', 'Closed', 'Guest', 'Not verified']);
    await expectNoA11yViolations(container);

    expect(searches[0]!.has('q')).toBe(false);
    expect(searches[0]!.has('sort')).toBe(false);
    await userEvent
      .setup()
      .type(screen.getByRole('searchbox', { name: 'Search by name, email or phone' }), 'i');
    await waitFor(() => expect(searches.at(-1)!.get('q')).toBe('ki'));
  });

  it('blocks and unblocks with a reason and the version last read, reading the customer again each time', async () => {
    let current = detail();
    server.use(
      http.get(
        `${API}/admin/customers/:id`,
        guarded(() => ok(current)),
      ),
      http.post(
        `${API}/admin/customers/:id/status`,
        guarded(
          async (_, request) => {
            const body = (await request.json()) as { status: 'ACTIVE' | 'BLOCKED'; reason: string };
            current = {
              ...current,
              status: body.status,
              statusReason: body.reason,
              statusChangedAt: '2026-12-06T10:00:00.000Z',
              version: current.version + 1,
            };
            return ok(current);
          },
          { csrf: true },
        ),
      ),
    );
    renderCustomer();
    expect(await screen.findByRole('heading', { level: 1, name: 'Kiran Shah' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Orders' })).toHaveAttribute(
      'href',
      '/orders?customerId=cus_1',
    );

    const block = await openStatusDialog('Block…', 'Block Kiran Shah?', 'Re');
    expect(
      within(block.dialog).getByText(
        'They are signed out everywhere at once and can’t sign in or check out until you unblock them.',
      ),
    ).toBeInTheDocument();
    const confirm = within(block.dialog).getByRole('button', { name: 'Block customer' });
    expect(confirm).toBeDisabled();
    await block.user.type(within(block.dialog).getByLabelText('Reason'), 'peated chargebacks');
    await expectNoA11yViolations(document.body);
    const reads = callsTo(DETAIL, 'GET').length;
    await block.user.click(confirm);

    await waitFor(() => expect(callsTo(STATUS, 'POST')).toHaveLength(1));
    expect(callsTo(STATUS, 'POST')[0]!.body).toEqual({
      status: 'BLOCKED',
      reason: 'Repeated chargebacks',
      version: 3,
    });
    expect(await screen.findByRole('button', { name: 'Unblock…' })).toBeInTheDocument();
    expect(callsTo(DETAIL, 'GET').length).toBeGreaterThan(reads);
    expect(screen.getByText('Reason: Repeated chargebacks')).toBeInTheDocument();
    // The blocked notice itself says why, so nobody has to find the account card's hint.
    const notice = screen.getByText('Blocked', { selector: 'p' }).parentElement!;
    expect(notice).toHaveTextContent(
      'Reason given on 06 Dec 2026, 15:30 IST: Repeated chargebacks',
    );

    const unblock = await openStatusDialog('Unblock…', 'Unblock Kiran Shah?', 'Bank cleared it');
    expect(
      within(unblock.dialog).getByText('They can sign in and check out again.'),
    ).toBeInTheDocument();
    await unblock.user.click(
      within(unblock.dialog).getByRole('button', { name: 'Unblock customer' }),
    );
    await waitFor(() => expect(callsTo(STATUS, 'POST')).toHaveLength(2));
    expect(callsTo(STATUS, 'POST')[1]!.body).toEqual({
      status: 'ACTIVE',
      reason: 'Bank cleared it',
      version: 4,
    });
    expect(await screen.findByRole('button', { name: 'Block…' })).toBeInTheDocument();
  });

  it('keeps the action and version the dialog opened with when the page reads the customer again', async () => {
    let current = detail();
    server.use(
      http.get(
        `${API}/admin/customers/:id`,
        guarded(() => ok(current)),
      ),
      http.post(
        `${API}/admin/customers/:id/status`,
        guarded(
          async (_, request) => {
            const { version } = (await request.json()) as { version: number };
            return version === current.version
              ? ok(current)
              : errorBody(409, 'STALE_RESOURCE', 'Customer was modified by someone else');
          },
          { csrf: true },
        ),
      ),
    );
    const { queryClient } = renderCustomer();
    const { user, dialog } = await openStatusDialog('Block…', 'Block Kiran Shah?', 'Fraud check');

    // Another admin blocks them; the page reads the customer again (window focus) meanwhile.
    current = detail({ status: 'BLOCKED', statusReason: 'Chargeback', version: 4 });
    await queryClient.refetchQueries({ queryKey: customerKeys.detail('cus_1') });
    expect(
      await screen.findByText('They can’t sign in or check out until someone unblocks them.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Block Kiran Shah?' })).toBe(dialog);

    await user.click(within(dialog).getByRole('button', { name: 'Block customer' }));
    expect(
      await within(dialog).findByText(
        'Someone else changed this customer. Reload to see the latest, then try again.',
      ),
    ).toBeInTheDocument();
    expect(callsTo(STATUS, 'POST')[0]!.body).toEqual({
      status: 'BLOCKED',
      reason: 'Fraud check',
      version: 3,
    });
  });

  it.each([
    [
      'STALE_RESOURCE',
      'Someone else changed this customer. Reload to see the latest, then try again.',
    ],
    ['CUSTOMER_CLOSED', 'This customer closed their account, so it can’t be blocked or unblocked.'],
  ])('shows a %s refusal in the handoff words and reloads the customer', async (code, words) => {
    server.use(
      http.get(
        `${API}/admin/customers/:id`,
        guarded(() => ok(detail())),
      ),
      http.post(
        `${API}/admin/customers/:id/status`,
        guarded(() => errorBody(409, code, 'Server sentence'), { csrf: true }),
      ),
    );
    renderCustomer();
    const { user, dialog } = await openStatusDialog('Block…', 'Block Kiran Shah?', 'Fraud check');
    await user.click(within(dialog).getByRole('button', { name: 'Block customer' }));
    expect(await within(dialog).findByText(words)).toBeInTheDocument();
    expect(within(dialog).queryByText('Server sentence')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Block customer' })).toBeDisabled();

    const reads = callsTo(DETAIL, 'GET').length;
    await user.click(within(dialog).getByRole('button', { name: 'Reload customer' }));
    await waitFor(() => expect(callsTo(DETAIL, 'GET').length).toBeGreaterThan(reads));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows a closed account as "Closed account", without contact details or status buttons', async () => {
    server.use(
      http.get(
        `${API}/admin/customers/:id`,
        guarded(() =>
          ok(
            detail({
              status: 'CLOSED',
              name: null,
              email: null,
              phone: null,
              lastLoginAt: null,
              marketingOptIn: false,
              closedAt: '2026-11-01T04:00:00.000Z',
            }),
          ),
        ),
      ),
    );
    const { container } = renderCustomer();
    expect(await screen.findByRole('heading', { level: 1, name: 'Closed account' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^(Block|Unblock)/ })).not.toBeInTheDocument();
    expect(screen.queryByText('kiran@example.test')).not.toBeInTheDocument();
    // Closing clears the sign-in record and unlinks the carts; the customer never "changed status".
    const lastSignIn = screen.getByText('Last sign-in').nextElementSibling;
    expect(lastSignIn).not.toHaveTextContent('Never');
    expect(lastSignIn).toHaveTextContent('Not kept once an account is closed.');
    expect(screen.queryByText('Never changed')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View live cart' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Orders' })).toBeVisible();
    await expectNoA11yViolations(container);
  });
});
