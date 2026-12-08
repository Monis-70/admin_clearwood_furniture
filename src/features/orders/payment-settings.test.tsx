import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, callsTo, errorBody, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { navigation } from '@/tests/navigation';
import { expectNoA11yViolations, renderWithProviders } from '@/tests/render';
import type { SeededRole } from '@/tests/fixtures/roles';

import { PaymentSettingsScreen } from './payment-settings-screen';

const settings = {
  splitEnabled: true,
  codEnabled: true,
  codMaxOrderPaise: 5_000_000,
  codFeePaise: 0,
  methodsEnabled: ['RAZORPAY', 'COD'],
  captureMode: 'AUTOMATIC',
  captureWindowMinutes: 4320,
  holdMinutes: 20,
  cancellationWindowHours: 24,
  autoConfirmCod: true,
  codMaxOpenPerPhone: 2,
  codMaxOpenPerEmail: 2,
  codMaxOpenPerDevice: 3,
  codMaxPerIpPerDay: 5,
  codGuestVerification: 'OFF',
  codCollectionAlertDays: 3,
  availability: { onlinePayments: false, split: false, otpDelivery: false },
};

function render(role: SeededRole, current: object = settings) {
  server.use(
    http.get(
      `${API}/admin/payments/settings`,
      guarded(() => ok(current)),
    ),
  );
  signInAs(account({ role }));
  navigation.reset('/orders/payment-settings');
  return renderWithProviders(
    <AuthGate>
      <PaymentSettingsScreen />
    </AuthGate>,
  );
}

describe('Payment settings (ADM-12)', () => {
  it('shows every setting in words, the online ones read-only while this server cannot take them', async () => {
    const { container } = render('SUPER_ADMIN');
    expect(await screen.findByLabelText('Offer cash on delivery')).toBeChecked();
    expect(screen.getByLabelText(/^Largest order paid on delivery/)).toHaveValue('50000');
    expect(
      screen.getByLabelText(/^Undelivered cash-on-delivery orders allowed per phone/),
    ).toHaveValue('2');
    expect(
      screen.getByLabelText(/^Cash-on-delivery orders allowed per connection in 24 hours/),
    ).toHaveValue('5');
    const otp = screen.getByLabelText(
      'Guests confirm their mobile number by SMS code before paying on delivery',
    );
    expect(otp).toBeDisabled();
    expect(otp).toHaveAccessibleDescription('Needs a working SMS provider on this server.');
    const confirmed = screen.getByLabelText('COD orders are confirmed when they are placed');
    expect(confirmed).toBeChecked();
    expect(confirmed).toBeDisabled();

    expect(screen.getByRole('group', { name: 'Online payment (starts later)' })).toBeVisible();
    expect(
      screen.getByText(
        'Online payment is off on this server: it is not offered whatever is ticked here.',
      ),
    ).toBeVisible();
    expect(screen.getByLabelText('Online payment (Razorpay)')).toBeDisabled();
    expect(screen.getByLabelText(/^Capture window \(minutes\)/)).toBeDisabled();
    const split = screen.getByLabelText('Split orders placed from now on');
    expect(split).toBeDisabled();
    expect(split).toHaveAccessibleDescription(
      'Route is not set up on this server: no order is split.',
    );
    await expectNoA11yViolations(container);
  });

  it('saves only what changed, in paise, and says checkout uses it now', async () => {
    server.use(
      http.put(
        `${API}/admin/payments/settings`,
        guarded(() => ok({ ...settings, codFeePaise: 4900, codCollectionAlertDays: 5 }), {
          csrf: true,
        }),
      ),
    );
    const user = userEvent.setup();
    render('SUPER_ADMIN');
    const fee = await screen.findByLabelText(/^Cash-on-delivery fee/);
    await user.clear(fee);
    await user.type(fee, '49');
    const days = screen.getByLabelText(/^Days after delivery before uncollected cash is flagged/);
    await user.clear(days);
    await user.type(days, '5');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    await waitFor(() =>
      expect(callsTo('/api/v1/admin/payments/settings', 'PUT')[0]?.body).toEqual({
        codFeePaise: 4900,
        codCollectionAlertDays: 5,
      }),
    );
    expect(await screen.findByText('All changes saved')).toBeVisible();
  });

  it('words a setting this server cannot apply in the API’s own sentence', async () => {
    server.use(
      http.put(
        `${API}/admin/payments/settings`,
        guarded(
          () =>
            errorBody(
              422,
              'SETTING_NOT_AVAILABLE',
              "Confirming a guest's mobile number needs a working SMS provider: this server sends one-time codes only to its log (OTP_DRIVER=log), so no shopper would receive one. Set up SMS first, then switch this on.",
              { field: 'codGuestVerification' },
            ),
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render('SUPER_ADMIN', {
      ...settings,
      availability: { ...settings.availability, otpDelivery: true },
    });
    await user.click(
      await screen.findByLabelText(
        'Guests confirm their mobile number by SMS code before paying on delivery',
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Not available on this server')).toBeVisible();
    expect(within(alert).getByText(/Set up SMS first, then switch this on\./)).toBeVisible();
  });

  it('is view-only for a role that may read the settings but not change them', async () => {
    render('ADMIN');
    expect(await screen.findByText('View only')).toBeVisible();
    expect(screen.getByLabelText('Offer cash on delivery')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save settings' })).toBeNull();
  });

  it('is refused to a role without the read permission', async () => {
    render('ORDER_MANAGER');
    expect(await screen.findByText("You don't have access to payment settings")).toBeVisible();
  });
});
