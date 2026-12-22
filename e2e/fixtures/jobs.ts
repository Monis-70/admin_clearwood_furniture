import type {
  ImportEntity,
  JobKind,
  Permission,
  SearchEntityType,
} from '../../src/contracts/shared/enums';
import { adminJobCreateSchema } from '../../src/contracts/shared/schemas/jobs';
import type { ImportJobDto } from '../../src/contracts/shared/types/catalogAdmin';
import type { JobStatusDto } from '../../src/contracts/shared/types/jobs';
import type {
  CollectionEvaluationDto,
  SearchIndexJobDto,
} from '../../src/contracts/shared/types/storefront';
import type { CollectionDetail } from '../../src/features/catalog/collections/api';
import { endpoints } from '../../src/lib/api/endpoints';
import type { FakeApi, FakeReply, ServeCall } from '../fake-api';

import { ago, notFound, paginate } from './kit';

/**
 * The job form (A-132): `POST /admin/jobs`, `GET /admin/jobs/{id}` and `GET /admin/jobs`, over the
 * catalog world's imports and collections and the system world's search rebuilds. The seeded jobs
 * hold still; a job started in a test moves one step on every read of it (queued, running, half
 * way, done), as the worker would between polls.
 */

/** backend import.service IMPORT_PERMISSIONS. */
const IMPORT_PERMISSIONS: Record<ImportEntity, Permission[]> = {
  PRODUCT: ['catalog.product.import'],
  VARIANT: ['catalog.product.import', 'catalog.variant.update'],
  CATEGORY: ['catalog.product.import', 'catalog.category.update'],
  ATTRIBUTE_VALUE: ['catalog.product.import', 'catalog.attribute.update'],
  PRICE_ADJUSTMENT: ['pricing.adjustment.create', 'pricing.adjustment.update'],
  INVENTORY: ['catalog.inventory.update'],
};

/** backend adminJobKinds.ts: `required`, and the import's `visibleTo` (some entity's grants). */
function mayRun(kind: JobKind, held: ReadonlySet<string>): boolean {
  const all = (codes: readonly string[]) => codes.every((code) => held.has(code));
  switch (kind) {
    case 'search.reindex':
      return held.has('catalog.product.update');
    case 'catalog.import.commit':
      return Object.values(IMPORT_PERMISSIONS).some(all);
    case 'collections.evaluate-all':
      return held.has('catalog.collection.update');
    case 'retention.purge':
      return held.has('system.setting.update');
    default:
      return false;
  }
}

const forbidden = (required: readonly string[]): FakeReply => ({
  status: 403,
  error: {
    code: 'FORBIDDEN',
    message: 'You do not have permission to perform this action',
    details: { required },
  },
});

const KIND_REQUIRED: Record<JobKind, string[]> = {
  'search.reindex': ['catalog.product.update'],
  'catalog.import.commit': ['catalog.product.import'],
  'collections.evaluate-all': ['catalog.collection.update'],
  'retention.purge': ['system.setting.update'],
  'carts.cleanup': ['order.customer.update'],
  'media.renditions.backfill': ['media.asset.update'],
  'popularity.recompute': ['catalog.product.update'],
  'orders.reconcile': ['order.order.update'],
};

const seconds = (iso: string, by: number) => new Date(Date.parse(iso) + by * 1_000).toISOString();

/** A rebuild's job, from its own row (the same id: backend searchAdmin.service toJobDto). */
function rebuildJob(row: SearchIndexJobDto): JobStatusDto {
  const queuedAt = row.queuedAt ?? row.startedAt ?? ago(0);
  const status =
    row.status === 'PENDING'
      ? 'QUEUED'
      : row.status === 'COMPLETED'
        ? 'SUCCEEDED'
        : (row.status as JobStatusDto['status']);
  return {
    id: row.id,
    kind: 'search.reindex',
    status,
    options: { ...(row.entityType ? { entityType: row.entityType } : {}), full: row.isFull },
    // backend reindexAll reports progress for products only.
    progress:
      row.status === 'PENDING' || row.total === 0
        ? null
        : { processed: row.processed, total: row.total },
    queuedAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    result:
      status === 'SUCCEEDED' || status === 'FAILED'
        ? (row.result ?? {
            total: row.total,
            processed: row.processed,
            written: row.processed - row.failed,
            deleted: 0,
            failed: row.failed,
            errors: row.errors,
            entities: {
              [row.entityType ?? 'PRODUCT']: {
                total: row.total,
                processed: row.processed,
                written: row.processed - row.failed,
                deleted: 0,
                failed: row.failed,
              },
            },
          })
        : null,
    error: status === 'FAILED' ? (row.error ?? null) : null,
  };
}

/** An import's commit as a job: every import applied since the job runner exists (15 days). */
function commitJob(row: ImportJobDto): JobStatusDto | null {
  if (row.dryRun || !['IMPORTING', 'COMPLETED', 'FAILED'].includes(row.status)) return null;
  if (Date.parse(row.createdAt) < Date.parse(ago(15))) return null;
  const queuedAt = row.startedAt ?? row.createdAt;
  const running = row.status === 'IMPORTING';
  const lost = row.status === 'FAILED';
  return {
    id: `ajb_${row.id.slice(4)}c`,
    kind: 'catalog.import.commit',
    status: running ? 'RUNNING' : lost ? 'FAILED' : 'SUCCEEDED',
    options: { importJobId: row.id },
    progress: { processed: row.processedRows, total: row.totalRows },
    queuedAt,
    startedAt: seconds(queuedAt, 2),
    finishedAt: row.finishedAt,
    result: running || lost ? null : row,
    error: lost
      ? {
          code: 'JOB_WORKER_LOST',
          message:
            'The worker running this job stopped 3 times, so it was given up. Start it again.',
        }
      : null,
  };
}

function evaluation(collection: CollectionDetail, at: string): CollectionEvaluationDto {
  const count = collection.evaluatedCount ?? 0;
  return {
    collectionId: collection.id,
    slug: collection.slug,
    matched: count,
    added: count % 3,
    removed: count % 2,
    kept: count - (count % 3),
    evaluatedAt: at,
  };
}

const PURGE_TABLES = [
  'IdempotencyKey',
  'RefreshToken',
  'OtpChallenge',
  'VerificationToken',
  'LoginAttempt',
  'SearchQueryLog',
  'ContentView',
  'CartEvent',
  'WebhookEvent',
  'ProviderOperation',
  'NotificationLog',
  'CheckoutSession',
  'CodGuard',
  'ImportJob',
  'SearchIndexJob',
  'AdminJob',
  'OutboxEvent',
  'RecentlyViewed',
  'Wishlist',
  'ImportJob kept file',
];

function purgeRun(deleted: Record<string, number>, failed: Record<string, string> = {}) {
  const tables = Object.fromEntries(PURGE_TABLES.map((table) => [table, deleted[table] ?? 0]));
  return {
    unfinished: false,
    deleted: Object.values(tables).reduce((sum, count) => sum + count, 0),
    tables,
    failed,
  };
}

/** The seeded jobs, newest first. */
function seedJobs(sources: JobSources): JobStatusDto[] {
  const automatic = sources.collections.filter(
    (collection) => collection.type === 'AUTOMATIC' && !collection.deletedAt,
  );
  const refreshedAt = ago(3, 2);
  const purgedAt = ago(0, 2, 10);
  const failedPurgeAt = ago(5, 1);
  const jobs: JobStatusDto[] = [
    ...sources.rebuilds.map(rebuildJob),
    ...sources.imports.flatMap((row) => commitJob(row) ?? []),
    {
      id: 'ajb_r31',
      kind: 'collections.evaluate-all',
      status: 'SUCCEEDED',
      options: {},
      progress: { processed: automatic.length, total: automatic.length },
      queuedAt: refreshedAt,
      startedAt: seconds(refreshedAt, 3),
      finishedAt: seconds(refreshedAt, 41),
      result: {
        evaluated: automatic.map((collection) => evaluation(collection, seconds(refreshedAt, 40))),
        failed: [],
      },
      error: null,
    },
    {
      id: 'ajb_p12',
      kind: 'retention.purge',
      status: 'SUCCEEDED',
      options: {},
      progress: null,
      queuedAt: purgedAt,
      startedAt: seconds(purgedAt, 4),
      finishedAt: seconds(purgedAt, 19),
      result: purgeRun({
        IdempotencyKey: 812,
        LoginAttempt: 240,
        SearchQueryLog: 190,
        CartEvent: 42,
        'ImportJob kept file': 3,
      }),
      error: null,
    },
    {
      id: 'ajb_p09',
      kind: 'retention.purge',
      status: 'FAILED',
      options: {},
      progress: null,
      queuedAt: failedPurgeAt,
      startedAt: seconds(failedPurgeAt, 3),
      finishedAt: seconds(failedPurgeAt, 33),
      result: purgeRun(
        { IdempotencyKey: 655, LoginAttempt: 198 },
        { SearchQueryLog: 'Lock wait timeout exceeded; try restarting transaction' },
      ),
      error: {
        code: 'RETENTION_PURGE_INCOMPLETE',
        message: `1 of ${PURGE_TABLES.length} tables could not be purged; the result names them. The hourly purge tries them again.`,
      },
    },
  ];
  return jobs.sort((a, b) => b.queuedAt.localeCompare(a.queuedAt));
}

export interface JobSources {
  imports: ImportJobDto[];
  collections: CollectionDetail[];
  rebuilds: SearchIndexJobDto[];
  /** What a rebuild of each kind writes (the system world's counts). */
  searchCounts: Readonly<Record<SearchEntityType, number>>;
}

const SORTS = ['queuedAt', 'startedAt', 'finishedAt'] as const;

export function registerJobs(api: FakeApi, sources: JobSources): void {
  const jobs = seedJobs(sources);
  /** Jobs started in this test: they move on as they are read. */
  const live = new Set<string>();
  /** What a started job counts to, reported once it runs. */
  const totals = new Map<string, number | null>();
  /** What a started rebuild writes (every kind, products included). */
  const writes = new Map<string, number>();
  let next = 1;

  const held = (call: ServeCall) => new Set(call.account.permissions);
  const find = (id: string) => jobs.find((job) => job.id === id);

  /** One step of a job the worker runs: what the next read sees. */
  function advance(job: JobStatusDto): void {
    const total = totals.get(job.id) ?? null;
    if (job.status === 'QUEUED') {
      job.status = 'RUNNING';
      job.startedAt = ago(0);
      job.progress = total === null ? null : { processed: 0, total };
    } else if (job.status === 'RUNNING' && total !== null && job.progress!.processed < total / 2) {
      job.progress = { processed: Math.ceil(total / 2), total };
    } else if (job.status === 'RUNNING') {
      job.status = 'SUCCEEDED';
      job.finishedAt = ago(0);
      job.progress = total === null ? null : { processed: total, total };
      job.result = finish(job);
      live.delete(job.id);
    }
    sync(job);
  }

  /** What a finished job produced, and what it changed in the other worlds. */
  function finish(job: JobStatusDto): unknown {
    switch (job.kind) {
      case 'search.reindex': {
        const total = job.progress?.total ?? 0;
        const counts = {
          total,
          processed: total,
          written: writes.get(job.id) ?? total,
          deleted: 0,
          failed: 0,
        };
        const only = (job.options as { entityType?: SearchEntityType }).entityType;
        // G3 (c8ce192): the same counts per type of entry.
        const types = only ? [only] : (Object.keys(sources.searchCounts) as SearchEntityType[]);
        const entities = Object.fromEntries(
          types.map((type) => {
            const each = sources.searchCounts[type];
            return [type, { total: each, processed: each, written: each, deleted: 0, failed: 0 }];
          }),
        );
        return { ...counts, errors: [], entities };
      }
      case 'catalog.import.commit': {
        const row = sources.imports.find((candidate) => candidate.id === job.options.importJobId);
        if (!row) return null;
        Object.assign(row, {
          status: 'COMPLETED',
          dryRun: false,
          processedRows: row.totalRows,
          successRows: row.totalRows - row.errorRows,
          finishedAt: ago(0),
        });
        return row;
      }
      case 'collections.evaluate-all': {
        const automatic = sources.collections.filter((c) => c.type === 'AUTOMATIC' && !c.deletedAt);
        return { evaluated: automatic.map((c) => evaluation(c, ago(0))), failed: [] };
      }
      case 'retention.purge':
        return purgeRun({ IdempotencyKey: 37, LoginAttempt: 12 });
      default:
        return null;
    }
  }

  /** A rebuild's own row and an import follow their job (they share its progress). */
  function sync(job: JobStatusDto): void {
    if (job.kind === 'search.reindex') {
      const row = sources.rebuilds.find((candidate) => candidate.id === job.id);
      if (!row) return;
      Object.assign(row, {
        status:
          job.status === 'QUEUED'
            ? 'PENDING'
            : job.status === 'SUCCEEDED'
              ? 'COMPLETED'
              : job.status,
        processed: job.progress?.processed ?? 0,
        total: job.progress?.total ?? 0,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        progress: job.progress,
        result: job.result,
      });
    }
    if (job.kind === 'catalog.import.commit' && job.status === 'RUNNING') {
      const row = sources.imports.find((candidate) => candidate.id === job.options.importJobId);
      if (row && row.status === 'VALIDATED') {
        Object.assign(row, { status: 'IMPORTING', dryRun: false, startedAt: ago(0) });
      }
      if (row && job.progress) row.processedRows = job.progress.processed;
    }
  }

  api.serve(endpoints.jobs.list, (call) => {
    const mine = held(call);
    const kinds = (Object.keys(KIND_REQUIRED) as JobKind[]).filter((kind) => mayRun(kind, mine));
    const kind = call.url.searchParams.get('kind');
    if (kinds.length === 0) return forbidden([...new Set(Object.values(KIND_REQUIRED).flat())]);
    if (kind && !kinds.includes(kind as JobKind))
      return forbidden(KIND_REQUIRED[kind as JobKind] ?? []);
    const sort =
      SORTS.find((candidate) => candidate === call.url.searchParams.get('sort')) ?? 'queuedAt';
    const asc = call.url.searchParams.get('order') === 'asc';
    const rows = jobs
      .filter((job) => kinds.includes(job.kind))
      .sort((a, b) => {
        const order = (a[sort] ?? '').localeCompare(b[sort] ?? '');
        return asc ? order : -order;
      });
    return paginate(rows, call, {
      filters: {
        kind: (job, value) => job.kind === value,
        status: (job, value) => job.status === value,
      },
      defaultLimit: 20,
    });
  });

  api.serve(endpoints.jobs.get, (call) => {
    const job = find(call.params.id ?? '');
    if (!job) return notFound('Job');
    if (!mayRun(job.kind, held(call))) return forbidden(KIND_REQUIRED[job.kind]);
    const answer = structuredClone(job);
    if (live.has(job.id)) advance(job);
    return { data: answer };
  });

  api.serve(endpoints.jobs.start, (call) => {
    const parsed = adminJobCreateSchema.safeParse(call.body);
    if (!parsed.success) {
      return {
        status: 422,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: parsed.error.issues.map((issue) => ({
            location: 'body',
            path: issue.path.join('.'),
            code: issue.code,
            message: issue.message,
          })),
        },
      };
    }
    const { kind, options } = parsed.data;
    const mine = held(call);
    if (!mayRun(kind, mine)) return forbidden(KIND_REQUIRED[kind]);
    const same = JSON.stringify(options);
    const running = jobs.find(
      (job) =>
        job.kind === kind &&
        (job.status === 'QUEUED' || job.status === 'RUNNING') &&
        JSON.stringify(job.options) === same,
    );
    if (running) return { status: 202, data: structuredClone(running) };

    let total: number | null = null;
    let written: number | null = null;
    if (kind === 'catalog.import.commit') {
      const row = sources.imports.find((candidate) => candidate.id === options.importJobId);
      if (!row) return notFound('Import job');
      const required = IMPORT_PERMISSIONS[row.entity];
      if (!required.every((code) => mine.has(code))) return forbidden(required);
      if (row.status !== 'VALIDATED' && row.status !== 'COMPLETED') {
        return {
          status: 409,
          error: {
            code: 'IMPORT_NOT_VALIDATED',
            message: 'Only a job that passed validation can be committed',
            details: { id: row.id, status: row.status, fileName: row.fileName },
          },
        };
      }
      total = row.totalRows;
    } else if (kind === 'search.reindex') {
      // G3 (c8ce192): entries of every type are counted as they go, and each is written.
      const only = typeof options.entityType === 'string' ? options.entityType : null;
      const counts = sources.searchCounts;
      total =
        only === null
          ? Object.values(counts).reduce((sum, count) => sum + count, 0)
          : (counts[only as SearchEntityType] ?? 0);
      written = total;
    } else if (kind === 'collections.evaluate-all') {
      total = sources.collections.filter((c) => c.type === 'AUTOMATIC' && !c.deletedAt).length;
    }

    const id = `ajb_t${next++}`;
    const job: JobStatusDto = {
      id,
      kind,
      status: 'QUEUED',
      options,
      progress: null,
      queuedAt: ago(0),
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
    };
    jobs.unshift(job);
    live.add(id);
    totals.set(id, total);
    if (written !== null) writes.set(id, written);
    if (kind === 'search.reindex') {
      const entityType = typeof options.entityType === 'string' ? options.entityType : null;
      sources.rebuilds.unshift({
        id,
        status: 'PENDING',
        entityType,
        isFull: options.full === true,
        total: 0,
        processed: 0,
        failed: 0,
        startedAt: null,
        finishedAt: null,
        errors: [],
        kind: 'search.reindex',
        queuedAt: job.queuedAt,
        progress: null,
        result: null,
        error: null,
      });
    }
    // A test's job moves on as it is read, as the worker would between polls.
    return { status: 202, data: structuredClone(job) };
  });
}
