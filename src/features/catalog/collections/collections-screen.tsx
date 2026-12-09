'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Layers, MoreHorizontal, Plus, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import type { JobStatusDto } from '@shared/types/jobs';

import { DataTable, type DataTableColumn } from '@/components/patterns/data-table/data-table';
import { FilterSelect } from '@/components/patterns/data-table/filter-select';
import { useListParams } from '@/components/patterns/data-table/use-list-params';
import { LazyConfirmDialog } from '@/components/patterns/lazy-confirm-dialog';
import { PageHeader } from '@/components/patterns/page-header';
import { EmptyState, PermissionNotice } from '@/components/patterns/states';
import { StatusBadge } from '@/components/patterns/status-badge';
import { When } from '@/components/patterns/when';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { catalogRoutes } from '@/lib/api/routes/catalog';
import { collectionsRoutes } from '@/lib/api/routes/collections';
import { formatCount, formatNumber } from '@/lib/format/datetime';
import { notifyError, notifySuccess } from '@/lib/notify';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { JobProgress } from '../../jobs/job-progress';
import { evaluateAllResult, evaluateAllSentence, isActiveJob, mayRunKind } from '../../jobs/model';
import { useJob } from '../../jobs/use-job';
import { catalogKeys } from '../api';

import { collectionKeys, collectionsApi, type CollectionDetail } from './api';

import { COLLECTION_STATE, collectionHref, collectionState, scheduleText } from './model';

const FILTERS = ['includeDeleted'] as const;

export function CollectionsScreen() {
  const { canCall } = usePermissions();
  if (!canCall(catalogRoutes.collections)) {
    return <PermissionNotice area="collections" all={['catalog.collection.read']} />;
  }
  return <CollectionsList />;
}

function CollectionsList() {
  const { canCall, permissions } = usePermissions();
  const queryClient = useQueryClient();
  const params = useListParams<(typeof FILTERS)[number]>({
    filters: FILTERS,
    defaultSort: 'position',
    defaultOrder: 'asc',
  });
  const [removing, setRemoving] = useState<CollectionDetail | null>(null);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const canEvaluate = mayRunKind('collections.evaluate-all', permissions);
  const query = {
    page: params.page,
    limit: params.limit,
    sort: params.sort,
    order: params.order,
    ...(params.filters.includeDeleted ? { includeDeleted: true } : {}),
  };
  const rows = useQuery({
    queryKey: [...collectionKeys.all, 'list', query],
    queryFn: ({ signal }) => collectionsApi.list(query, signal),
    ...cachePolicy.list,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: collectionKeys.all });
    void queryClient.invalidateQueries({ queryKey: catalogKeys.all });
  };
  const evaluate = useJob({
    kind: 'collections.evaluate-all',
    enabled: canEvaluate,
    onEnd: (job) => {
      refresh();
      const result = evaluateAllResult(job);
      if (job.status === 'SUCCEEDED' && result) {
        notifySuccess(`${formatCount(result.evaluated.length, 'collection')} refreshed`);
      }
    },
  });

  const columns: DataTableColumn<CollectionDetail>[] = [
    {
      id: 'name',
      meta: { label: 'Collection', sortKey: 'name', pinned: true, mobile: 'title' },
      header: 'Collection',
      cell: ({ row }) => (
        <span className="flex flex-col">
          {row.original.deletedAt ? (
            <span className="font-medium text-muted-foreground line-through">
              {row.original.name}
            </span>
          ) : (
            <Link href={collectionHref(row.original.id)} className="font-medium hover:underline">
              {row.original.name}
            </Link>
          )}
          <span className="text-xs text-muted-foreground">/{row.original.slug}</span>
        </span>
      ),
    },
    {
      id: 'type',
      meta: { label: 'Type', mobile: 'detail' },
      header: 'Type',
      cell: ({ row }) =>
        row.original.type === 'AUTOMATIC' ? (
          <Badge tone="info">Automatic (rules)</Badge>
        ) : (
          <Badge tone="neutral">Manual</Badge>
        ),
    },
    {
      id: 'status',
      meta: { label: 'Status', mobile: 'detail' },
      header: 'Status',
      cell: ({ row }) => (
        <StatusBadge status={collectionState(row.original)} registry={COLLECTION_STATE} />
      ),
    },
    {
      id: 'products',
      meta: { label: 'Products', align: 'right', mobile: 'detail' },
      header: 'Products',
      cell: ({ row }) => (
        <span className="tabular">{formatNumber(row.original.evaluatedCount)}</span>
      ),
    },
    {
      id: 'schedule',
      meta: { label: 'Shown', mobile: 'detail' },
      header: 'Shown',
      cell: ({ row }) => scheduleText(row.original),
    },
    {
      id: 'updatedAt',
      meta: { label: 'Updated', sortKey: 'updatedAt', mobile: 'hidden' },
      header: 'Updated',
      cell: ({ row }) => <When value={row.original.updatedAt} time={false} />,
    },
    {
      id: 'actions',
      meta: { label: 'Actions', align: 'right', mobile: 'detail' },
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => {
        const c = row.original;
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${c.name}`}>
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {c.deletedAt ? (
                canCall(collectionsRoutes.restore) ? (
                  <DropdownMenuItem
                    onSelect={() =>
                      void collectionsApi
                        .restore(c.id)
                        .then(() => {
                          refresh();
                          notifySuccess('Collection restored');
                        })
                        .catch((error: unknown) => notifyError(error, 'Could not restore'))
                    }
                  >
                    Restore
                  </DropdownMenuItem>
                ) : null
              ) : (
                <>
                  <DropdownMenuItem asChild>
                    <Link href={collectionHref(c.id)}>Open</Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link
                      href={collectionHref(c.id, c.type === 'AUTOMATIC' ? 'rules' : 'products')}
                    >
                      {c.type === 'AUTOMATIC' ? 'Edit rules' : 'Choose products'}
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href={`/catalog/products?collectionId=${encodeURIComponent(c.id)}`}>
                      View products
                    </Link>
                  </DropdownMenuItem>
                  {canCall(collectionsRoutes.remove) ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        onSelect={() => setRemoving(c)}
                      >
                        Delete…
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
  ];

  return (
    <>
      <PageHeader
        title="Collections"
        description="Hand-picked and rule-based groups of products shown on the storefront, such as New Arrivals."
        actions={
          <>
            {canCall(collectionsRoutes.create) ? (
              <Button asChild>
                <Link href="/catalog/collections/new">
                  <Plus aria-hidden />
                  New collection
                </Link>
              </Button>
            ) : null}
            {canEvaluate ? (
              <Button
                variant="outline"
                disabled={evaluate.job ? isActiveJob(evaluate.job) : false}
                onClick={() => setRefreshingAll(true)}
              >
                <RefreshCw aria-hidden />
                Refresh all automatic collections
              </Button>
            ) : null}
          </>
        }
      />
      {evaluate.job ? (
        <div className="mb-4">
          <JobProgress
            job={evaluate.job}
            starting={evaluate.starting}
            onStartAgain={() =>
              void evaluate
                .start({})
                .catch((error: unknown) => notifyError(error, 'The refresh could not start'))
            }
            onDismiss={evaluate.dismiss}
          >
            <EvaluateAllOutcome job={evaluate.job} names={rows.data?.items ?? []} />
          </JobProgress>
        </div>
      ) : null}
      <DataTable
        label="Collections"
        columns={columns}
        query={rows}
        getRowId={(row) => row.id}
        sort={{ field: params.sort, order: params.order, onChange: params.setSort }}
        onPageChange={params.setPage}
        onLimitChange={params.setLimit}
        preferenceKey="collections"
        filtered={params.activeFilterCount > 0}
        toolbar={
          <FilterSelect
            label="Trash"
            value={params.filters.includeDeleted}
            options={[{ value: 'true', label: 'Include deleted' }]}
            onChange={(v) => params.setFilter('includeDeleted', v)}
          />
        }
        empty={
          <EmptyState
            icon={Layers}
            title="No collections yet"
            description="Group products by hand, or let rules pick them."
          />
        }
      />
      {removing ? (
        <LazyConfirmDialog
          open
          onOpenChange={(open) => (open ? undefined : setRemoving(null))}
          title={`Delete ${removing.name}?`}
          description="It leaves the storefront. Restore it from the Trash filter."
          confirmLabel="Delete collection"
          level="destructive"
          onConfirm={async () => {
            await collectionsApi.remove(removing.id);
            refresh();
            notifySuccess('Collection deleted');
          }}
        />
      ) : null}
      {refreshingAll ? (
        <LazyConfirmDialog
          open
          onOpenChange={(open) => (open ? undefined : setRefreshingAll(false))}
          title="Refresh every automatic collection now?"
          description="Products join or leave collections according to their rules, and storefront lists change as each one is refreshed. The server does it in the background; you can leave this page."
          confirmLabel="Refresh collections"
          level="standard"
          onConfirm={async () => {
            await evaluate.start({});
          }}
        />
      ) : null}
    </>
  );
}

/** What a refresh of every automatic collection did; those it could not refresh, by name. */
function EvaluateAllOutcome({ job, names }: { job: JobStatusDto; names: CollectionDetail[] }) {
  const result = evaluateAllResult(job);
  if (!result) return null;
  const nameOf = (id: string) => names.find((collection) => collection.id === id)?.name ?? id;
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p>{evaluateAllSentence(result)}.</p>
      {result.failed.length > 0 ? (
        <ul className="list-disc pl-5">
          {result.failed.map((failure) => (
            <li key={failure.collectionId}>
              <Link href={collectionHref(failure.collectionId)} className="font-medium underline">
                {nameOf(failure.collectionId)}
              </Link>
              : {failure.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
