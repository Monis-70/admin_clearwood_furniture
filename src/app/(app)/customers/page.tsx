import type { Metadata } from 'next';
import { Suspense } from 'react';

import { SectionLoader } from '@/components/patterns/states';
import { CustomersScreen } from '@/features/customers/customers-screen';

export const metadata: Metadata = { title: 'Customers' };

export default function CustomersPage() {
  return (
    <Suspense fallback={<SectionLoader />}>
      <CustomersScreen />
    </Suspense>
  );
}
