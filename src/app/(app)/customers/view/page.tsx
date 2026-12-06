import type { Metadata } from 'next';
import { Suspense } from 'react';

import { SectionLoader } from '@/components/patterns/states';
import { CustomerViewScreen } from '@/features/customers/customer-view-screen';

export const metadata: Metadata = { title: 'Customer' };

export default function CustomerViewPage() {
  return (
    <Suspense fallback={<SectionLoader />}>
      <CustomerViewScreen />
    </Suspense>
  );
}
