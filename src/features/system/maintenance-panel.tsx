'use client';

import { useQuery } from '@tanstack/react-query';
import { Eraser, HardDrive } from 'lucide-react';
import { useState } from 'react';

import type { JobStatusDto } from '@shared/types/jobs';

import { LazyConfirmDialog } from '@/components/patterns/lazy-confirm-dialog';
import { ErrorState, SectionLoader } from '@/components/patterns/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/surface';
import { maintenanceRoutes } from '@/lib/api/routes/maintenance';
import { formatCount, formatNumber } from '@/lib/format/datetime';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { maintenanceApi } from '@/features/search/api';

import { JobProgress } from '../jobs/job-progress';
import {
  PURGE_UNFINISHED,
  isActiveJob,
  mayRunKind,
  purgeResult,
  purgeTableLabel,
} from '../jobs/model';
import { useJob } from '../jobs/use-job';

/** Occasional upkeep actions; each is offered only to roles the API allows. */
export function MaintenancePanel() {
  const { canCall, permissions } = usePermissions();
  const canPurge = mayRunKind('retention.purge', permissions);
  const canCheck = canCall(maintenanceRoutes.storageReport);
  const [confirming, setConfirming] = useState(false);
  const [checking, setChecking] = useState(false);
  const purge = useJob({ kind: 'retention.purge', enabled: canPurge });
  const report = useQuery({
    queryKey: ['maintenance', 'storage'],
    queryFn: ({ signal }) => maintenanceApi.storageReport(signal),
    enabled: checking,
    ...cachePolicy.diagnostic,
  });
  if (!canPurge && !canCheck) return null;

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Maintenance</CardTitle>
        <CardDescription>Occasional checks and clean-ups, run when you ask.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 lg:grid-cols-2">
        {canPurge ? (
          <section aria-labelledby="retention-purge" className="flex flex-col gap-2">
            <h3 id="retention-purge" className="flex items-center gap-2 font-medium">
              <Eraser aria-hidden className="size-4" />
              Retention purge
            </h3>
            <p className="text-sm text-muted-foreground">
              Records kept only for a while (sign-in attempts, search logs, finished imports and the
              like) are deleted once their time is up. The server does it every hour; run it now to
              clear them at once.
            </p>
            {purge.job ? (
              <JobProgress
                job={purge.job}
                starting={purge.starting}
                onStartAgain={() => void purge.start({}).catch(() => undefined)}
                onDismiss={purge.dismiss}
              >
                <PurgeOutcome job={purge.job} />
              </JobProgress>
            ) : null}
            <Button
              variant="outline"
              className="w-fit"
              disabled={purge.job ? isActiveJob(purge.job) : false}
              onClick={() => setConfirming(true)}
            >
              Run retention purge now
            </Button>
          </section>
        ) : null}
        {canCheck ? (
          <section aria-labelledby="storage-check" className="flex flex-col gap-2">
            <h3 id="storage-check" className="flex items-center gap-2 font-medium">
              <HardDrive aria-hidden className="size-4" />
              Storage check
            </h3>
            <p className="text-sm text-muted-foreground">
              Compares stored files with the media library. Read-only: nothing is deleted.
            </p>
            {checking ? (
              report.isPending ? (
                <SectionLoader label="Checking storage…" />
              ) : report.error ? (
                <ErrorState error={report.error} onRetry={() => void report.refetch()} compact />
              ) : (
                <div className="flex flex-col gap-2 text-sm" role="status">
                  <p>
                    Checked {formatNumber(report.data.scannedFiles)} files and{' '}
                    {formatNumber(report.data.scannedRows)} library entries.
                  </p>
                  <p>
                    {report.data.orphanedFiles.length === 0 && report.data.missingFiles.length === 0
                      ? 'Everything matches.'
                      : `${report.data.orphanedFiles.length} files are not in the library; ${report.data.missingFiles.length} library entries have no file.`}
                  </p>
                  {report.data.missingFiles.length > 0 ? (
                    <details>
                      <summary className="cursor-pointer">Library entries without a file</summary>
                      <ul className="list-disc pl-5 font-mono text-xs">
                        {report.data.missingFiles.slice(0, 50).map((m) => (
                          <li key={m.mediaId}>{m.path}</li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </div>
              )
            ) : null}
            <Button
              variant="outline"
              className="w-fit"
              onClick={() => (checking ? void report.refetch() : setChecking(true))}
            >
              {checking ? 'Check again' : 'Run storage check'}
            </Button>
          </section>
        ) : null}
      </CardContent>
      {confirming ? (
        <LazyConfirmDialog
          open
          onOpenChange={(o) => (o ? undefined : setConfirming(false))}
          title="Run the retention purge now?"
          description="Records past their retention are deleted now instead of at the next hourly run. Nothing still within its retention is touched; what is deleted cannot be brought back."
          confirmLabel="Run purge"
          level="destructive"
          onConfirm={async () => {
            await purge.start({});
          }}
        />
      ) : null}
    </Card>
  );
}

/** What a purge deleted, per table, and the tables it could not purge. */
function PurgeOutcome({ job }: { job: JobStatusDto }) {
  const result = purgeResult(job);
  if (!result) return null;
  const deleted = Object.entries(result.tables).filter(([, count]) => count > 0);
  const failed = Object.entries(result.failed);
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p>
        {result.deleted > 0
          ? `${formatCount(result.deleted, 'expired record')} deleted.`
          : 'Nothing had expired.'}
      </p>
      {deleted.length > 0 ? (
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
          {deleted.map(([table, count]) => (
            <div key={table} className="contents">
              <dt className="text-muted-foreground">{purgeTableLabel(table)}</dt>
              <dd className="tabular text-right">{formatNumber(count)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {result.unfinished ? <p>{PURGE_UNFINISHED}</p> : null}
      {failed.length > 0 ? (
        <ul className="list-disc pl-5">
          {failed.map(([table, message]) => (
            <li key={table}>
              <span className="font-medium">{purgeTableLabel(table)}</span>: {message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
