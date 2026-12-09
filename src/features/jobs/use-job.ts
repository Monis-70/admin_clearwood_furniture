'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useReducer } from 'react';

import type { JobKind } from '@shared/enums';
import type { AdminJobCreateInput } from '@shared/schemas/jobs';
import type { JobStatusDto } from '@shared/types/jobs';

import { isApiError } from '@/lib/api/errors';

import { jobKeys, jobsApi } from './api';
import { JOB_POLL_MS, isActiveJob } from './model';

export type JobOptions<K extends JobKind> = Extract<AdminJobCreateInput, { kind: K }>['options'];

/**
 * The job each screen's record started in this tab, by `kind:record`. Leaving a screen does not
 * stop its job; coming back finds it here first (L3).
 */
const started = new Map<string, string>();
/** Jobs whose end a screen has already acted on (refreshed what it changed, said so). */
const settled = new Set<string>();

export function resetJobsForTests(): void {
  started.clear();
  settled.clear();
}

export interface JobSlot<K extends JobKind> {
  kind: K;
  /** The record the work belongs to (an import's id); omitted when the kind is screen-wide. */
  record?: string;
  /** Picks this record's job among the kind's queued and running ones. */
  matches?(job: JobStatusDto): boolean;
  /** Whether this admin holds the kind: nothing is read otherwise. */
  enabled: boolean;
  /** Once per job, when one this screen follows has ended: refresh what it changed. */
  onEnd?(job: JobStatusDto): void;
}

/**
 * The job form (A-132, L3) for one place in a screen: starts the work with a new Idempotency-Key per
 * click, reads the job every 2 s while it is queued or running and stops when it ends. A 202 naming
 * work already under way is that job. After a reload the screen finds its job among the kind's
 * queued and running ones, by the record's options.
 */
export function useJob<K extends JobKind>(slot: JobSlot<K>) {
  const queryClient = useQueryClient();
  const slotKey = `${slot.kind}:${slot.record ?? ''}`;
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const known = started.get(slotKey) ?? null;

  const lookup = useQuery({
    queryKey: jobKeys.active(slot.kind),
    queryFn: ({ signal }) => jobsApi.active(slot.kind, signal),
    enabled: slot.enabled && known === null,
    staleTime: 0,
    gcTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const found =
    known === null && slot.enabled
      ? (lookup.data?.find((job) => slot.matches?.(job) ?? true) ?? null)
      : null;
  const id = known ?? found?.id ?? null;

  const job = useQuery({
    queryKey: jobKeys.job(id ?? ''),
    queryFn: ({ signal }) => jobsApi.get(id!, signal),
    enabled: id !== null,
    initialData: () => (found && found.id === id ? found : undefined),
    staleTime: JOB_POLL_MS / 2,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
    refetchInterval: (query) =>
      query.state.status !== 'error' && query.state.data && isActiveJob(query.state.data)
        ? JOB_POLL_MS
        : false,
  });
  const current = id !== null ? (job.data ?? null) : null;

  useEffect(() => {
    if (found && !started.has(slotKey)) started.set(slotKey, found.id);
  }, [found, slotKey]);

  // A job the API no longer has (purged with its retention) or no longer shows: forget it.
  const gone = isApiError(job.error) && (job.error.status === 404 || job.error.status === 403);
  useEffect(() => {
    if (gone && started.get(slotKey) === id) {
      started.delete(slotKey);
      rerender();
    }
  }, [gone, id, slotKey]);

  const ended = useEffectEvent((done: JobStatusDto) => slot.onEnd?.(done));
  useEffect(() => {
    if (!current || isActiveJob(current) || settled.has(current.id)) return;
    settled.add(current.id);
    ended(current);
  }, [current]);

  const start = useMutation({
    // Typed by `start` below; the mutation itself takes the kind's options as they are.
    mutationFn: (options: Record<string, unknown>) =>
      jobsApi.start({ kind: slot.kind, options } as AdminJobCreateInput, crypto.randomUUID()),
    onSuccess: (answered) => {
      started.set(slotKey, answered.id);
      queryClient.setQueryData(jobKeys.job(answered.id), answered);
      rerender();
    },
  });

  return {
    /** This place's job, as last read: null when it has none. */
    job: current,
    /** Still finding out whether it has one. */
    pending: id === null ? slot.enabled && lookup.isPending : job.isPending,
    start: (options: JobOptions<K>) => start.mutateAsync(options as Record<string, unknown>),
    starting: start.isPending,
    startError: start.error,
    /** Hides a job that has ended; the next start shows the new one. */
    dismiss() {
      if (current) {
        queryClient.setQueryData<JobStatusDto[]>(jobKeys.active(slot.kind), (jobs) =>
          jobs?.filter((candidate) => candidate.id !== current.id),
        );
      }
      started.delete(slotKey);
      start.reset();
      rerender();
    },
  };
}
