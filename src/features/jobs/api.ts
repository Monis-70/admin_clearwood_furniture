import type { JobKind, JobStatus } from '@shared/enums';
import type { AdminJobCreateInput } from '@shared/schemas/jobs';
import type { JobStatusDto } from '@shared/types/jobs';

import { apiPage, apiRequest, type Page } from '@/lib/api/client';
import { registerErrorRules } from '@/lib/api/error-messages';
import { jobsRoutes } from '@/lib/api/routes/jobs';

// Every job is started and read through this module, so the job form's refusals have words here.
registerErrorRules({
  // Word for word: "That job is being queued right now. Try again." (also when none is sent).
  JOB_QUEUE_CONFLICT: {
    title: 'Try again',
    useServerMessage: true,
    message: 'That job is being queued right now. Try again.',
    retryable: true,
    action: 'retry',
    tone: 'warning',
  },
  // "The validated file is no longer kept. Validate it again, then commit it."
  IMPORT_FILE_MISSING: {
    title: 'Check the file again',
    useServerMessage: true,
    action: 'fix-input',
    tone: 'warning',
  },
});

export interface JobListQuery {
  page: number;
  limit: number;
  kind?: JobKind;
  status?: JobStatus;
  sort?: 'queuedAt' | 'startedAt' | 'finishedAt';
  order?: 'asc' | 'desc';
}

export const jobKeys = {
  all: ['jobs'] as const,
  job: (id: string) => [...jobKeys.all, 'job', id] as const,
  active: (kind: JobKind) => [...jobKeys.all, 'active', kind] as const,
  list: (query: JobListQuery) => [...jobKeys.all, 'list', query] as const,
};

/** One page is plenty: the API keeps one queued or running job per kind and options. */
const ACTIVE_PAGE = 100;

export const jobsApi = {
  /** One click, one job: `idempotencyKey` is new for every click (L3). */
  async start(input: AdminJobCreateInput, idempotencyKey: string) {
    return (await apiRequest(jobsRoutes.start, { body: input, idempotencyKey }))
      .data as JobStatusDto;
  },
  async get(id: string, signal?: AbortSignal) {
    return (await apiRequest(jobsRoutes.get, { params: { id }, signal })).data as JobStatusDto;
  },
  list(query: JobListQuery, signal?: AbortSignal): Promise<Page<JobStatusDto>> {
    return apiPage<JobStatusDto>(jobsRoutes.list, { query: { ...query }, signal });
  },
  /** The kind's jobs still queued or running, for a screen finding its own after a reload. */
  async active(kind: JobKind, signal?: AbortSignal): Promise<JobStatusDto[]> {
    const pages = await Promise.all(
      (['RUNNING', 'QUEUED'] as const).map((status) =>
        jobsApi.list({ page: 1, limit: ACTIVE_PAGE, kind, status }, signal),
      ),
    );
    return pages.flatMap((page) => page.items);
  },
};
