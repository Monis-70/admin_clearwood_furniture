'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, RefreshCw, Workflow } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useState } from 'react';

import type { ReconciliationReportDto } from '@shared/types/order';

import { LazyConfirmDialog } from '@/components/patterns/lazy-confirm-dialog';
import { PageHeader } from '@/components/patterns/page-header';
import {
  EmptyState,
  ErrorState,
  PermissionNotice,
  SectionLoader,
} from '@/components/patterns/states';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ordersRoutes } from '@/lib/api/routes/orders';
import { paymentsRoutes } from '@/lib/api/routes/payments';
import { formatCount, formatDateTime } from '@/lib/format/datetime';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { attentionApi, orderKeys } from './api';
import {
  ATTENTION_GROUPS,
  ATTENTION_KIND,
  attentionEntries,
  attentionHref,
  nextStep,
  reportLines,
  type AttentionEntry,
} from './attention';

// A-020 (ADM-45): a super admin clears an account's sign-in blocks from its entry.
const ClearSignInBlocksButton = dynamic(
  () => import('../sign-in-blocks/sign-in-blocks').then((m) => m.ClearSignInBlocksButton),
  { ssr: false },
);

export function AttentionScreen() {
  const { canCall } = usePermissions();
  if (!canCall(paymentsRoutes.attention))
    return <PermissionNotice area="the attention queue" all={['order.refund.read']} />;
  return <Attention mayReconcile={canCall(ordersRoutes.reconcile)} />;
}

/**
 * The server's needs-attention queue (ADM-10), grouped as the API groups it: each entry's kind, the
 * server's reason, who settles it and a link to its order. "Run reconciliation" runs the worker's
 * sweep now and shows its report in words.
 */
function Attention({ mayReconcile }: { mayReconcile: boolean }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [lastRun, setLastRun] = useState<{ report: ReconciliationReportDto; at: Date } | null>(
    null,
  );
  const queue = useQuery({
    queryKey: orderKeys.attention(),
    queryFn: ({ signal }) => attentionApi.get(signal),
    ...cachePolicy.list,
  });
  const reconcile = useMutation({
    mutationFn: () => attentionApi.reconcile(),
    onSuccess: (report) => {
      setLastRun({ report, at: new Date() });
      // The sweep may have settled entries, orders and holds: everything orders-related reads again.
      void queryClient.invalidateQueries({ queryKey: orderKeys.all });
      void queryClient.invalidateQueries({ queryKey: ['dashboard', 'attention'] });
    },
  });
  const entries = queue.data ? attentionEntries(queue.data) : [];
  return (
    <>
      <PageHeader
        title="Needs attention"
        description="What the server has flagged for a person: refunds, partner payouts, stock, payment events and cash on delivery not recorded, each with its reason and its order."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => void queue.refetch()}
              loading={queue.isFetching}
            >
              <RefreshCw aria-hidden />
              Check again
            </Button>
            {mayReconcile ? (
              <Button onClick={() => setConfirming(true)} loading={reconcile.isPending}>
                <Workflow aria-hidden />
                Run reconciliation
              </Button>
            ) : null}
          </>
        }
      />
      {lastRun ? <ReconciliationReport report={lastRun.report} at={lastRun.at} /> : null}
      {queue.isPending ? (
        <SectionLoader label="Loading the attention queue…" />
      ) : queue.error ? (
        <ErrorState error={queue.error} onRetry={() => void queue.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={CircleCheck}
          title="Nothing needs attention"
          description="Refunds and payouts waiting for a decision, stock a confirmed order never took off, payment events that failed, cash on delivery nobody recorded and background updates that failed on every attempt appear here."
        />
      ) : (
        <div className="flex flex-col gap-6">
          <p className="text-sm text-muted-foreground">
            {formatCount(queue.data.total, 'entry', 'entries')} waiting for a person.
          </p>
          {ATTENTION_GROUPS.map(([group, heading]) => {
            const rows = entries.filter((e) => e.group === group);
            // af4f71f: a group's count is every entry; the API lists at most a page of them.
            const count = group === 'cod' ? undefined : queue.data.counts?.[group];
            return rows.length > 0 ? (
              <section
                key={group}
                aria-labelledby={`attention-${group}`}
                className="flex flex-col gap-2"
              >
                <h2 id={`attention-${group}`} className="text-sm font-semibold">
                  {heading} ({count?.total ?? rows.length})
                </h2>
                {count?.truncated ? (
                  <p className="text-xs text-muted-foreground">
                    {`Showing the ${TRUNCATED_ORDER[group] ?? 'newest'} ${rows.length} of ${count.total}.`}
                  </p>
                ) : null}
                <ul aria-label={heading} className="flex flex-col divide-y rounded-md border">
                  {rows.map((row) => (
                    <EntryRow key={row.key} entry={row} onChanged={() => void queue.refetch()} />
                  ))}
                </ul>
              </section>
            ) : null;
          })}
        </div>
      )}
      {confirming ? (
        <LazyConfirmDialog
          open
          onOpenChange={setConfirming}
          title="Run reconciliation now?"
          description="The server also runs this check on its own schedule. Running it now settles orders waiting for an online payment, closes checkouts that never finished, gives back stock that closed orders still hold and asks for the refund of money a closed order still holds. What is already settled stays as it is."
          confirmLabel="Run reconciliation"
          onConfirm={async () => {
            await reconcile.mutateAsync();
          }}
        />
      ) : null}
    </>
  );
}

/** Which entries a cut group lists first (af4f71f); the others list the newest. */
const TRUNCATED_ORDER: Partial<Record<string, string>> = {
  stock: 'oldest',
  oneTimeCodes: 'busiest',
};

function EntryRow({ entry, onChanged }: { entry: AttentionEntry; onChanged(): void }) {
  const kind = ATTENTION_KIND[entry.kind];
  const href = attentionHref(entry);
  const next = nextStep(entry);
  return (
    <li className="flex flex-col gap-1 px-4 py-3 text-sm">
      <span className="flex flex-wrap items-center gap-2">
        <Badge tone={kind.tone}>{kind.label}</Badge>
        {href ? (
          <Link href={href} className="font-medium hover:underline">
            {entry.account
              ? 'Open the account'
              : entry.orderNumber
                ? `Order ${entry.orderNumber}`
                : 'Open the order'}
          </Link>
        ) : null}
        <span className="text-muted-foreground">{entry.detail}</span>
      </span>
      <span>{entry.reason}</span>
      {next ? <span className="text-xs text-muted-foreground">{next}</span> : null}
      {entry.account ? (
        <ClearSignInBlocksButton
          realm={entry.account.realm}
          accountId={entry.account.id}
          onCleared={onChanged}
        />
      ) : null}
    </li>
  );
}

/** The last run's report, as the API sent it, in words. */
function ReconciliationReport({ report, at }: { report: ReconciliationReportDto; at: Date }) {
  const lines = reportLines(report);
  const forPerson = lines.some((line) => line.person);
  return (
    <Alert
      tone={forPerson ? 'warning' : 'success'}
      title={
        forPerson
          ? `Reconciliation ran at ${formatDateTime(at)}: some things need a person`
          : `Reconciliation ran at ${formatDateTime(at)}`
      }
      className="mb-4"
    >
      {lines.length === 0 ? (
        <p>Nothing needed doing.</p>
      ) : (
        <ul aria-label="What the run found" className="flex list-disc flex-col gap-1 pl-5">
          {lines.map((line) => (
            <li key={line.key}>
              <span className={line.person ? 'font-medium' : undefined}>{line.text}</span>
              {line.hint ? <span className="block text-muted-foreground">{line.hint}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </Alert>
  );
}
