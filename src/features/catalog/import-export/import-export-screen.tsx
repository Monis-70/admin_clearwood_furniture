'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileUp, History } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';

import type { ImportEntity } from '@shared/enums';
import type { ImportJobDto } from '@shared/types/catalogAdmin';

import { DataTable, type DataTableColumn } from '@/components/patterns/data-table/data-table';
import { useListParams } from '@/components/patterns/data-table/use-list-params';
import {
  FieldRefusal,
  refusedControl,
  useRefusalFocus,
} from '@/components/patterns/form/field-refusal';
import { FormAlert } from '@/components/patterns/form/form-alert';
import { PageHeader } from '@/components/patterns/page-header';
import {
  EmptyState,
  ErrorState,
  PermissionNotice,
  SectionLoader,
} from '@/components/patterns/states';
import { StatusBadge } from '@/components/patterns/status-badge';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { isApiError } from '@/lib/api/errors';
import { importExportRoutes } from '@/lib/api/routes/importExport';
import { formatCount, formatDateTime, formatNumber } from '@/lib/format/datetime';
import { notifyError, notifySuccess } from '@/lib/notify';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';
import { splitRefusal } from '@/lib/validation/server-errors';

import { JobProgress } from '../../jobs/job-progress';
import { importResult, isActiveJob } from '../../jobs/model';
import { useJob } from '../../jobs/use-job';
import { catalogKeys } from '../api';

import { importApi, importKeys } from './api';
import { ENTITY_LABELS, IMPORT_PERMISSIONS, IMPORT_STATUS } from './model';

const ENTITIES = Object.keys(ENTITY_LABELS) as ImportEntity[];

async function save(download: Promise<{ blob: Blob; fileName: string | null }>, fallback: string) {
  const { blob, fileName } = await download;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName ?? fallback;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function ImportExportScreen() {
  const { canCall, canAll } = usePermissions();
  const params = useListParams<'job'>({ filters: ['job'] });
  const [chosen, setChosen] = useState<ImportEntity | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const importable = ENTITIES.filter((entity) => canAll(IMPORT_PERMISSIONS[entity]));
  const canExport = canCall(importExportRoutes.exportCsv);
  const canJobs = canCall(importExportRoutes.jobs);
  if (!canExport && importable.length === 0 && !canJobs) {
    return <PermissionNotice area="catalog import and export" all={['catalog.product.import']} />;
  }
  const entity = chosen && importable.includes(chosen) ? chosen : importable[0];
  return (
    <>
      <PageHeader
        title="Import & export"
        description="Download the catalogue as CSV, or bring changes in from a spreadsheet: every file is checked first and only applied when it has no errors."
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <DownloadPanel canExport={canExport} canTemplate={canCall(importExportRoutes.template)} />
        {entity ? (
          <ImportPanel
            entities={importable}
            entity={entity}
            onEntity={setChosen}
            fileInput={fileInput}
            onJob={(id) => params.setFilter('job', id)}
          />
        ) : null}
      </div>
      {params.filters.job && canCall(importExportRoutes.job) ? (
        <JobDetail
          key={params.filters.job}
          id={params.filters.job}
          entitiesAllowed={importable}
          onClose={() => params.setFilter('job', null)}
          onCheckAgain={(again) => {
            setChosen(again);
            params.setFilter('job', null);
            fileInput.current?.focus();
          }}
        />
      ) : null}
      {canJobs ? <JobsList onOpen={(id) => params.setFilter('job', id)} /> : null}
    </>
  );
}

function DownloadPanel({ canExport, canTemplate }: { canExport: boolean; canTemplate: boolean }) {
  const [entity, setEntity] = useState<ImportEntity>('PRODUCT');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const run = useMutation({
    mutationFn: (kind: 'template' | 'export') =>
      kind === 'template'
        ? save(importApi.template(entity), `clearwood-${entity.toLowerCase()}-template.csv`)
        : save(
            importApi.exportCsv(entity, includeDeleted ? { includeDeleted: 'true' } : {}),
            `clearwood-${entity.toLowerCase()}.csv`,
          ),
    onError: (error) => notifyError(error, 'Download failed'),
  });
  if (!canExport && !canTemplate) return null;
  return (
    <section
      aria-labelledby="download-heading"
      className="flex flex-col gap-3 rounded-lg border bg-card p-4"
    >
      <h2 id="download-heading" className="flex items-center gap-2 font-semibold">
        <Download aria-hidden className="size-4" />
        Download
      </h2>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="download-entity">What</Label>
        <NativeSelect
          id="download-entity"
          value={entity}
          onChange={(event) => setEntity(event.target.value as ImportEntity)}
        >
          {ENTITIES.map((e) => (
            <option key={e} value={e}>
              {ENTITY_LABELS[e]}
            </option>
          ))}
        </NativeSelect>
      </div>
      {canExport ? (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={includeDeleted}
            onChange={(event) => setIncludeDeleted(event.target.checked)}
          />
          Include deleted records in the export
        </label>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {canExport ? (
          <Button
            loading={run.isPending && run.variables === 'export'}
            onClick={() => run.mutate('export')}
          >
            Export CSV
          </Button>
        ) : null}
        {canTemplate ? (
          <Button
            variant="outline"
            loading={run.isPending && run.variables === 'template'}
            onClick={() => run.mutate('template')}
          >
            Download empty template
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        An export is also the easiest template: edit it and import it back.
      </p>
    </section>
  );
}

function ImportPanel({
  entities,
  entity,
  onEntity,
  fileInput,
  onJob,
}: {
  entities: ImportEntity[];
  entity: ImportEntity;
  onEntity(entity: ImportEntity): void;
  fileInput: React.RefObject<HTMLInputElement | null>;
  onJob(id: string): void;
}) {
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const check = useMutation({
    mutationFn: () => importApi.upload(entity, file!),
    onSuccess: (job) => {
      void queryClient.invalidateQueries({ queryKey: importKeys.all });
      queryClient.setQueryData(importKeys.job(job.id), job);
      onJob(job.id);
    },
  });
  // 0ea0960: a refused file names `files`: under the file box.
  const refusal = splitRefusal(check.error, ['files']);
  useRefusalFocus(check.error, refusal.fields.files ? 'import-file' : null);
  return (
    <section
      aria-labelledby="import-heading"
      className="flex flex-col gap-3 rounded-lg border bg-card p-4"
    >
      <h2 id="import-heading" className="flex items-center gap-2 font-semibold">
        <FileUp aria-hidden className="size-4" />
        Import
      </h2>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (file) check.mutate();
        }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="import-entity">What the file contains</Label>
          <NativeSelect
            id="import-entity"
            value={entity}
            onChange={(event) => onEntity(event.target.value as ImportEntity)}
          >
            {entities.map((e) => (
              <option key={e} value={e}>
                {ENTITY_LABELS[e]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="import-file">CSV file</Label>
          <Input
            ref={fileInput}
            id="import-file"
            type="file"
            accept=".csv,text/csv"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            {...refusedControl('import-file-refusal', refusal.fields.files)}
          />
          <FieldRefusal id="import-file-refusal" message={refusal.fields.files} />
        </div>
        <FormAlert error={refusal.top} messages={refusal.messages} />
        <Button type="submit" className="w-fit" disabled={!file} loading={check.isPending}>
          Check file
        </Button>
        <p className="text-xs text-muted-foreground">
          Checking changes nothing. You review the result, then apply it.
        </p>
      </form>
    </section>
  );
}

/** A check answers when it ends; an apply runs as a job, so IMPORTING is seen while it runs. */
const IN_PROGRESS = new Set(['PENDING', 'VALIDATING', 'IMPORTING']);
/** Summary keys the job's Rows / Fine / With errors already show (backend import.service). */
const SHOWN_ABOVE: ReadonlySet<string> = new Set(['total', 'success', 'errors']);
/** "createdRows" reads "Created rows". */
const wordsOf = (key: string) => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function JobDetail({
  id,
  entitiesAllowed,
  onClose,
  onCheckAgain,
}: {
  id: string;
  entitiesAllowed: ImportEntity[];
  onClose(): void;
  /** Back to checking a file of this kind (the server no longer keeps the checked one). */
  onCheckAgain(entity: ImportEntity): void;
}) {
  const queryClient = useQueryClient();
  const job = useQuery({
    queryKey: importKeys.job(id),
    queryFn: ({ signal }) => importApi.job(id, signal),
    ...cachePolicy.detail,
  });
  const allowed = job.data ? entitiesAllowed.includes(job.data.entity) : false;
  // L3: this import's own commit, never another import's (matched on `options.importJobId`).
  const commit = useJob({
    kind: 'catalog.import.commit',
    record: id,
    matches: (candidate) => candidate.options.importJobId === id,
    enabled: allowed && (job.data?.status === 'VALIDATED' || job.data?.status === 'IMPORTING'),
    onEnd: (ended) => {
      const imported = importResult(ended);
      if (imported?.id === id) queryClient.setQueryData(importKeys.job(id), imported);
      void queryClient.invalidateQueries({ queryKey: importKeys.all });
      void queryClient.invalidateQueries({ queryKey: catalogKeys.all });
      if (ended.status === 'SUCCEEDED' && imported) {
        notifySuccess('Import applied', `${formatCount(imported.successRows, 'row')} written.`);
      }
    },
  });
  const committing = commit.job ? isActiveJob(commit.job) : false;
  const apply = () =>
    void commit.start({ importJobId: id }).catch(() => {
      // Shown below the button (commit.startError).
    });

  return (
    <section
      aria-labelledby="job-heading"
      className="mt-6 flex flex-col gap-3 rounded-lg border bg-card p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="job-heading" className="font-semibold">
          Import check
        </h2>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      {job.isPending ? (
        <SectionLoader label="Loading import…" />
      ) : job.error ? (
        <ErrorState error={job.error} onRetry={() => void job.refetch()} compact />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{job.data.fileName}</span>·{' '}
            {ENTITY_LABELS[job.data.entity]} ·
            <StatusBadge status={job.data.status} registry={IMPORT_STATUS} />
          </div>
          <dl className="grid grid-cols-3 gap-3 text-sm">
            {[
              ['Rows', job.data.totalRows],
              ['Fine', job.data.successRows],
              ['With errors', job.data.errorRows],
            ].map(([label, value]) => (
              <div key={label} className="rounded-md border p-2">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="tabular text-lg font-semibold">{formatNumber(value as number)}</dd>
              </div>
            ))}
          </dl>
          {(() => {
            // The backend's summary repeats the three figures above (total, success, errors);
            // anything else it adds is shown in words.
            const extra = Object.entries(job.data.summary ?? {}).filter(
              ([key]) => !SHOWN_ABOVE.has(key),
            );
            return extra.length ? (
              <p className="text-sm text-muted-foreground">
                {extra.map(([key, value]) => `${wordsOf(key)}: ${formatNumber(value)}`).join(' · ')}
              </p>
            ) : null;
          })()}
          {job.data.errors.length > 0 ? (
            <div
              tabIndex={0}
              role="region"
              aria-label="Rows with errors"
              className="max-h-72 overflow-auto rounded-md border focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <table className="w-full text-sm">
                <caption className="sr-only">Rows with errors</caption>
                <thead className="bg-muted text-left">
                  <tr>
                    <th scope="col" className="px-3 py-2">
                      Row
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Column
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Problem
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {job.data.errors.map((error, index) => (
                    <tr key={`${error.row}-${index}`}>
                      {/* Row 0 is about the whole file (df5d019): it has no row number. */}
                      <td className="tabular px-3 py-1.5">
                        {error.row > 0 ? error.row : 'Whole file'}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-xs">{error.column ?? '—'}</td>
                      <td className="px-3 py-1.5">{error.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {job.data.status === 'FAILED_VALIDATION' ? (
            <Alert tone="warning" title="Fix the file and check it again">
              Nothing was changed. Correct the rows above in your spreadsheet and upload it again.
            </Alert>
          ) : null}
          {IN_PROGRESS.has(job.data.status) && !commit.job ? (
            <Alert tone="info" title="Still running">
              <div className="flex flex-wrap items-center gap-3">
                <span>This import had not finished when it was loaded.</span>
                <Button
                  size="sm"
                  variant="outline"
                  loading={job.isFetching}
                  onClick={() => void job.refetch()}
                >
                  Refresh
                </Button>
              </div>
            </Alert>
          ) : null}
          {commit.job ? (
            <JobProgress job={commit.job} starting={commit.starting} onStartAgain={apply} />
          ) : null}
          {job.data.status === 'VALIDATED' && job.data.dryRun && allowed && !committing ? (
            <div className="flex flex-col gap-2 border-t pt-3">
              <FormAlert error={commit.startError} />
              {isApiError(commit.startError) && commit.startError.code === 'IMPORT_FILE_MISSING' ? (
                <Button
                  variant="outline"
                  className="w-fit"
                  onClick={() => onCheckAgain(job.data.entity)}
                >
                  Check the file again
                </Button>
              ) : (
                <Button className="w-fit" loading={commit.starting} onClick={apply}>
                  Apply {formatCount(job.data.totalRows, 'row')}
                </Button>
              )}
              <p className="text-xs text-muted-foreground">
                The server applies the file it checked, in the background: you can leave this page.
              </p>
            </div>
          ) : (
            <FormAlert error={commit.startError} />
          )}
          {job.data.status === 'COMPLETED' ? (
            <Alert tone="success" title="Applied">
              Finished {job.data.finishedAt ? formatDateTime(job.data.finishedAt) : ''}.{' '}
              <Link href="/system/audit-log" className="underline">
                See it in the audit log
              </Link>
              .
            </Alert>
          ) : null}
        </>
      )}
    </section>
  );
}

function JobsList({ onOpen }: { onOpen(id: string): void }) {
  const [page, setPage] = useState(1);
  const jobs = useQuery({
    queryKey: importKeys.jobs(page),
    queryFn: ({ signal }) => importApi.jobs(page, signal),
    ...cachePolicy.list,
  });
  const columns: DataTableColumn<ImportJobDto>[] = [
    {
      id: 'file',
      meta: { label: 'File', pinned: true, mobile: 'title' },
      header: 'File',
      cell: ({ row }) => (
        <button
          type="button"
          className="text-left font-medium hover:underline"
          onClick={() => onOpen(row.original.id)}
        >
          {row.original.fileName}
        </button>
      ),
    },
    {
      id: 'entity',
      meta: { label: 'Contains', mobile: 'detail' },
      header: 'Contains',
      cell: ({ row }) => ENTITY_LABELS[row.original.entity],
    },
    {
      id: 'status',
      meta: { label: 'Status', mobile: 'detail' },
      header: 'Status',
      cell: ({ row }) => <StatusBadge status={row.original.status} registry={IMPORT_STATUS} />,
    },
    {
      id: 'rows',
      meta: { label: 'Rows (errors)', align: 'right', mobile: 'detail' },
      header: 'Rows (errors)',
      cell: ({ row }) => (
        <span className="tabular">
          {formatNumber(row.original.totalRows)} ({formatNumber(row.original.errorRows)})
        </span>
      ),
    },
    {
      id: 'created',
      meta: { label: 'When', mobile: 'detail' },
      header: 'When',
      cell: ({ row }) => formatDateTime(row.original.createdAt),
    },
  ];
  return (
    <section aria-labelledby="jobs-heading" className="mt-6 flex flex-col gap-3">
      <h2 id="jobs-heading" className="flex items-center gap-2 font-semibold">
        <History aria-hidden className="size-4" />
        Recent imports
      </h2>
      <DataTable
        label="Recent imports"
        columns={columns}
        query={jobs}
        getRowId={(row) => row.id}
        onPageChange={setPage}
        preferenceKey="import-jobs"
        empty={
          <EmptyState
            title="No imports yet"
            description="Checked and applied files appear here, and stay for 90 days after they finish."
            compact
          />
        }
      />
    </section>
  );
}
