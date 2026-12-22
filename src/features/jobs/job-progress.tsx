'use client';

import { Activity, CircleCheck, Clock, RotateCcw } from 'lucide-react';
import type * as React from 'react';

import type { JobStatusDto } from '@shared/types/jobs';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { JOB_KIND_LABELS, isActiveJob, jobPercent, jobStateText, startAgainLabel } from './model';

interface JobProgressProps {
  job: JobStatusDto;
  /** What the job works on ("Products, every entry rewritten"), where the place does not already say. */
  subject?: string;
  /** Asks for the same work again (a new job, a new key), when the failure allows it. */
  onStartAgain?(): void;
  starting?: boolean;
  /** Hides the job once it has ended. */
  onDismiss?(): void;
  /** What the run did, in the kind's words: shown once it has ended. */
  children?: React.ReactNode;
}

/** A job where its work belongs: its state in the handoff's words, a bar while it counts. */
export function JobProgress({
  job,
  subject,
  onStartAgain,
  starting,
  onDismiss,
  children,
}: JobProgressProps) {
  return (
    <div role="group" aria-label={JOB_KIND_LABELS[job.kind] ?? job.kind}>
      <JobState
        job={job}
        subject={subject}
        onStartAgain={onStartAgain}
        starting={starting}
        onDismiss={onDismiss}
      >
        {children}
      </JobState>
    </div>
  );
}

function JobState({ job, subject, onStartAgain, starting, onDismiss, children }: JobProgressProps) {
  const again = startAgainLabel(job);
  const dismiss = onDismiss ? (
    <Button size="sm" variant="ghost" className="w-fit" onClick={onDismiss}>
      Dismiss
    </Button>
  ) : null;

  if (job.status === 'FAILED') {
    return (
      <Alert tone="danger" title={jobStateText(job)}>
        {subject ? <p className="text-xs">{subject}</p> : null}
        {children}
        <div className="mt-2 flex flex-wrap gap-2">
          {again && onStartAgain ? (
            <Button size="sm" variant="outline" loading={starting} onClick={onStartAgain}>
              {starting ? null : <RotateCcw aria-hidden />}
              {again}
            </Button>
          ) : null}
          {dismiss}
        </div>
      </Alert>
    );
  }

  const active = isActiveJob(job);
  const percent = job.status === 'RUNNING' ? jobPercent(job.progress) : null;
  // Static icons: a job at work is not a screen loading, and nothing spins for minutes on end.
  const Icon = job.status === 'QUEUED' ? Clock : job.status === 'RUNNING' ? Activity : CircleCheck;
  return (
    <div className="flex flex-col gap-2 rounded-md border bg-card p-3 text-sm">
      <div className="flex items-center gap-2">
        <Icon
          aria-hidden
          className={cn('size-4 shrink-0', active ? 'text-muted-foreground' : 'text-success')}
        />
        <p role="status" className="min-w-0 flex-1 font-medium">
          {jobStateText(job)}
        </p>
      </div>
      {subject ? <p className="text-xs text-muted-foreground">{subject}</p> : null}
      {percent !== null ? (
        <div
          role="progressbar"
          aria-label={`${JOB_KIND_LABELS[job.kind]} progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${percent}%` }}
          />
        </div>
      ) : null}
      {active ? null : (
        <>
          {children}
          {dismiss}
        </>
      )}
    </div>
  );
}
