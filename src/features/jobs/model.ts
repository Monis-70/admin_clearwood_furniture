import type { JobKind, JobStatus, Permission, SearchEntityType } from '@shared/enums';
import type { ImportJobDto } from '@shared/types/catalogAdmin';
import type { JobProgressDto, JobStatusDto } from '@shared/types/jobs';
import type { CollectionEvaluationDto } from '@shared/types/storefront';

import type { StatusRegistry } from '@/components/patterns/status-badge';
import { formatCount, formatNumber } from '@/lib/format/datetime';
import type { PermissionSet } from '@/lib/permissions/requirements';

import { IMPORT_PERMISSIONS } from '../catalog/import-export/model';
import { SEARCH_ENTITY_LABELS } from '../search/model';

/** How often a queued or running job is read again: every 2 s, never faster (handoff §5). */
export const JOB_POLL_MS = 2_000;

export const JOB_KIND_LABELS: Readonly<Record<JobKind, string>> = {
  'search.reindex': 'Search index rebuild',
  'catalog.import.commit': 'Import',
  'collections.evaluate-all': 'Automatic collections refresh',
  'retention.purge': 'Retention purge',
  // Backend Parts E and F (a588a8e, 9f294a1, 0d049ee, 4b371ae).
  'carts.cleanup': 'Cart clean-up',
  'media.renditions.backfill': 'New image sizes',
  'popularity.recompute': 'Popularity recompute',
  'orders.reconcile': 'Payment reconciliation',
};

/**
 * Who may see and start each kind: backend adminJobKinds.ts `required`, and for an import's commit
 * its `visibleTo` (every permission of some importable entity). It only hides what an admin cannot
 * use; the job service decides, and checks the import's own entity as well.
 */
const KIND_REQUIRES: Readonly<Record<JobKind, readonly (readonly Permission[])[]>> = {
  'search.reindex': [['catalog.product.update']],
  'catalog.import.commit': Object.values(IMPORT_PERMISSIONS),
  'collections.evaluate-all': [['catalog.collection.update']],
  'retention.purge': [['system.setting.update']],
  'carts.cleanup': [['order.customer.update']],
  'media.renditions.backfill': [['media.asset.update']],
  'popularity.recompute': [['catalog.product.update']],
  'orders.reconcile': [['order.order.update']],
};

export function mayRunKind(kind: JobKind, held: PermissionSet): boolean {
  return KIND_REQUIRES[kind].some((all) => all.every((code) => held.has(code)));
}

/** Every kind, from the map above (typed by `JobKind`, so a new kind must be added there). */
const KINDS = Object.keys(KIND_REQUIRES) as JobKind[];

/** The kinds the Background jobs list shows this admin (the API lists only these). */
export function heldJobKinds(held: PermissionSet): JobKind[] {
  return KINDS.filter((kind) => mayRunKind(kind, held));
}

export const JOB_STATUS: StatusRegistry<JobStatus> = {
  QUEUED: { label: 'Waiting to start', tone: 'neutral', description: 'Queued for the server.' },
  RUNNING: { label: 'Running', tone: 'info', description: 'The server is doing it now.' },
  SUCCEEDED: { label: 'Done', tone: 'success', description: 'It finished.' },
  FAILED: { label: 'Failed', tone: 'danger', description: 'It stopped; its message says why.' },
};

export const isActiveJob = (job: Pick<JobStatusDto, 'status'>): boolean =>
  job.status === 'QUEUED' || job.status === 'RUNNING';

interface KindWords {
  running: string;
  counted(processed: string, total: string): string;
  succeeded: string;
  /** The button that asks for the same work again after a failure. */
  again: string;
  againAfter(code: string): boolean;
}

/** A run the server gave up on (too long, or its worker stopped) can simply be asked for again. */
const RESTARTABLE: ReadonlySet<string> = new Set(['JOB_TIMED_OUT', 'JOB_WORKER_LOST']);

const GENERIC: KindWords = {
  running: 'Running',
  counted: (processed, total) => `Running: ${processed} of ${total}`,
  succeeded: 'Done',
  again: 'Start it again',
  againAfter: (code) => RESTARTABLE.has(code),
};

/** The handoff's words (§5); a rebuild keeps its own, and may always be run again. */
const WORDS: Readonly<Record<JobKind, KindWords>> = {
  'search.reindex': {
    running: 'Indexing',
    // c8ce192: the counts cover search entries of every type.
    counted: (processed, total) => `${processed} of ${total} search entries indexed`,
    succeeded: 'Search index rebuilt',
    again: 'Rebuild again',
    againAfter: () => true,
  },
  'catalog.import.commit': GENERIC,
  'collections.evaluate-all': GENERIC,
  'retention.purge': GENERIC,
  'carts.cleanup': GENERIC,
  'media.renditions.backfill': GENERIC,
  'popularity.recompute': GENERIC,
  // 4b371ae: RUNNING "Reconciling payments…".
  'orders.reconcile': { ...GENERIC, running: 'Reconciling payments…' },
};

const wordsFor = (kind: JobKind): KindWords => WORDS[kind] ?? GENERIC;

/** Where a job is, in words; a failure is the server's own sentence, word for word. */
export function jobStateText(job: JobStatusDto): string {
  const words = wordsFor(job.kind);
  switch (job.status) {
    case 'QUEUED':
      return 'Waiting to start';
    case 'RUNNING':
      // A rebuild of the brands, pages… counts nothing (UX-89): no "0 of 0".
      return job.progress?.total
        ? words.counted(formatNumber(job.progress.processed), formatNumber(job.progress.total))
        : words.running;
    case 'SUCCEEDED':
      return words.succeeded;
    default:
      return job.error?.message ?? 'Failed';
  }
}

/** The button a failed job offers (a new job, a new key), or null. */
export function startAgainLabel(job: JobStatusDto): string | null {
  if (job.status !== 'FAILED') return null;
  const words = wordsFor(job.kind);
  return words.againAfter(job.error?.code ?? '') ? words.again : null;
}

export function jobPercent(progress: JobProgressDto | null): number | null {
  if (!progress?.total) return null;
  return Math.min(100, Math.round((progress.processed / progress.total) * 100));
}

/* ------------------------------------------------------------- results */

/** A rebuild's counts (shared SearchReindexCountsDto): search entries of every type (G3). */
export interface ReindexCounts {
  total: number;
  processed: number;
  written: number;
  deleted?: number;
  failed: number;
}

/** shared SearchReindexResultDto: the counts, and the same counts per type of entry. */
export interface ReindexResult extends ReindexCounts {
  errors: string[];
  entities?: Partial<Record<SearchEntityType, ReindexCounts>>;
}

export interface EvaluateAllResult {
  evaluated: CollectionEvaluationDto[];
  failed: { collectionId: string; code: string; message: string }[];
}

/** backend retention.service PurgeRun. */
export interface PurgeResult {
  unfinished: boolean;
  deleted: number;
  /** Rows deleted per table, every table named. */
  tables: Record<string, number>;
  /** The tables that could not be purged, with why. */
  failed: Record<string, string>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function reindexResult(job: JobStatusDto): ReindexResult | null {
  const result = job.kind === 'search.reindex' ? job.result : null;
  return isRecord(result) && typeof result.processed === 'number'
    ? (result as unknown as ReindexResult)
    : null;
}

/** The entries a finished rebuild's own row says it removed (`SearchIndexJobDto.result`). */
export function reindexDeleted(result: unknown): number {
  return isRecord(result) && typeof result.deleted === 'number' ? result.deleted : 0;
}

/** An import's commit ends with the import itself (its counts and row errors). */
export function importResult(job: JobStatusDto): ImportJobDto | null {
  const result = job.kind === 'catalog.import.commit' ? job.result : null;
  return isRecord(result) && typeof result.id === 'string' && Array.isArray(result.errors)
    ? (result as unknown as ImportJobDto)
    : null;
}

export function evaluateAllResult(job: JobStatusDto): EvaluateAllResult | null {
  const result = job.kind === 'collections.evaluate-all' ? job.result : null;
  return isRecord(result) && Array.isArray(result.evaluated) && Array.isArray(result.failed)
    ? (result as unknown as EvaluateAllResult)
    : null;
}

export function purgeResult(job: JobStatusDto): PurgeResult | null {
  const result = job.kind === 'retention.purge' ? job.result : null;
  return isRecord(result) && typeof result.deleted === 'number' && isRecord(result.tables)
    ? (result as unknown as PurgeResult)
    : null;
}

export const PURGE_UNFINISHED = 'More expired records remain; the hourly purge continues.';

/** The purge's tables (backend retention.service PURGE_TARGETS) as people say them. */
const PURGE_TABLE_LABELS: Readonly<Record<string, string>> = {
  IdempotencyKey: 'Saved answers to repeated requests',
  RefreshToken: 'Expired sign-ins',
  OtpChallenge: 'One-time codes',
  VerificationToken: 'Verification links',
  LoginAttempt: 'Sign-in attempts',
  SearchQueryLog: 'Search log',
  ContentView: 'Page views',
  CartEvent: 'Cart events',
  WebhookEvent: 'Provider notifications',
  ProviderOperation: 'Provider calls',
  NotificationLog: 'Sent messages log',
  CheckoutSession: 'Checkout sessions',
  CodGuard: 'Cash-on-delivery checks',
  ImportJob: 'Imports',
  SearchIndexJob: 'Search index rebuilds',
  AdminJob: 'Background jobs',
  OutboxEvent: 'Background updates',
  RecentlyViewed: 'Recently viewed products',
  Wishlist: 'Wishlists',
  'ImportJob kept file': 'Kept import files',
};

/** A table the purge names; one this admin does not know yet reads as its words. */
export function purgeTableLabel(table: string): string {
  return (
    PURGE_TABLE_LABELS[table] ??
    table.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase())
  );
}

/** What a job was asked to do, from its options. */
export function jobSubject(job: JobStatusDto): string {
  switch (job.kind) {
    case 'search.reindex': {
      const type = job.options.entityType;
      const what =
        typeof type === 'string'
          ? (SEARCH_ENTITY_LABELS[type as SearchEntityType] ?? type)
          : 'Everything';
      return job.options.full === true ? `${what}, every entry rewritten` : what;
    }
    case 'catalog.import.commit':
      return importResult(job)?.fileName ?? 'A checked file';
    case 'collections.evaluate-all':
      return 'Every automatic collection';
    case 'retention.purge':
      return 'Records past their retention';
    default:
      return '';
  }
}

export function evaluateAllSentence(result: EvaluateAllResult): string {
  const added = result.evaluated.reduce((sum, row) => sum + row.added, 0);
  const removed = result.evaluated.reduce((sum, row) => sum + row.removed, 0);
  return `${formatCount(result.evaluated.length, 'collection')} refreshed: ${formatNumber(
    added,
  )} products added, ${formatNumber(removed)} removed`;
}

/**
 * What a rebuild did (G3, c8ce192): its counts cover search entries of every type, so a rebuild
 * of the brands says how many brand entries it indexed; what it removed and what failed follow
 * when there are any.
 */
export function reindexCount(
  counts: Pick<ReindexCounts, 'total' | 'processed' | 'deleted' | 'failed'>,
): string {
  const removed = counts.deleted ? `, ${formatNumber(counts.deleted)} removed` : '';
  const failed = counts.failed ? `, ${formatNumber(counts.failed)} failed` : '';
  return `${formatNumber(counts.processed)} of ${formatNumber(counts.total)} search entries indexed${removed}${failed}`;
}

/** The same counts per type of entry: "Brands: 9 of 9 · Products: 71 of 71" (c8ce192). */
export function reindexByType(result: ReindexResult): string | null {
  const types = Object.entries(result.entities ?? {}) as [SearchEntityType, ReindexCounts][];
  if (types.length === 0) return null;
  return types
    .map(
      ([type, counts]) =>
        `${SEARCH_ENTITY_LABELS[type] ?? type}: ${formatNumber(counts.processed)} of ${formatNumber(counts.total)}`,
    )
    .join(' · ');
}

/** What a run did, in one line (null while it runs, or when its result says nothing). */
export function jobOutcome(job: JobStatusDto): string | null {
  const reindex = reindexResult(job);
  if (reindex) return reindexCount(reindex);
  const imported = importResult(job);
  if (imported) {
    return `${formatCount(imported.successRows, 'row')} written${
      imported.errorRows ? `, ${formatCount(imported.errorRows, 'row')} refused` : ''
    }`;
  }
  const evaluated = evaluateAllResult(job);
  if (evaluated) return evaluateAllSentence(evaluated);
  const purged = purgeResult(job);
  if (purged) {
    return `${formatCount(purged.deleted, 'expired record')} deleted${
      purged.unfinished ? `. ${PURGE_UNFINISHED}` : ''
    }`;
  }
  return null;
}
