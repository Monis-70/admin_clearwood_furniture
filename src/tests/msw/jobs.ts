import { act } from '@testing-library/react';
import { http } from 'msw';
import { afterEach, beforeEach, vi } from 'vitest';

import type { JobStatusDto } from '@shared/types/jobs';

import { JOB_POLL_MS } from '@/features/jobs/model';

import { API, guarded, ok } from './backend';
import { server } from './server';

export const QUEUED_AT = '2026-12-09T09:30:00.000Z';

export function jobStatus(
  overrides: Partial<JobStatusDto> & Pick<JobStatusDto, 'kind'>,
): JobStatusDto {
  return {
    id: 'ajb_1',
    status: 'QUEUED',
    options: {},
    progress: null,
    queuedAt: QUEUED_AT,
    startedAt: null,
    finishedAt: null,
    result: null,
    error: null,
    ...overrides,
  };
}

export interface JobStart {
  body: unknown;
  idempotencyKey: string | null;
  csrf: string | null;
}

/**
 * The job form as the API runs jobs: the n-th POST answers 202 with the first state of the n-th run
 * (the last run repeats), and each read of the job answers that run's next state (the last one
 * repeats). `answer` replaces a POST's answer.
 */
export function serveJobRuns(
  runs: readonly (readonly JobStatusDto[])[],
  answer?: (start: JobStart, count: number) => Response | undefined,
) {
  const starts: JobStart[] = [];
  let reads = 0;
  let run = runs[0]!;
  let step = 0;
  server.use(
    http.post(
      `${API}/admin/jobs`,
      guarded(
        async (_account, request) => {
          const start = {
            body: await request.clone().json(),
            idempotencyKey: request.headers.get('idempotency-key'),
            csrf: request.headers.get('x-csrf-token'),
          };
          starts.push(start);
          const replaced = answer?.(start, starts.length);
          if (replaced) return replaced;
          run = runs[Math.min(starts.length, runs.length) - 1]!;
          step = 0;
          return ok(run[0], 202);
        },
        { csrf: true },
      ),
    ),
    http.get(
      `${API}/admin/jobs/:id`,
      guarded(() => {
        reads += 1;
        step = Math.min(step + 1, run.length - 1);
        return ok(run[step]);
      }),
    ),
  );
  return { starts, reads: () => reads };
}

/** One job: each read answers its next state. */
export function serveJobRun(
  states: readonly JobStatusDto[],
  answer?: (start: JobStart, count: number) => Response | undefined,
) {
  return serveJobRuns([states], answer);
}

/** Polls run on a fake interval clock; everything else keeps real time. */
export function fakePolling(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

/** One poll interval passes: a queued or running job is read once more. */
export async function nextPoll(): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(JOB_POLL_MS);
  });
}
