import type { Metadata } from 'next';
import { Suspense } from 'react';

import { SectionLoader } from '@/components/patterns/states';
import { PaymentSettingsScreen } from '@/features/orders/payment-settings-screen';

export const metadata: Metadata = { title: 'Payment settings' };

export default function PaymentSettingsPage() {
  return (
    <Suspense fallback={<SectionLoader />}>
      <PaymentSettingsScreen />
    </Suspense>
  );
}
