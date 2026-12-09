'use client';

import { useQuery } from '@tanstack/react-query';
import { ServerCog } from 'lucide-react';
import Link from 'next/link';

import type { JobKind, JobStatus, Permission } from '@shared/enums';
import type { JobStatusDto } from '@shared/types/jobs';

import { DataTable, type DataTableColumn } from '@/components/patterns/data-table/data-table';
import { FilterSelect } from '@/components/patterns/data-table/filter-select';
import { useListParams } from '@/components/patterns/data-table/use-list-params';
import { PageHeader } from '@/components/patterns/page-header';
import { EmptyState, PermissionNotice } from '@/components/patterns/states';
import { StatusBadge } from '@/components/patterns/status-badge';
import { formatDateTime } from '@/lib/format/datetime';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { jobKeys, jobsApi, type JobListQuery } from './api';
import {
  JOB_KIND_LABELS,
  JOB_STATUS,
  heldJobKinds,
  isActiveJob,
  jobOutcome,
  jobStateText,
  jobSubject,
} from './model';

const FILTERS = ['kind', 'status'] as const;
const SORTS: readonly NonNullable<JobListQuery['sort']>[] = ['queuedAt', 'startedAt', 'finishedAt'];
const STATUSES = Object.keys(JOB_STATUS) as JobStatus[];
/** The list is read again while a job on it runs: gentler than one job's 2 s, never faster. */
const LIST_POLL_MS = 5_000;

/** What the notice names: any one of these holds some kind (an import's commit counts the price-rule pair too). */
const ANY_KIND: readonly Permission[] = [
  'catalog.product.update',
  'catalog.product.import',
  'catalog.inventory.update',
  'catalog.collection.update',
  'system.setting.update',
];

/**
 * Background jobs (A-132, L3): the long work the server runs for the admin, newest first, only of
 * the kinds this admin holds. Each job is started where its work belongs; this list follows them.
 */
export function JobsScreen() {
  const { permissions } = usePermissions();
  const kinds = heldJobKinds(permissions);
  if (kinds.length === 0) return <PermissionNotice area="background jobs" any={ANY_KIND} />;
  return <JobsList kinds={kinds} />;
}

function JobsList({ kinds }: { kinds: JobKind[] }) {
  const params = useListParams<(typeof FILTERS)[number]>({
    filters: FILTERS,
    defaultSort: 'queuedAt',
    defaultOrder: 'desc',
  });
  // Only a kind this admin holds is ever asked for: the API refuses another with 403.
  const kind = kinds.find((candidate) => candidate === params.filters.kind);
  const status = STATUSES.find((candidate) => candidate === params.filters.status);
  const sort = SORTS.find((candidate) => candidate === params.sort) ?? 'queuedAt';
  const query: JobListQuery = {
    page: params.page,
    limit: params.limit,
    sort,
    order: params.order,
    ...(kind ? { kind } : {}),
    ...(status ? { status } : {}),
  };
  const rows = useQuery({
    queryKey: jobKeys.list(query),
    queryFn: ({ signal }) => jobsApi.list(query, signal),
    ...cachePolicy.list,
    refetchInterval: (current) =>
      current.state.status !== 'error' && current.state.data?.items.some(isActiveJob)
        ? LIST_POLL_MS
        : false,
  });

  const columns: DataTableColumn<JobStatusDto>[] = [
    {
      id: 'job',
      meta: { label: 'Job', pinned: true, mobile: 'title' },
      header: 'Job',
      cell: ({ row }) => <JobCell job={row.original} />,
    },
    {
      id: 'status',
      meta: { label: 'Status', mobile: 'detail' },
      header: 'Status',
      cell: ({ row }) => (
        <span className="flex flex-col items-start gap-1">
          <StatusBadge status={row.original.status} registry={JOB_STATUS} />
          {row.original.status === 'RUNNING' ? (
            <span className="tabular text-xs text-muted-foreground">
              {jobStateText(row.original)}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'queuedAt',
      meta: { label: 'Queued', sortKey: 'queuedAt', mobile: 'detail' },
      header: 'Queued',
      cell: ({ row }) => formatDateTime(row.original.queuedAt),
    },
    {
      id: 'finishedAt',
      meta: { label: 'Finished', sortKey: 'finishedAt', mobile: 'detail' },
      header: 'Finished',
      cell: ({ row }) => formatDateTime(row.original.finishedAt),
    },
    {
      id: 'outcome',
      meta: { label: 'Outcome', mobile: 'detail' },
      header: 'Outcome',
      cell: ({ row }) => {
        const job = row.original;
        const outcome = jobOutcome(job);
        if (job.status === 'FAILED') {
          return (
            <span className="flex flex-col gap-0.5">
              <span className="text-danger">{jobStateText(job)}</span>
              {outcome ? <span className="text-xs text-muted-foreground">{outcome}</span> : null}
            </span>
          );
        }
        return outcome ?? (isActiveJob(job) ? '' : '—');
      },
    },
  ];

  return (
    <>
      <PageHeader
        title="Background jobs"
        description="Long work the server does for you: search index rebuilds, imports being applied, refreshes of automatic collections and retention purges. Leaving a page never stops its job."
      />
      <DataTable
        label="Background jobs"
        columns={columns}
        query={rows}
        getRowId={(row) => row.id}
        sort={{ field: sort, order: params.order, onChange: params.setSort }}
        onPageChange={params.setPage}
        onLimitChange={params.setLimit}
        preferenceKey="background-jobs"
        filtered={params.activeFilterCount > 0}
        toolbar={
          <>
            {kinds.length > 1 ? (
              <FilterSelect
                label="Kind"
                value={kind}
                options={kinds.map((value) => ({ value, label: JOB_KIND_LABELS[value] }))}
                onChange={(value) => params.setFilter('kind', value)}
              />
            ) : null}
            <FilterSelect
              label="Status"
              value={status}
              options={STATUSES.map((value) => ({ value, label: JOB_STATUS[value].label }))}
              onChange={(value) => params.setFilter('status', value)}
            />
          </>
        }
        empty={
          <EmptyState
            icon={ServerCog}
            title="No background jobs yet"
            description="Rebuilds, applied imports, collection refreshes and purges appear here once someone starts one, and stay for 90 days after they finish."
          />
        }
      />
    </>
  );
}

function JobCell({ job }: { job: JobStatusDto }) {
  const importJobId = job.kind === 'catalog.import.commit' ? job.options.importJobId : null;
  return (
    <span className="flex flex-col">
      <span className="font-medium">{JOB_KIND_LABELS[job.kind] ?? job.kind}</span>
      {typeof importJobId === 'string' ? (
        <Link
          href={`/catalog/import-export?job=${encodeURIComponent(importJobId)}`}
          className="text-xs hover:underline"
        >
          {jobSubject(job)}
        </Link>
      ) : (
        <span className="text-xs text-muted-foreground">{jobSubject(job)}</span>
      )}
    </span>
  );
}
