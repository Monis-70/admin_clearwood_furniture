'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, RefreshCw, Search } from 'lucide-react';
import { useState } from 'react';

import type { SearchEntityType } from '@shared/enums';

import { FormAlert } from '@/components/patterns/form/form-alert';
import { LazyConfirmDialog } from '@/components/patterns/lazy-confirm-dialog';
import { PageHeader } from '@/components/patterns/page-header';
import { StatusBadge, type StatusRegistry } from '@/components/patterns/status-badge';
import { EmptyState, ErrorState, SectionLoader } from '@/components/patterns/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/surface';
import { formatCount, formatDateTime, formatNumber } from '@/lib/format/datetime';
import { notifyError, notifySuccess } from '@/lib/notify';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { JobProgress } from '../jobs/job-progress';
import {
  jobOutcome,
  jobSubject,
  mayRunKind,
  reindexByType,
  reindexCount,
  reindexDeleted,
  reindexResult,
} from '../jobs/model';
import { useJob, type JobOptions } from '../jobs/use-job';

import { searchApi, searchKeys } from './api';
import { SEARCH_ENTITY_LABELS } from './model';
import { SearchGuard } from './search-guard';

/*
 * Index maintenance: its own module, so the insights and synonyms pages do not ship the job form.
 */

/** A rebuild's own row (`GET /admin/search/jobs`): the same job as the job form's, in its words. */
const JOB_STATUS: StatusRegistry<string> = {
  PENDING: { label: 'Waiting to start', tone: 'neutral', description: 'Queued; not started yet.' },
  RUNNING: { label: 'Indexing', tone: 'info', description: 'Indexing now.' },
  COMPLETED: { label: 'Rebuilt', tone: 'success', description: 'Every item was indexed.' },
  FAILED: { label: 'Failed', tone: 'danger', description: 'It stopped; its message says why.' },
};

export function SearchIndexScreen() {
  return (
    <SearchGuard area="search index maintenance">
      <SearchIndex />
    </SearchGuard>
  );
}

function SearchIndex() {
  const queryClient = useQueryClient();
  const { permissions } = usePermissions();
  const [entityType, setEntityType] = useState<SearchEntityType | ''>('');
  const [full, setFull] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const jobs = useQuery({
    queryKey: searchKeys.jobs(),
    queryFn: ({ signal }) => searchApi.jobs(signal),
    ...cachePolicy.probe,
  });
  const rebuild = useJob({
    kind: 'search.reindex',
    enabled: mayRunKind('search.reindex', permissions),
    onEnd: () => void queryClient.invalidateQueries({ queryKey: searchKeys.jobs() }),
  });
  const popularity = useMutation({
    mutationFn: () => searchApi.recomputePopularity(),
    onSuccess: ({ updated }) =>
      notifySuccess(`Popularity recomputed for ${formatNumber(updated)} products`),
  });
  const queue = async (options: { entityType?: SearchEntityType; full: boolean }) => {
    await rebuild.start(options);
    void queryClient.invalidateQueries({ queryKey: searchKeys.jobs() });
    notifySuccess('Rebuild queued');
  };

  return (
    <>
      <PageHeader
        title="Index maintenance"
        description="Rebuild the storefront search index after large imports, and refresh popularity scores used to rank results."
        actions={
          <Button variant="outline" onClick={() => void jobs.refetch()} loading={jobs.isFetching}>
            {jobs.isFetching ? null : <RefreshCw aria-hidden />}
            Refresh
          </Button>
        }
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Rebuild the index</CardTitle>
            <CardDescription>
              Products are re-indexed automatically when they change; a rebuild is only needed after
              bulk changes.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="reindex-entity">What to rebuild</Label>
              <NativeSelect
                id="reindex-entity"
                value={entityType}
                onChange={(e) => setEntityType(e.target.value as SearchEntityType | '')}
              >
                <option value="">Everything</option>
                {Object.entries(SEARCH_ENTITY_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={full}
                onChange={(e) => setFull(e.target.checked)}
              />
              <span>
                Write every entry again (full rebuild)
                <span className="block text-xs text-muted-foreground">
                  Search keeps answering while it runs.
                </span>
              </span>
            </label>
            <Button className="w-fit" onClick={() => setConfirming(true)}>
              <Search aria-hidden />
              Rebuild
            </Button>
            {rebuild.job ? (
              <JobProgress
                job={rebuild.job}
                // UX-88: the job it follows may not be what "What to rebuild" shows now.
                subject={jobSubject(rebuild.job)}
                starting={rebuild.starting}
                onStartAgain={() =>
                  void queue(rebuild.job!.options as JobOptions<'search.reindex'>).catch(
                    (error: unknown) => notifyError(error, 'The rebuild could not be queued'),
                  )
                }
                onDismiss={rebuild.dismiss}
              >
                {(() => {
                  const outcome = jobOutcome(rebuild.job);
                  const result = reindexResult(rebuild.job);
                  const byType = result ? reindexByType(result) : null;
                  return outcome ? (
                    <>
                      <p className="text-muted-foreground">{outcome}.</p>
                      {byType ? <p className="tabular text-muted-foreground">{byType}</p> : null}
                    </>
                  ) : null;
                })()}
              </JobProgress>
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Popularity</CardTitle>
            <CardDescription>
              Recomputes every product&apos;s popularity from views, carts and orders.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <FormAlert error={popularity.error} />
            <Button
              className="w-fit"
              variant="outline"
              loading={popularity.isPending}
              onClick={() => popularity.mutate()}
            >
              <Activity aria-hidden />
              Recompute popularity
            </Button>
          </CardContent>
        </Card>
      </div>
      <section aria-labelledby="jobs-heading" className="mt-6 flex flex-col gap-3">
        <h2 id="jobs-heading" className="text-base font-semibold">
          Recent rebuilds
        </h2>
        {jobs.isPending ? (
          <SectionLoader label="Loading rebuilds…" />
        ) : jobs.error ? (
          <ErrorState error={jobs.error} onRetry={() => void jobs.refetch()} compact />
        ) : jobs.data.length === 0 ? (
          <EmptyState
            title="No rebuilds yet"
            description="Rebuilds you start appear here with their status and how long they took, and stay for 90 days after they finish."
            compact
          />
        ) : (
          <ul
            className="flex flex-col divide-y rounded-md border text-sm"
            aria-label="Recent rebuilds"
          >
            {jobs.data.map((job) => (
              <li key={job.id} className="flex flex-col gap-1 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={job.status} registry={JOB_STATUS} />
                  <span className="font-medium">
                    {job.entityType
                      ? (SEARCH_ENTITY_LABELS[job.entityType as SearchEntityType] ?? job.entityType)
                      : 'Everything'}
                  </span>
                  {job.isFull ? <Badge tone="info">Full</Badge> : null}
                  {job.status === 'PENDING' ? null : (
                    <span className="tabular">
                      {reindexCount({ ...job, deleted: reindexDeleted(job.result) })}
                    </span>
                  )}
                  <span className="ml-auto text-muted-foreground">
                    {job.queuedAt
                      ? `Queued ${formatDateTime(job.queuedAt)}`
                      : formatDateTime(job.startedAt, '')}
                  </span>
                  {job.status === 'RUNNING' ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        const latest = await searchApi.job(job.id);
                        queryClient.setQueryData(searchKeys.jobs(), (all: typeof jobs.data) =>
                          all?.map((j) => (j.id === latest.id ? latest : j)),
                        );
                      }}
                    >
                      Check progress
                    </Button>
                  ) : null}
                </div>
                {job.status === 'FAILED' && job.error ? (
                  <p className="text-xs text-danger">{job.error.message}</p>
                ) : null}
                {job.errors.length > 0 ? (
                  <details>
                    <summary className="cursor-pointer text-xs text-muted-foreground">
                      {formatCount(job.errors.length, 'error')}
                    </summary>
                    <ul className="list-disc pl-5 text-xs">
                      {job.errors.slice(0, 20).map((e, i) => (
                        <li key={i}>{e}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      {confirming ? (
        <LazyConfirmDialog
          open
          onOpenChange={(o) => (o ? undefined : setConfirming(false))}
          title={`Rebuild ${entityType ? SEARCH_ENTITY_LABELS[entityType] : 'the whole search index'}?`}
          description={
            full
              ? 'Every entry is written again, even one that is already current. Search keeps answering throughout. The server rebuilds it in the background; you can leave this page.'
              : 'Every item is indexed again. The server rebuilds it in the background; you can leave this page.'
          }
          confirmLabel="Rebuild now"
          level="standard"
          onConfirm={() => queue({ ...(entityType ? { entityType } : {}), full })}
        />
      ) : null}
    </>
  );
}
