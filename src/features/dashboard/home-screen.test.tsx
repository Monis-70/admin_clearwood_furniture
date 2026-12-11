import { screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, callsTo, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { expectNoA11yViolations, renderWithProviders } from '@/tests/render';

import { HomeScreen } from './home-screen';

function renderHome() {
  return renderWithProviders(
    <AuthGate>
      <HomeScreen />
    </AuthGate>,
  );
}

describe('HomeScreen', () => {
  it('greets the admin and summarises their real access', async () => {
    signInAs(account({ role: 'CONTENT_MANAGER', name: 'Meera Nair' }));
    const { container } = renderHome();
    expect(await screen.findByRole('heading', { level: 1, name: /Meera/ })).toBeInTheDocument();
    const access = screen.getByRole('heading', { name: 'Your access' }).closest('section')!;
    expect(within(access).getByText('Content Manager')).toBeInTheDocument();
    expect(within(access).getByText('Content')).toBeInTheDocument();
    expect(within(access).queryByText('Payments')).not.toBeInTheDocument();
    await screen.findByText('Meera Iyer');
    await expectNoA11yViolations(container);
  });

  it('asks only for the work queues the role can open, once each', async () => {
    signInAs(account({ role: 'CONTENT_MANAGER' }));
    renderHome();
    await screen.findByRole('heading', { name: 'New enquiries' });
    await waitFor(() => expect(callsTo('/api/v1/admin/catalog/products')).toHaveLength(3));
    expect(callsTo('/api/v1/admin/enquiries')).toHaveLength(1);
    // Content Manager holds neither inventory nor the audit log.
    expect(screen.queryByRole('heading', { name: 'Low stock' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Recent admin activity' }),
    ).not.toBeInTheDocument();
    expect(callsTo('/api/v1/admin/catalog/inventory/low-stock')).toHaveLength(0);
    expect(callsTo('/api/v1/admin/audit-logs')).toHaveLength(0);
    expect(callsTo('/api/v1/admin/payments/attention')).toHaveLength(0);
  });

  it('shows real counts from the API and links to the filtered list', async () => {
    signInAs(account({ role: 'SUPER_ADMIN' }));
    renderHome();
    const drafts = (await screen.findByRole('heading', { name: 'Not published yet' })).closest(
      'section',
    )!;
    expect(await within(drafts).findByText('Kavya Coffee Table')).toBeInTheDocument();
    const images = screen.getByRole('heading', { name: 'Missing images' }).closest('section')!;
    expect(await within(images).findByText('Kavya Coffee Table')).toBeInTheDocument();
    const lowStock = screen.getByRole('heading', { name: 'Low stock' }).closest('section')!;
    expect(
      await within(lowStock).findByRole('link', { name: /Kavya Coffee Table/ }),
    ).toHaveAttribute('href', '/catalog/products?q=Kavya%20Coffee%20Table');
    expect(within(lowStock).getByText(/Oak/)).toBeInTheDocument();
    // UX-53: a truncated name is whole on hover.
    expect(within(lowStock).getByRole('link', { name: /Kavya Coffee Table/ })).toHaveAttribute(
      'title',
      'Kavya Coffee Table · Oak (CW-TAB-DRAFT-OAK)',
    );
    const activity = screen
      .getByRole('heading', { name: 'Recent admin activity' })
      .closest('section')!;
    expect(await within(activity).findByText('Priya Sharma')).toBeInTheDocument();
    const products = callsTo('/api/v1/admin/catalog/products');
    expect(products).toHaveLength(3);
  });

  it('shows an error with retry inside one queue without breaking the others', async () => {
    server.use(
      http.get(`${API}/admin/enquiries`, () =>
        HttpResponse.json(
          {
            success: false,
            error: { code: 'INTERNAL_SERVER_ERROR', message: 'x', details: null, traceId: 't' },
          },
          { status: 500 },
        ),
      ),
    );
    signInAs(account({ role: 'SUPER_ADMIN' }));
    renderHome();
    const enquiries = (await screen.findByRole('heading', { name: 'New enquiries' })).closest(
      'section',
    )!;
    expect(await within(enquiries).findByRole('alert')).toBeInTheDocument();
    const drafts = screen.getByRole('heading', { name: 'Not published yet' }).closest('section')!;
    expect(await within(drafts).findByText('Kavya Coffee Table')).toBeInTheDocument();
  });

  it('links only to areas that are built and permitted', async () => {
    signInAs(account({ role: 'ORDER_MANAGER' }));
    renderHome();
    const areas = (await screen.findByRole('heading', { name: 'Open an area' })).closest(
      'section',
    )!;
    const hrefs = within(areas)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
    expect(hrefs).toContain('/system/status');
    expect(hrefs).not.toContain('/system/users');
    expect(hrefs).not.toContain('/system/roles');
  });

  it('shows order work to order roles only', async () => {
    signInAs(account({ role: 'ORDER_MANAGER' }));
    renderHome();
    const orders = (await screen.findByRole('heading', { name: 'Orders to prepare' })).closest(
      'section',
    )!;
    expect(await within(orders).findByText('No confirmed order is waiting.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Delivery problems' })).toBeInTheDocument();
    const attention = screen
      .getByRole('heading', { name: 'Money and stock problems' })
      .closest('section')!;
    expect(
      await within(attention).findByText('Nothing is waiting for a person.'),
    ).toBeInTheDocument();
    const call = callsTo('/api/v1/admin/orders')[0]!;
    expect(call).toBeDefined();
  });

  it("shows the server's money and stock problems with the total and links to each order by id", async () => {
    const hold = (n: number) => ({
      kind: 'STOCK_NOT_TAKEN',
      orderId: `ord_${n}`,
      orderNumber: `CW-10${n}`,
      id: `res_${n}`,
      orderStatus: 'CONFIRMED',
      variantId: 'var_1',
      qty: 1,
      status: 'RESERVED',
      reason: 'The order is confirmed but this stock was never taken off.',
      canRetry: false,
    });
    const uncollected = {
      kind: 'COD_UNCOLLECTED',
      orderId: 'ord_9',
      orderNumber: 'CW-109',
      status: 'DELIVERED',
      duePaise: 1_999_900,
      deliveredAt: '2026-09-20T06:30:00.000Z',
      daysSinceDelivery: 5,
      reason: 'Delivered 5 days ago, and the ₹19,999 collected on delivery is not recorded.',
      canRetry: false,
    };
    server.use(
      http.get(`${API}/admin/payments/attention`, () =>
        HttpResponse.json({
          success: true,
          data: {
            refunds: [],
            reversals: [],
            stock: [1, 2, 3, 4, 5, 6].map(hold),
            transfers: [],
            webhooks: [],
            orders: [],
            cod: [uncollected],
            outbox: [],
            // A-020 (86dba3f, 0f01162): always sent since 64b1136.
            signIns: [],
            oneTimeCodes: [],
            total: 7,
          },
          meta: null,
        }),
      ),
    );
    signInAs(account({ role: 'ORDER_MANAGER' }));
    renderHome();
    const attention = (
      await screen.findByRole('heading', { name: 'Money and stock problems' })
    ).closest('section')!;
    expect(await within(attention).findByRole('link', { name: 'CW-101' })).toHaveAttribute(
      'href',
      '/orders/view?id=ord_1',
    );
    expect(within(attention).getAllByText('Stock never taken off')).toHaveLength(5);
    expect(within(attention).getByRole('link', { name: /See all 7/ })).toHaveAttribute(
      'href',
      '/orders/attention',
    );
  });

  it('lists no "being built" areas once every phase is delivered, and offers the new ones', async () => {
    signInAs(account({ role: 'CATALOG_MANAGER' }));
    renderHome();
    expect(await screen.findByRole('link', { name: /Reports/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Merchandising/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Being built' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Admin users/ })).not.toBeInTheDocument();
  });
});
