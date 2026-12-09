import type { Metadata } from 'next';
import { Suspense } from 'react';

import { SectionLoader } from '@/components/patterns/states';
import { JobsScreen } from '@/features/jobs/jobs-screen';

export const metadata: Metadata = { title: 'Background jobs' };

export default function JobsPage() {
  return (
    <Suspense fallback={<SectionLoader />}>
      <JobsScreen />
    </Suspense>
  );
}
