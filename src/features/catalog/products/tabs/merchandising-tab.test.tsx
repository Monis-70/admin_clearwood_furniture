import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AuthGate } from '@/lib/auth/guards';
import { productDetail } from '@/tests/fixtures/catalog';
import { account, signInAs } from '@/tests/msw/backend';
import { renderWithProviders } from '@/tests/render';

import { MerchandisingTab } from './merchandising-tab';

describe('MerchandisingTab', () => {
  it('explains what the Best seller flag does on the storefront', async () => {
    signInAs(account({ role: 'CATALOG_MANAGER' }));
    renderWithProviders(
      <AuthGate>
        <MerchandisingTab product={productDetail()} />
      </AuthGate>,
    );

    expect(await screen.findByLabelText('Best seller')).toHaveAccessibleDescription(
      'Shows a Best seller badge. The Best sellers section is ordered by sales; among products with equal sales, ticked ones come first.',
    );
  });
});
