'use client';

import { useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import type { PaymentProvider } from '@shared/enums';
import type { PaymentSettingsInput } from '@shared/schemas/order';
import type { PaymentSettingsDto } from '@shared/types/order';

import { Alert } from '@/components/ui/alert';
import { ApiError } from '@/lib/api/errors';

import {
  CheckField,
  EditorForm,
  FieldGrid,
  FormSection,
  MoneyField,
  NumberField,
  SelectField,
  intInput,
  paiseInput,
  requiredInt,
  rupees,
} from '../catalog/form-kit';

import { orderKeys, paymentSettingsApi } from './api';

// The ranges are the shared schema's (paymentSettingsSchema); the server checks them again.
const schema = z
  .object({
    codEnabled: z.boolean(),
    codMaxOrderPaise: rupees('Largest order paid on delivery'),
    codFeePaise: rupees('Cash-on-delivery fee'),
    codCollectionAlertDays: requiredInt(1, 60, 'Days before uncollected cash is flagged'),
    autoConfirmCod: z.boolean(),
    codMaxOpenPerPhone: requiredInt(1, 100, 'Orders allowed per phone'),
    codMaxOpenPerEmail: requiredInt(1, 100, 'Orders allowed per email'),
    codMaxOpenPerDevice: requiredInt(1, 100, 'Orders allowed per device'),
    codMaxPerIpPerDay: requiredInt(1, 1000, 'Orders allowed per connection'),
    codGuestOtp: z.boolean(),
    cancellationWindowHours: requiredInt(0, 720, 'Cancellation window'),
    holdMinutes: requiredInt(1, 1440, 'Hold'),
    methodRazorpay: z.boolean(),
    methodCod: z.boolean(),
    captureMode: z.enum(['AUTOMATIC', 'MANUAL']),
    captureWindowMinutes: requiredInt(12, 7200, 'Capture window'),
    splitEnabled: z.boolean(),
  })
  .refine((v) => v.methodRazorpay || v.methodCod, {
    path: ['methodCod'],
    message: 'Checkout needs at least one way to pay',
  });
type Values = z.input<typeof schema>;
type Output = z.output<typeof schema>;

function toValues(s: PaymentSettingsDto): Values {
  return {
    codEnabled: s.codEnabled,
    codMaxOrderPaise: paiseInput(s.codMaxOrderPaise),
    codFeePaise: paiseInput(s.codFeePaise),
    codCollectionAlertDays: intInput(s.codCollectionAlertDays),
    autoConfirmCod: s.autoConfirmCod,
    codMaxOpenPerPhone: intInput(s.codMaxOpenPerPhone),
    codMaxOpenPerEmail: intInput(s.codMaxOpenPerEmail),
    codMaxOpenPerDevice: intInput(s.codMaxOpenPerDevice),
    codMaxPerIpPerDay: intInput(s.codMaxPerIpPerDay),
    codGuestOtp: s.codGuestVerification === 'OTP',
    cancellationWindowHours: intInput(s.cancellationWindowHours),
    holdMinutes: intInput(s.holdMinutes),
    methodRazorpay: s.methodsEnabled.includes('RAZORPAY'),
    methodCod: s.methodsEnabled.includes('COD'),
    captureMode: s.captureMode,
    captureWindowMinutes: intInput(s.captureWindowMinutes),
    splitEnabled: s.splitEnabled,
  };
}

/**
 * Only what changed and this server can apply: the online fields while online payment is
 * available, the split while Route is, the code check unless it would switch on without SMS.
 * `autoConfirmCod` is never sent (COD orders are always confirmed when placed).
 */
export function paymentSettingsChanges(
  before: PaymentSettingsDto,
  next: Output,
): PaymentSettingsInput | null {
  const changes: Record<string, unknown> = {};
  const put = (key: keyof PaymentSettingsInput, value: unknown, was: unknown) => {
    if (JSON.stringify(value) !== JSON.stringify(was)) changes[key] = value;
  };
  put('codEnabled', next.codEnabled, before.codEnabled);
  put('codMaxOrderPaise', next.codMaxOrderPaise, before.codMaxOrderPaise);
  put('codFeePaise', next.codFeePaise, before.codFeePaise);
  put('codCollectionAlertDays', next.codCollectionAlertDays, before.codCollectionAlertDays);
  put('codMaxOpenPerPhone', next.codMaxOpenPerPhone, before.codMaxOpenPerPhone);
  put('codMaxOpenPerEmail', next.codMaxOpenPerEmail, before.codMaxOpenPerEmail);
  put('codMaxOpenPerDevice', next.codMaxOpenPerDevice, before.codMaxOpenPerDevice);
  put('codMaxPerIpPerDay', next.codMaxPerIpPerDay, before.codMaxPerIpPerDay);
  put('codGuestVerification', next.codGuestOtp ? 'OTP' : 'OFF', before.codGuestVerification);
  put('cancellationWindowHours', next.cancellationWindowHours, before.cancellationWindowHours);
  put('holdMinutes', next.holdMinutes, before.holdMinutes);
  if (before.availability.onlinePayments) {
    const methods: PaymentProvider[] = [
      ...(next.methodRazorpay ? (['RAZORPAY'] as const) : []),
      ...(next.methodCod ? (['COD'] as const) : []),
    ];
    put('methodsEnabled', [...methods].sort(), [...before.methodsEnabled].sort());
    if (changes.methodsEnabled) changes.methodsEnabled = methods;
    put('captureMode', next.captureMode, before.captureMode);
    put('captureWindowMinutes', next.captureWindowMinutes, before.captureWindowMinutes);
  }
  if (before.availability.split) put('splitEnabled', next.splitEnabled, before.splitEnabled);
  return Object.keys(changes).length > 0 ? (changes as PaymentSettingsInput) : null;
}

/** The payment settings form (ADM-12), loaded after the screen. */
export function PaymentSettingsForm({
  settings,
  canEdit,
}: {
  settings: PaymentSettingsDto;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const { availability } = settings;
  const online = availability.onlinePayments;
  return (
    <EditorForm<Values, Output, PaymentSettingsDto>
      key={JSON.stringify(settings)}
      schema={schema}
      defaultValues={toValues(settings)}
      successMessage="Saved. Checkout uses it now."
      submitLabel="Save settings"
      readOnly={
        canEdit ? undefined : (
          <Alert tone="info" title="View only">
            Your role can see these settings but not change them.
          </Alert>
        )
      }
      onSubmit={async (values) => {
        const changes = paymentSettingsChanges(settings, values);
        if (!changes) return;
        try {
          const saved = await paymentSettingsApi.update(changes);
          queryClient.setQueryData(orderKeys.paymentSettings(), saved);
        } catch (error) {
          // It names a field, but the refusal is about this server, not the value: the form's alert.
          if (error instanceof ApiError && error.code === 'SETTING_NOT_AVAILABLE') {
            throw new ApiError({ ...error, message: error.message, details: null });
          }
          throw error;
        }
      }}
    >
      <FormSection
        title="Cash on delivery"
        description="Shoppers pay the crew or courier when the order arrives. Checkout offers it only while it is switched on here and among the methods below."
      >
        <CheckField<Values> name="codEnabled" label="Offer cash on delivery" />
        <FieldGrid>
          <MoneyField<Values>
            name="codMaxOrderPaise"
            label="Largest order paid on delivery"
            required
            description="An order whose total, fee included, is above this is not offered cash on delivery."
          />
          <MoneyField<Values>
            name="codFeePaise"
            label="Cash-on-delivery fee"
            required
            description="Added to the delivery charge of a cash-on-delivery order and taxed like it. 0 for none."
          />
        </FieldGrid>
        <NumberField<Values>
          name="codCollectionAlertDays"
          label="Days after delivery before uncollected cash is flagged"
          unit="days"
          required
          description="A delivered cash-on-delivery order whose cash nobody recorded appears in Needs attention after this many days (1–60)."
        />
        <CheckField<Values>
          name="autoConfirmCod"
          label="COD orders are confirmed when they are placed"
          description="Fixed: no order waits for staff to confirm it."
          disabled
        />
      </FormSection>
      <FormSection
        title="Limits on cash-on-delivery orders"
        description="Above any of these, checkout does not offer cash on delivery. A connection from a private network is never counted."
      >
        <FieldGrid>
          <NumberField<Values>
            name="codMaxOpenPerPhone"
            label="Undelivered cash-on-delivery orders allowed per phone"
            required
            description="1–100."
          />
          <NumberField<Values>
            name="codMaxOpenPerEmail"
            label="Undelivered cash-on-delivery orders allowed per email"
            required
            description="1–100."
          />
          <NumberField<Values>
            name="codMaxOpenPerDevice"
            label="Undelivered cash-on-delivery orders allowed per device"
            required
            description="1–100."
          />
          <NumberField<Values>
            name="codMaxPerIpPerDay"
            label="Cash-on-delivery orders allowed per connection in 24 hours"
            required
            description="1–1000."
          />
        </FieldGrid>
        <CheckField<Values>
          name="codGuestOtp"
          label="Guests confirm their mobile number by SMS code before paying on delivery"
          description={
            availability.otpDelivery
              ? 'A guest who has not confirmed their number is not offered cash on delivery.'
              : 'Needs a working SMS provider on this server.'
          }
          // Switching it off stays possible if it was on before SMS stopped working.
          disabled={!availability.otpDelivery && settings.codGuestVerification === 'OFF'}
        />
      </FormSection>
      <FormSection title="Orders and holds">
        <FieldGrid>
          <NumberField<Values>
            name="cancellationWindowHours"
            label="Hours a customer may cancel a confirmed order"
            unit="hours"
            required
            description="Counted from placing the order. 0: only staff can cancel (0–720)."
          />
          <NumberField<Values>
            name="holdMinutes"
            label="Minutes stock and coupons are held at checkout"
            unit="minutes"
            required
            description="How long a checkout and an unpaid order keep their stock and coupon (1–1440)."
          />
        </FieldGrid>
      </FormSection>
      <FormSection
        title={online ? 'Online payment' : 'Online payment (starts later)'}
        description={
          online
            ? undefined
            : 'These apply once online payment is switched on for this shop; until then they are shown, not changed.'
        }
      >
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">Ways to pay at checkout</p>
          <FieldGrid>
            <CheckField<Values>
              name="methodRazorpay"
              label="Online payment (Razorpay)"
              disabled={!online}
            />
            <CheckField<Values> name="methodCod" label="Cash on delivery" disabled={!online} />
          </FieldGrid>
          {online ? null : (
            <p className="text-sm text-muted-foreground">
              Online payment is off on this server: it is not offered whatever is ticked here.
            </p>
          )}
        </div>
        <FieldGrid>
          <SelectField<Values>
            name="captureMode"
            label="Capture"
            options={[
              { value: 'AUTOMATIC', label: 'Automatic: when the bank confirms' },
              { value: 'MANUAL', label: 'By hand' },
            ]}
            disabled={!online}
          />
          <NumberField<Values>
            name="captureWindowMinutes"
            label="Capture window (minutes)"
            required
            description="How long after a payment starts it can still be captured. An unpaid order whose payment failed keeps its stock this long, in case the bank confirms late. Razorpay allows 12 minutes to 5 days (7200)."
            disabled={!online}
          />
        </FieldGrid>
        <CheckField<Values>
          name="splitEnabled"
          label="Split orders placed from now on"
          description={
            availability.split
              ? 'Online payments of orders placed from now on are split with the partners; orders placed before keep theirs.'
              : 'Route is not set up on this server: no order is split.'
          }
          disabled={!availability.split}
        />
      </FormSection>
    </EditorForm>
  );
}
