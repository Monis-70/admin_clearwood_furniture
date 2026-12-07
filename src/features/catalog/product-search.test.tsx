import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import type { AdminProductSummaryDto } from '@shared/types/catalogAdmin';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { renderWithProviders } from '@/tests/render';

import { ProductPicker } from '../pricing/product-picker';

import { ProductSearch } from './product-search';

const product = (id: string, name: string) =>
  ({ id, name, sku: id.toUpperCase() }) as unknown as AdminProductSummaryDto;

/** The catalog answers slowly, by term: "kav" finds the sofa, anything else nothing. */
function serveProducts() {
  server.use(
    http.get(
      `${API}/admin/catalog/products`,
      guarded(async (_account, request) => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        const q = new URL(request.url).searchParams.get('q');
        const items = q === 'kav' ? [product('prd_1', 'Kaveri Sofa')] : [];
        return ok(items, 200, {
          page: 1,
          limit: 8,
          total: items.length,
          totalPages: 1,
          hasNext: false,
          hasPrev: false,
        });
      }),
    ),
  );
}

describe.each([
  [
    'ProductSearch (collections)',
    (onPick: () => void) => (
      <ProductSearch label="Add a product" actionLabel="Add" onPick={onPick} />
    ),
    'Add a product',
    /Add\s*Kaveri Sofa/,
  ],
  [
    'ProductPicker (pricing and pages)',
    (onPick: () => void) => <ProductPicker onPick={onPick} />,
    'Find a product by name or SKU',
    /Choose Kaveri Sofa/,
  ],
] as const)('%s', (_name, ui, label, pick) => {
  it('never offers the previous term’s products while a new search is on its way', async () => {
    serveProducts();
    signInAs(account({ role: 'SUPER_ADMIN' }));
    const onPick = vi.fn();
    renderWithProviders(<AuthGate>{ui(onPick)}</AuthGate>);
    const user = userEvent.setup();
    const box = await screen.findByLabelText(label);

    await user.type(box, 'kav');
    expect(
      await screen.findByRole('button', { name: pick }, { timeout: 3000 }),
    ).toBeInTheDocument();

    // A new term: until its own answer arrives, the sofa is not there to be clicked.
    await user.type(box, 'x');
    expect(screen.queryByRole('button', { name: pick })).not.toBeInTheDocument();
    expect(screen.getByText('Searching…')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Searching…')).not.toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(screen.queryByRole('button', { name: pick })).not.toBeInTheDocument();
    expect(onPick).not.toHaveBeenCalled();
  });
});
