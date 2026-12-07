import { screen, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import { AuthGate } from '@/lib/auth/guards';
import { productDetail } from '@/tests/fixtures/catalog';
import { API, account, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { navigation } from '@/tests/navigation';
import { renderWithProviders } from '@/tests/render';

import { ProductsScreen } from './products-screen';

const meta = (total: number) => ({
  page: 1,
  limit: 25,
  total,
  totalPages: 1,
  hasNext: false,
  hasPrev: false,
});

describe('ProductsScreen', () => {
  it('says a product’s state once when its status and the storefront agree', async () => {
    server.use(
      http.get(
        `${API}/admin/catalog/products`,
        guarded(() =>
          ok(
            [
              productDetail({
                id: 'prd_old',
                name: 'Old bench',
                status: 'ARCHIVED',
                publication: 'ARCHIVED',
              }),
              productDetail({
                id: 'prd_new',
                name: 'New lamp',
                status: 'DRAFT',
                publication: 'DRAFT',
              }),
              productDetail({
                id: 'prd_live',
                name: 'Live chair',
                status: 'ACTIVE',
                publication: 'LIVE',
              }),
            ],
            200,
            meta(3),
          ),
        ),
      ),
      http.get(
        `${API}/admin/catalog/categories/tree`,
        guarded(() => ok([])),
      ),
      http.get(
        `${API}/admin/catalog/brands`,
        guarded(() => ok([], 200, meta(0))),
      ),
      http.get(
        `${API}/admin/catalog/collections`,
        guarded(() => ok([], 200, meta(0))),
      ),
    );
    signInAs(account({ role: 'CATALOG_MANAGER' }));
    navigation.reset('/catalog/products');
    renderWithProviders(
      <AuthGate>
        <ProductsScreen />
      </AuthGate>,
    );

    const table = await screen.findByRole('table', { name: 'Products' });
    const rowOf = (name: string) => within(table).getByRole('link', { name }).closest('tr')!;
    expect(within(rowOf('Old bench')).getAllByText('Archived')).toHaveLength(1);
    expect(within(rowOf('New lamp')).getByText('Draft')).toBeInTheDocument();
    expect(within(rowOf('New lamp')).queryByText('Not published')).not.toBeInTheDocument();
    expect(within(rowOf('Live chair')).getByText('Active')).toBeInTheDocument();
    expect(within(rowOf('Live chair')).getByText('Live')).toBeInTheDocument();
  });
});
