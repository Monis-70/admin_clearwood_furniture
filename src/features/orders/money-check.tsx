'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';

import type { AdminOrderDetailDto, LedgerCheckDto } from '@shared/types/order';

import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatNumber } from '@/lib/format/datetime';
import { cachePolicy } from '@/lib/query/policies';

import { formatRupees } from '../catalog/model';

import { orderKeys, ordersApi } from './api';
import { describeCheck, type CheckUnit } from './money-check-copy';

type Check = LedgerCheckDto['checks'][number];

/** Rupees for money checks; a plain number for counts and for checks the admin does not know. */
const figure = (value: number, unit: CheckUnit | null) =>
  unit === 'money' ? formatRupees(value) : formatNumber(value);

/** The server's money check of one order in plain words: failed checks first, each with what to do. */
export function MoneyCheck({ order }: { order: AdminOrderDetailDto }) {
  const check = useQuery({
    queryKey: orderKeys.ledger(order.id),
    queryFn: ({ signal }) => ordersApi.ledgerCheck(order.id, signal),
    initialData: order.integrity,
    ...cachePolicy.diagnostic,
  });
  const data = check.data ?? order.integrity;
  const failed = data.checks.filter((c) => !c.ok);
  const passed = data.checks.filter((c) => c.ok);
  return (
    <section aria-label="Money check" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          The server compares the order&apos;s totals with its payments, refunds, stock, parcels and
          documents. The admin only puts its answer in words.
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void check.refetch()}
          loading={check.isFetching}
        >
          <RefreshCw aria-hidden />
          Check again
        </Button>
      </div>
      <Alert
        tone={data.ok ? 'success' : 'danger'}
        title={data.ok ? 'Everything adds up' : 'Something does not add up'}
      >
        {data.ok
          ? `All ${formatNumber(data.checks.length)} checks pass.`
          : `${formatNumber(failed.length)} of ${formatNumber(data.checks.length)} checks fail. Each one says what to do.`}
      </Alert>
      {failed.length > 0 ? (
        <ul
          aria-label="Checks that fail"
          className="flex flex-col divide-y rounded-md border text-sm"
        >
          {failed.map((c) => (
            <CheckRow key={c.name} check={c} />
          ))}
        </ul>
      ) : null}
      {passed.length > 0 ? (
        // Passing checks need no figures: a limit ("no more refunded than paid") would read
        // "expected ₹2,13,192, found ₹0" as if it failed.
        <details className="rounded-md border text-sm">
          <summary className="cursor-pointer px-4 py-2 font-medium">
            {failed.length > 0
              ? `The other ${formatNumber(passed.length)} checks pass`
              : `Show the ${formatNumber(passed.length)} checks`}
          </summary>
          <ul aria-label="Checks that pass" className="flex flex-col divide-y border-t">
            {passed.map((c) => (
              <PassRow key={c.name} check={c} />
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function PassRow({ check }: { check: Check }) {
  const copy = describeCheck(check.name);
  return (
    <li className="flex flex-col gap-1 px-4 py-2">
      <span className="flex flex-wrap items-center gap-2">
        <Badge tone="success">Passes</Badge>
        <span className={copy.known ? '' : 'font-mono text-xs'}>{copy.label}</span>
      </span>
      {copy.known ? null : <span className="text-muted-foreground">{check.message}</span>}
    </li>
  );
}

function CheckRow({ check }: { check: Check }) {
  const copy = describeCheck(check.name);
  const unit = copy.known ? copy.unit : null;
  return (
    <li className="flex flex-col gap-1 px-4 py-2">
      <span className="flex flex-wrap items-center gap-2">
        <Badge tone="danger">Fails</Badge>
        <span className={copy.known ? 'font-medium' : 'font-mono text-xs'}>{copy.label}</span>
      </span>
      {copy.known ? null : <span className="text-muted-foreground">{check.message}</span>}
      <span className="tabular text-muted-foreground">
        Expected {figure(check.expected, unit)}, found {figure(check.actual, unit)}
      </span>
      {copy.known ? (
        <span>
          <span className="font-medium">What to do: </span>
          {copy.todo}
        </span>
      ) : null}
    </li>
  );
}
