import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { AuthGate } from '@/lib/auth/guards';
import { productDetail } from '@/tests/fixtures/catalog';
import { API, account, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { expectNoA11yViolations, renderWithProviders } from '@/tests/render';

import type { PriceAdjustmentRow } from './api';
import { PriceRuleDialog } from './price-rule-dialog';

const rule: PriceAdjustmentRow = {
  id: 'adj_1',
  name: 'Festive sofas',
  scope: 'PRODUCT',
  adjustmentType: 'PERCENT',
  basis: 'BASE',
  priority: 100,
  isActive: true,
  valuePaise: null,
  valueBp: -1_000,
  categoryId: null,
  productId: 'prd_sofa',
  variantId: null,
  attributeId: null,
  attributeValueId: null,
  minQty: 2,
  maxQty: null,
  startsAt: null,
  endsAt: null,
  note: null,
  version: 3,
  updatedAt: '2026-11-01T00:00:00.000Z',
};

function serve() {
  server.use(
    http.get(
      `${API}/admin/catalog/products/prd_sofa`,
      guarded(() => ok(productDetail({ id: 'prd_sofa', name: 'Kaveri Sofa', sku: 'CW-SOF-1' }))),
    ),
    http.get(
      `${API}/admin/catalog/price-adjustments/conflicts`,
      guarded(() =>
        ok([
          {
            scope: 'PRODUCT',
            priority: 100,
            window: { startsAt: null, endsAt: null },
            adjustmentIds: ['adj_1', 'adj_7'],
            names: ['Festive sofas', 'Wedding season'],
          },
        ]),
      ),
    ),
  );
  signInAs(account({ role: 'SUPER_ADMIN' }));
}

describe('the price-rule dialog in words (UX-68)', () => {
  it('names the product, puts % after the number, says its cut-offs and warns of a collision', async () => {
    serve();
    const { baseElement } = renderWithProviders(
      <AuthGate>
        <PriceRuleDialog rule={rule} initialProductId={null} onClose={vi.fn()} onSaved={vi.fn()} />
      </AuthGate>,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Edit Festive sofas' });

    expect(await within(dialog).findByText(': Kaveri Sofa (CW-SOF-1)')).toBeInTheDocument();
    expect(within(dialog).queryByText(/selected product/i)).toBeNull();

    const percent = within(dialog).getByLabelText(/^Percent/);
    expect(percent).toHaveValue('10');
    expect(percent.nextElementSibling).toHaveTextContent('%');
    expect(percent.previousElementSibling).toBeNull();

    expect(
      within(dialog).getByLabelText(/^At least \(units in the line\)/),
    ).toHaveAccessibleDescription('This many or more. Empty: any quantity.');
    expect(
      within(dialog).getByLabelText(/^At most \(units in the line\)/),
    ).toHaveAccessibleDescription('This many or fewer. Empty: no limit.');
    expect(within(dialog).getByLabelText(/^Applies until/)).toHaveAccessibleDescription(
      'Up to and including this moment. Empty: no end.',
    );

    const collision = await within(dialog).findByText('This rule collides with another');
    expect(collision.closest('[role="alert"], [role="status"], div')!).toHaveTextContent(
      /“Wedding season”/,
    );
    await expectNoA11yViolations(baseElement);
  });

  it('names the product a new rule starts from', async () => {
    serve();
    renderWithProviders(
      <AuthGate>
        <PriceRuleDialog
          rule={null}
          initialProductId="prd_sofa"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </AuthGate>,
    );
    const dialog = await screen.findByRole('dialog', { name: 'New price rule' });
    expect(await within(dialog).findByText('Kaveri Sofa (CW-SOF-1)')).toBeInTheDocument();
    await userEvent.setup().click(within(dialog).getByRole('button', { name: 'Change' }));
    expect(within(dialog).getByLabelText('Product')).toBeInTheDocument();
  });
});
