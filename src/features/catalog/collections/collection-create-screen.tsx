'use client';

import { ChevronLeft } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';

import { PageHeader } from '@/components/patterns/page-header';
import { PermissionNotice, SectionLoader } from '@/components/patterns/states';
import { collectionsRoutes } from '@/lib/api/routes/collections';
import { usePermissions } from '@/lib/permissions/use-permissions';

// The form stack (React Hook Form + Zod) loads after the page shell has painted.
const CollectionCreateForm = dynamic(
  () => import('./collection-create-form').then((m) => m.CollectionCreateForm),
  { ssr: false, loading: () => <SectionLoader label="Loading the form…" /> },
);

export function CollectionCreateScreen() {
  const { canCall } = usePermissions();
  if (!canCall(collectionsRoutes.create)) {
    return <PermissionNotice area="new collections" all={['catalog.collection.create']} />;
  }
  return (
    <div className="flex flex-col gap-4">
      {/* UX-53: the way back, as on New product. */}
      <Link
        href="/catalog/collections"
        className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft aria-hidden className="size-4" />
        Collections
      </Link>
      <PageHeader
        title="New collection"
        description="Name it and choose how products join. Products or rules come next."
      />
      <div className="max-w-3xl">
        <CollectionCreateForm />
      </div>
    </div>
  );
}
