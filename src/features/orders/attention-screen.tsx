'use client';

import { useQuery } from '@tanstack/react-query';
import { CircleCheck, RefreshCw } from 'lucide-react';
import Link from 'next/link';

import { OnHoldNotice } from '@/components/patterns/on-hold-notice';
import { PageHeader } from '@/components/patterns/page-header';
import {
  EmptyState,
  ErrorState,
  PermissionNotice,
  SectionLoader,
} from '@/components/patterns/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { paymentsRoutes } from '@/lib/api/routes/payments';
import { formatCount } from '@/lib/format/datetime';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { attentionApi, orderKeys } from './api';
import { ATTENTION_KIND, attentionEntries, attentionHref } from './attention';

export function AttentionScreen() {
  const { canCall } = usePermissions();
  if (!canCall(paymentsRoutes.attention))
    return <PermissionNotice area="the attention queue" all={['order.refund.read']} />;
  return <Attention />;
}

/**
 * The server's needs-attention queue, read-only: each entry's kind, the server's reason and a link
 * to its order. Nothing here acts on an entry ("Run reconciliation" waits for backend Phase 3).
 */
function Attention() {
  const queue = useQuery({
    queryKey: orderKeys.attention(),
    queryFn: ({ signal }) => attentionApi.get(signal),
    ...cachePolicy.list,
  });
  const entries = queue.data ? attentionEntries(queue.data) : [];
  return (
    <>
      <PageHeader
        title="Needs attention"
        description="Stock holds and refunds the server has flagged for a person, each with its reason. This list only reads: the server's reconciliation retries what it can, and acting on a refund waits until online payments are switched on."
        actions={
          <Button variant="outline" onClick={() => void queue.refetch()} loading={queue.isFetching}>
            <RefreshCw aria-hidden />
            Check again
          </Button>
        }
      />
      <OnHoldNotice domain="refunds" className="mb-4" />
      {queue.isPending ? (
        <SectionLoader label="Loading the attention queue…" />
      ) : queue.error ? (
        <ErrorState error={queue.error} onRetry={() => void queue.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={CircleCheck}
          title="Nothing needs attention"
          description="Stock a confirmed order never took off, sales without a stock movement and refunds a closed order still owes appear here."
        />
      ) : (
        <section aria-labelledby="attention-entries" className="flex flex-col gap-2">
          <h2 id="attention-entries" className="text-sm font-semibold">
            {formatCount(queue.data.total, 'entry', 'entries')}
          </h2>
          <ul aria-label="Entries" className="flex flex-col divide-y rounded-md border">
            {entries.map((entry) => (
              <li key={entry.key} className="flex flex-col gap-1 px-4 py-3 text-sm">
                <span className="flex flex-wrap items-center gap-2">
                  <Badge tone={ATTENTION_KIND[entry.kind].tone}>
                    {ATTENTION_KIND[entry.kind].label}
                  </Badge>
                  {entry.orderNumber ? (
                    <Link
                      href={attentionHref(entry.orderNumber)}
                      className="font-medium hover:underline"
                    >
                      Order {entry.orderNumber}
                    </Link>
                  ) : null}
                  <span className="text-muted-foreground">{entry.detail}</span>
                </span>
                <span>{entry.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
