'use client';

import { useQuery } from '@tanstack/react-query';
import dynamic from 'next/dynamic';

import { PageHeader } from '@/components/patterns/page-header';
import { ErrorState, PermissionNotice, SectionLoader } from '@/components/patterns/states';
import { paymentsRoutes } from '@/lib/api/routes/payments';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { orderKeys, paymentSettingsApi } from './api';

const PaymentSettingsForm = dynamic(
  () => import('./payment-settings-form').then((m) => m.PaymentSettingsForm),
  { ssr: false, loading: () => <SectionLoader label="Loading payment settings…" /> },
);

export function PaymentSettingsScreen() {
  const { canCall } = usePermissions();
  if (!canCall(paymentsRoutes.settings)) {
    return <PermissionNotice area="payment settings" all={['payment.settings.read']} />;
  }
  return <PaymentSettings />;
}

/** ADM-12 (A-037): what checkout offers and how cash-on-delivery orders are handled. */
function PaymentSettings() {
  const { canCall } = usePermissions();
  const settings = useQuery({
    queryKey: orderKeys.paymentSettings(),
    queryFn: ({ signal }) => paymentSettingsApi.get(signal),
    ...cachePolicy.detail,
  });
  return (
    <>
      <PageHeader
        title="Payment settings"
        description="What checkout offers and how cash-on-delivery orders are handled. Every setting is in effect: checkout uses a saved change at once."
      />
      {settings.isPending ? (
        <SectionLoader label="Loading payment settings…" />
      ) : settings.error ? (
        <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />
      ) : (
        <PaymentSettingsForm
          settings={settings.data}
          canEdit={canCall(paymentsRoutes.updateSettings)}
        />
      )}
    </>
  );
}
