import type { Metadata } from 'next';
import { Suspense } from 'react';

import { SectionLoader } from '@/components/patterns/states';
import { AttentionScreen } from '@/features/orders/attention-screen';

export const metadata: Metadata = { title: 'Needs attention' };

export default function AttentionPage() {
  return (
    <Suspense fallback={<SectionLoader />}>
      <AttentionScreen />
    </Suspense>
  );
}
