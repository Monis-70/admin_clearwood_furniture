import { screen, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import { AuthGate } from '@/lib/auth/guards';
import { productDetail } from '@/tests/fixtures/catalog';
import { API, account, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { renderWithProviders } from '@/tests/render';

import { PublishingTab } from './publishing-tab';

describe('PublishingTab', () => {
  it('says each blocker once, with a link that names where it is fixed (UX-50)', async () => {
    signInAs(account({ role: 'CATALOG_MANAGER' }));
    server.use(
      http.get(
        `${API}/admin/catalog/products/:id/publish-blockers`,
        guarded(() =>
          ok([
            { code: 'NO_PRIMARY_MEDIA', message: 'Set a primary image', field: 'media' },
            { code: 'NO_TAX_CLASS', message: 'Choose a tax class', field: 'taxClassId' },
          ]),
        ),
      ),
    );
    renderWithProviders(
      <AuthGate>
        <PublishingTab
          product={productDetail({
            mediaCount: 0,
            completeness: {
              score: 40,
              factors: [
                { key: 'primaryMedia', label: 'Primary image', weight: 15, satisfied: false },
                {
                  key: 'gallery',
                  label: 'At least three gallery images',
                  weight: 10,
                  satisfied: false,
                },
              ],
            },
          })}
        />
      </AuthGate>,
    );

    const blockers = await screen.findByRole('list', { name: 'Blocking issues' });
    expect(
      within(blockers).getByRole('link', { name: 'Go to Pricing: Choose a tax class' }),
    ).toHaveAttribute('href', '/catalog/products/edit?id=prd_trikon&tab=pricing');
    expect(
      within(blockers).getByRole('link', { name: 'Add image: Set a primary image' }),
    ).toBeInTheDocument();
    const media = screen.getByRole('list', { name: 'Media checklist' });
    expect(within(media).queryByText(/Primary image/)).not.toBeInTheDocument();
    expect(
      within(media).getByRole('link', { name: 'Add image: At least three gallery images' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/publishing stays blocked until all of them/)).toBeInTheDocument();
    expect(screen.queryByText(/\bAPI\b/)).not.toBeInTheDocument();
  });
});
