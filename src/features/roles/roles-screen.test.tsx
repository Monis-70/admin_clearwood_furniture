import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';

import type { AdminUserDto, RoleDto } from '@shared/types/auth';

import { AuthGate } from '@/lib/auth/guards';
import { adminData } from '@/tests/msw/admin-data';
import { API, account, callsTo, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { navigation } from '@/tests/navigation';
import { expectNoA11yViolations, renderWithProviders } from '@/tests/render';

import { RolesScreen } from './roles-screen';

const customRole = (id: string, code: string, name: string): RoleDto => ({
  id,
  code,
  name,
  description: null,
  isSystem: false,
  position: 10,
  isActive: true,
  permissionCount: 1,
  permissions: ['catalog.product.read'],
});

const holder = (id: string, roleId: string): AdminUserDto => ({
  id,
  email: `${id}@clearwood.test`,
  name: `Admin ${id}`,
  phone: null,
  status: 'ACTIVE',
  avatarMediaId: null,
  mustChangePassword: false,
  lastLoginAt: null,
  createdAt: '2026-09-10T04:30:00.000Z',
  roles: [{ id: roleId, code: 'STORE_MANAGER', name: 'Store Manager' }],
});

function renderRoles(search = '') {
  navigation.reset('/system/roles', search);
  return renderWithProviders(
    <AuthGate>
      <RolesScreen />
    </AuthGate>,
  );
}

describe('RolesScreen', () => {
  it('lists the roles the API returns', async () => {
    signInAs();
    const { container } = renderRoles();
    expect(await screen.findByRole('link', { name: /Catalog Manager/ })).toHaveAttribute(
      'href',
      '/system/roles?id=role_CATALOG_MANAGER',
    );
    expect(screen.getAllByText('Built-in').length).toBe(5);
    await expectNoA11yViolations(container);
  });

  it('shows a role in plain language, grouped by area, with codes in small print', async () => {
    signInAs();
    renderRoles('id=role_CATALOG_MANAGER');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Catalog Manager' }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Catalog' })).toBeInTheDocument();
    expect(screen.getByText('Edit products')).toBeInTheDocument();
    expect(screen.getByText('catalog.product.update')).toBeInTheDocument();
    // The seeded Catalog Manager exports products: flagged as sensitive.
    expect(screen.getAllByText(/Downloads data in bulk/).length).toBeGreaterThan(0);
  });

  it('refuses the screen without the permission to read roles', async () => {
    signInAs(account({ role: 'ADMIN' }));
    renderRoles();
    expect(
      await screen.findByRole('heading', {
        name: "You don't have access to roles and permissions",
      }),
    ).toBeInTheDocument();
    expect(callsTo('/api/v1/admin/roles')).toHaveLength(0);
  });

  it('says how many admins hold each role and offers Delete only when none does (UX-75)', async () => {
    signInAs();
    adminData.customRoles.push(customRole('role_custom_1', 'STORE_MANAGER', 'Store Manager'));
    adminData.extraUsers.push(holder('adm_8', 'role_custom_1'), holder('adm_9', 'role_custom_1'));
    const { unmount } = renderRoles();
    const card = await screen.findByRole('link', { name: /Store Manager/ });
    expect(card).toHaveTextContent('Held by 2 admins');
    unmount();

    renderRoles('id=role_custom_1');
    expect(await screen.findByText(/· Held by 2 admins\./)).toBeInTheDocument();
    const remove = screen.getByRole('button', { name: 'Delete' });
    expect(remove).toHaveAccessibleDescription(
      '2 admins still have this role. Give them another role first, then delete it.',
    );
    await userEvent.setup().click(remove);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('words the 409 from its holders when someone was given the role meanwhile (4231cd2)', async () => {
    signInAs();
    adminData.customRoles.push(customRole('role_custom_1', 'STORE_MANAGER', 'Store Manager'));
    server.use(
      http.delete(`${API}/admin/roles/:id`, () =>
        HttpResponse.json(
          {
            success: false,
            error: {
              code: 'CONFLICT',
              message: 'Unassign this role from every admin before deleting it',
              details: { holders: 1 },
            },
          },
          { status: 409 },
        ),
      ),
    );
    renderRoles('id=role_custom_1');
    const user = userEvent.setup();
    expect(await screen.findByText(/· Held by no admins\./)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const confirm = await screen.findByRole('alertdialog', {
      name: 'Delete the role Store Manager?',
    });
    await user.type(within(confirm).getByLabelText(/to confirm/), 'STORE_MANAGER');
    await user.click(within(confirm).getByRole('button', { name: 'Delete role' }));
    expect(await within(confirm).findByRole('alert')).toHaveTextContent(
      '1 admin still has this role. Give them another role first, then delete it.',
    );
  });

  it('creates a custom role and confirms sensitive permissions first', async () => {
    signInAs();
    renderRoles('new=1');
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New role' });
    await user.type(await within(dialog).findByLabelText(/^Name/), 'Store Manager');
    await user.type(within(dialog).getByLabelText(/^Code/), 'STORE_MANAGER');
    await user.click(await within(dialog).findByLabelText('View products'));
    await user.click(within(dialog).getByLabelText('Export catalog data'));
    await user.click(within(dialog).getByRole('button', { name: 'Create role' }));

    const confirm = await screen.findByRole('alertdialog', {
      name: 'Give these sensitive permissions?',
    });
    expect(within(confirm).getByText('catalog.product.export')).toBeInTheDocument();
    expect(callsTo('/api/v1/admin/roles', 'POST')).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Create role' }));

    await screen.findByRole('heading', { level: 1, name: 'Store Manager' });
    const post = callsTo('/api/v1/admin/roles', 'POST')[0]!;
    expect(post.body).toMatchObject({ code: 'STORE_MANAGER', name: 'Store Manager' });
    expect((post.body as { permissions: string[] }).permissions.sort()).toEqual([
      'catalog.product.export',
      'catalog.product.read',
    ]);
  });
});
