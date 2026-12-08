import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import type { AdminProductSummaryDto } from '@shared/types/catalogAdmin';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { expectNoA11yViolations, renderWithProviders } from '@/tests/render';

import { pageProductRefusal } from '../content/lookups';
import { ProductPicker } from '../pricing/product-picker';

import { ProductSearch } from './product-search';

const product = (id: string, name: string, publication = 'LIVE') =>
  ({
    id,
    name,
    sku: id.toUpperCase(),
    publication,
    deletedAt: null,
  }) as unknown as AdminProductSummaryDto;

const MIXED = [
  product('prd_live', 'Kaveri Sofa'),
  product('prd_draft', 'Kavya Bench', 'DRAFT'),
  product('prd_soon', 'Kabir Chair', 'SCHEDULED'),
  product('prd_old', 'Kosi Stool', 'ARCHIVED'),
];

/** "ka" finds one product in each publication state. */
function serveMixed() {
  server.use(
    http.get(
      `${API}/admin/catalog/products`,
      guarded((_account, request) => {
        const items = new URL(request.url).searchParams.get('q') === 'ka' ? MIXED : [];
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

describe('product pickers show each product’s publication (UX-52)', () => {
  it('a page’s picker disables what publishing would refuse, with the reason', async () => {
    serveMixed();
    signInAs(account({ role: 'SUPER_ADMIN' }));
    const onPick = vi.fn();
    const { container } = renderWithProviders(
      <AuthGate>
        <ProductPicker actionLabel="Add" refusal={pageProductRefusal} onPick={onPick} />
      </AuthGate>,
    );
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Find a product by name or SKU'), 'ka');
    const list = await screen.findByRole('list', { name: 'Matching products' });
    const row = async (name: string) =>
      (await within(list).findByText(name, {}, { timeout: 3000 })).closest('li')!;

    const live = await row('Kaveri Sofa');
    expect(within(live).getByText('Live')).toBeInTheDocument();
    expect(within(live).getByRole('button', { name: 'Add Kaveri Sofa' })).toBeEnabled();
    const soon = await row('Kabir Chair');
    expect(within(soon).getByText('Scheduled')).toBeInTheDocument();
    expect(within(soon).getByRole('button', { name: 'Add Kabir Chair' })).toBeEnabled();

    const draft = await row('Kavya Bench');
    expect(within(draft).getByText('Not published')).toBeInTheDocument();
    const addDraft = within(draft).getByRole('button', { name: 'Add Kavya Bench' });
    expect(addDraft).toBeDisabled();
    expect(addDraft).toHaveAccessibleDescription(
      'Not published yet: a page can show it once it is.',
    );
    const old = await row('Kosi Stool');
    expect(within(old).getByRole('button', { name: 'Add Kosi Stool' })).toHaveAccessibleDescription(
      'Archived: a page cannot show it.',
    );
    await expectNoA11yViolations(container);

    await user.click(within(soon).getByRole('button', { name: 'Add Kabir Chair' }));
    expect(onPick).toHaveBeenCalledWith({ id: 'prd_soon', name: 'Kabir Chair', sku: 'PRD_SOON' });
  });

  it('a picker whose screen takes any product shows the state and keeps it choosable', async () => {
    serveMixed();
    signInAs(account({ role: 'SUPER_ADMIN' }));
    const onPick = vi.fn();
    renderWithProviders(
      <AuthGate>
        <ProductSearch label="Add a product" actionLabel="Add" onPick={onPick} />
      </AuthGate>,
    );
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Add a product'), 'ka');
    const draft = await screen.findByRole('button', { name: /Kavya Bench/ }, { timeout: 3000 });
    expect(within(draft).getByText('Not published')).toBeInTheDocument();
    await user.click(draft);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'prd_draft' }));
  });
});
