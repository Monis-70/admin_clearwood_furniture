import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { AuthGate } from '@/lib/auth/guards';
import type * as Notify from '@/lib/notify';
import { notifySuccess } from '@/lib/notify';
import { adminData } from '@/tests/msw/admin-data';
import { callsTo, signInAs } from '@/tests/msw/backend';
import { navigation } from '@/tests/navigation';
import { expectNoA11yViolations, renderWithProviders } from '@/tests/render';

import { AccountScreen, describeDevice } from './account-screen';

vi.mock('@/lib/notify', async (original) => ({
  ...(await original<typeof Notify>()),
  notifySuccess: vi.fn(),
}));

function renderAccount() {
  navigation.reset('/account');
  return renderWithProviders(
    <AuthGate>
      <AccountScreen />
    </AuthGate>,
  );
}

describe('AccountScreen', () => {
  it('shows the profile and the devices signed in, marking this one', async () => {
    signInAs();
    const { container } = renderAccount();
    expect(await screen.findByText('Edge on Windows')).toBeInTheDocument();
    expect(screen.getByText('This device')).toBeInTheDocument();
    expect(screen.getByText('Chrome on Android')).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('reads each session as device, sign-in and last use, naming what the API could not (UX-77)', async () => {
    signInAs();
    adminData.sessions.push({
      id: 'sess_script',
      familyId: 'fam_3',
      // ab9ebcb: an API client's User-Agent the API cannot read, and no label of its own.
      deviceLabel: null,
      ip: '10.0.0.12',
      userAgent: 'insomnia/11.6.1',
      createdAt: '2026-09-24T10:00:00.000Z',
      expiresAt: '2026-10-01T12:00:00.000Z',
      lastUsedAt: '2026-09-24T12:00:00.000Z',
      isCurrent: false,
    });
    renderAccount();
    const row = (text: string) => screen.getByText(text).closest('li')!;
    await screen.findByText('Edge on Windows');
    expect(row('Edge on Windows')).toHaveTextContent(
      /^Edge on Windows · signed in .+ · last used .+ This device/,
    );
    // Never renewed since it signed in.
    expect(row('Chrome on Android')).toHaveTextContent(
      /^Chrome on Android · signed in .+ · not used since it signed in/,
    );
    expect(row('Unknown device')).toHaveTextContent(/^Unknown device · signed in .+ · last used/);
    expect(row('Edge on Windows').querySelector('time')).toHaveAttribute(
      'dateTime',
      '2026-09-25T04:30:00.000Z',
    );
  });

  it('ends another session after confirmation, with the CSRF header', async () => {
    signInAs();
    renderAccount();
    const user = userEvent.setup();
    await screen.findByText('Chrome on Android');
    await user.click(screen.getByRole('button', { name: 'End session' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'End this session?' });
    await user.click(within(confirm).getByRole('button', { name: 'End session' }));
    expect(callsTo('/api/v1/admin/auth/sessions/sess_phone', 'DELETE')[0]!.csrf).toBe('csrf-adm_1');
    expect(await screen.findByText('Edge on Windows')).toBeInTheDocument();
  });

  it('signs out everywhere and leaves the admin', async () => {
    signInAs();
    renderAccount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sign out everywhere' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Sign out everywhere?' });
    await user.click(within(confirm).getByRole('button', { name: 'Sign out everywhere' }));
    expect(callsTo('/api/v1/admin/auth/logout-all', 'POST')).toHaveLength(1);
    await vi.waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith('/login?reason=signed-out'),
    );
    // ab9ebcb: the sessions it ended, from `sessionsRevoked`.
    expect(notifySuccess).toHaveBeenCalledWith('Signed out of 2 sessions.');
  });

  it('changes the password with exactly the two passwords the API accepts', async () => {
    signInAs();
    renderAccount();
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/^current password/i), 'Sheesham-Teak-2026');
    await user.type(screen.getByLabelText(/^new password/i), 'Walnut-Oak-Rosewood-9');
    await user.type(screen.getByLabelText(/^repeat new password/i), 'Walnut-Oak-Rosewood-9');
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    await vi.waitFor(() =>
      expect(callsTo('/api/v1/admin/auth/change-password', 'POST')).toHaveLength(1),
    );
    // Strict credential body (backend c3e6775): no confirmPassword, no other key.
    expect(callsTo('/api/v1/admin/auth/change-password', 'POST')[0]!.body).toEqual({
      currentPassword: 'Sheesham-Teak-2026',
      newPassword: 'Walnut-Oak-Rosewood-9',
    });
  });

  it('names a device as the API does, never guessing from the browser (UX-77)', () => {
    expect(describeDevice({ deviceLabel: 'Front desk PC' })).toBe('Front desk PC');
    expect(describeDevice({ deviceLabel: null })).toBe('Unknown device');
  });
});
