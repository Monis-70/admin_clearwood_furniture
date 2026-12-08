import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AuthGate } from '@/lib/auth/guards';
import { account, signInAs } from '@/tests/msw/backend';
import { navigation } from '@/tests/navigation';
import { renderWithProviders } from '@/tests/render';

import { CategoriesScreen } from './categories-screen';

describe('CategoriesScreen', () => {
  it('opens the tree one level deep and says a parent counts only its own products (UX-53)', async () => {
    signInAs(account({ role: 'SUPER_ADMIN' }));
    navigation.reset('/catalog/categories', '');
    renderWithProviders(
      <AuthGate>
        <CategoriesScreen />
      </AuthGate>,
    );
    const tree = await screen.findByRole('region', { name: 'Category tree' });
    expect(await within(tree).findByRole('button', { name: 'Recliners' })).toBeInTheDocument();
    expect(within(tree).getByRole('button', { name: /^Sofas: 1 subcategories/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(within(tree).getByText(/linked directly/)).toBeInTheDocument();
  });
});
