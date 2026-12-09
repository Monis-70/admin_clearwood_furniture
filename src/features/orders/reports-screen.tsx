'use client';

import { useMutation } from '@tanstack/react-query';
import { FileSpreadsheet } from 'lucide-react';
import { useState } from 'react';

import type { Permission } from '@shared/enums';

import { FormAlert } from '@/components/patterns/form/form-alert';
import type { OnHoldDomain } from '@/components/patterns/on-hold-notice';
import { PageHeader } from '@/components/patterns/page-header';
import { PermissionNotice } from '@/components/patterns/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/surface';
import { isApiError } from '@/lib/api/errors';
import { ordersRoutes } from '@/lib/api/routes/orders';
import { formatNumber, istDateString } from '@/lib/format/datetime';
import { useSession } from '@/lib/auth/session';
import { usePermissions } from '@/lib/permissions/use-permissions';

import { formatRupees } from '../catalog/model';

import { ordersApi, saveDownload } from './api';

/**
 * Report kinds and the permission the API checks for each (report.routes REPORT_PERMISSIONS).
 * Kinds of an on-hold domain are not offered (docs/ADMIN_API_COVERAGE.md, /reports): they stay
 * listed so switching the domain on is a one-line change.
 */
const REPORTS: {
  kind: string;
  label: string;
  description: string;
  permission: Permission;
  onHold?: OnHoldDomain;
}[] = [
  {
    kind: 'SALES_SUMMARY',
    label: 'Sales summary',
    description: 'Orders, revenue, discounts and delivery charges by day.',
    permission: 'order.order.export',
  },
  {
    kind: 'GST_HSN_SUMMARY',
    label: 'GST by HSN code',
    description: 'Taxable value and CGST/SGST/IGST per HSN code, for returns.',
    permission: 'order.order.export',
  },
  {
    kind: 'TOP_PRODUCTS',
    label: 'Top products',
    description: 'Best sellers by units and revenue.',
    permission: 'order.order.export',
  },
  {
    kind: 'INVENTORY_MOVEMENT',
    label: 'Inventory movement',
    description: 'Stock received, sold, adjusted and reserved.',
    permission: 'catalog.inventory.read',
  },
  {
    kind: 'REFUND_SUMMARY',
    label: 'Refunds',
    description: 'Refund requests and amounts.',
    permission: 'order.refund.read',
    onHold: 'refunds',
  },
  {
    kind: 'SPLIT_PAYOUT',
    label: 'Payout split',
    description: 'Online payment payouts to each account.',
    permission: 'payment.split.read',
    onHold: 'payments',
  },
];

const today = () => istDateString();
const monthAgo = () => istDateString(Date.now() - 30 * 86_400_000);
const DAY = 86_400_000;
/** The cap's sentence (backend c2737cd: 366 calendar days at most), also for the API's own 422. */
const REPORT_CAP = 'A report may cover at most 366 days.';

/** The API refused the range as longer than its cap (its 422 issue on `to`). */
function cappedByServer(error: unknown): boolean {
  return (
    isApiError(error) &&
    error.status === 422 &&
    Array.isArray(error.details) &&
    error.details.some(
      (issue: { path?: unknown; code?: unknown }) =>
        issue?.path === 'to' && issue?.code === 'custom',
    )
  );
}

/** The totals each report kind returns (backend report.service), in words. */
const TOTAL_LABELS: Readonly<Record<string, string>> = {
  orders: 'Orders',
  subtotalPaise: 'Subtotal',
  discountPaise: 'Discounts',
  shippingPaise: 'Delivery charges',
  taxPaise: 'GST',
  grandTotalPaise: 'Grand total',
  paidPaise: 'Paid',
  refundedPaise: 'Refunded',
  netReceivedPaise: 'Received after refunds',
  hsnCodes: 'HSN codes',
  lineItems: 'Order lines',
  qty: 'Units',
  taxablePaise: 'Taxable value',
  cgstPaise: 'CGST',
  sgstPaise: 'SGST',
  igstPaise: 'IGST',
  products: 'Products',
  revenuePaise: 'Revenue',
  movements: 'Stock movements',
  inwardUnits: 'Units in',
  outwardUnits: 'Units out',
  netUnits: 'Net change in units',
  refunds: 'Refunds',
  processedRefunds: 'Refunds paid out',
  requestedPaise: 'Amount requested',
  processedPaise: 'Amount paid out',
  transfers: 'Transfers',
  reversals: 'Reversals',
  transferredPaise: 'Transferred',
  reversedFromRowsPaise: 'Reversed',
  reversedFromCountersPaise: 'Reversed (counters)',
  netPayoutPaise: 'Net payout',
};

/** A total the list above does not know yet, still in words: "grossPaise" reads "Gross". */
function totalLabel(key: string): string {
  const known = TOTAL_LABELS[key];
  if (known) return known;
  const words = key
    .replace(/Paise$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function ReportsScreen() {
  const { canCall } = usePermissions();
  const { permissions } = useSession();
  const available = REPORTS.filter((r) => !r.onHold && permissions.has(r.permission));
  const [kind, setKind] = useState(available[0]?.kind ?? '');
  const [from, setFrom] = useState(monthAgo());
  const [to, setTo] = useState(today());
  const [problem, setProblem] = useState<string | null>(null);
  const range = () => {
    setProblem(null);
    if (!from || !to) return (setProblem('Choose both dates.'), null);
    if (from > to) return (setProblem('"From" must not be after "To".'), null);
    // 366 calendar days at most: `to` is the last day, so 365 days lie between the two.
    if (Date.parse(to) - Date.parse(from) > 365 * DAY) return (setProblem(REPORT_CAP), null);
    // L5: the days as picked (`YYYY-MM-DD`); `to` is the last day wanted, which the API keeps
    // whole in India time (a financial year is 2026-04-01 to 2027-03-31). Never a day added.
    return { kind, from, to };
  };
  const csv = useMutation({
    mutationFn: async (query: { kind: string; from: string; to: string }) =>
      saveDownload(ordersApi.reportCsv(query), `${query.kind}_${from}_${to}.csv`),
  });
  const totals = useMutation({ mutationFn: ordersApi.reportTotals });

  if (!canCall(ordersRoutes.report) || available.length === 0)
    return (
      <PermissionNotice area="reports" any={['order.order.export', 'catalog.inventory.read']} />
    );
  const chosen = REPORTS.find((r) => r.kind === kind);

  return (
    <>
      <PageHeader
        title="Reports"
        description="Download sales, GST and stock figures as CSV for a period of up to a year."
      />
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileSpreadsheet aria-hidden className="size-4" />
            Choose a report
          </CardTitle>
          <CardDescription>{chosen?.description}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {(() => {
            const refused = csv.error ?? totals.error;
            const capped = cappedByServer(refused);
            return (
              <FormAlert
                error={capped ? null : refused}
                messages={problem ? [problem] : capped ? [REPORT_CAP] : []}
              />
            );
          })()}
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="report-kind">Report</Label>
              <NativeSelect
                id="report-kind"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value);
                  totals.reset();
                }}
              >
                {available.map((r) => (
                  <option key={r.kind} value={r.kind}>
                    {r.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="report-from">From</Label>
              <Input
                id="report-from"
                type="date"
                value={from}
                max={to}
                onChange={(e) => setFrom(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="report-to">To</Label>
              <Input
                id="report-to"
                type="date"
                value={to}
                min={from}
                onChange={(e) => setTo(e.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              loading={csv.isPending}
              onClick={() => {
                const q = range();
                if (q) csv.mutate(q);
              }}
            >
              Download CSV
            </Button>
            <Button
              variant="outline"
              loading={totals.isPending}
              onClick={() => {
                const q = range();
                if (q) totals.mutate(q);
              }}
            >
              Show totals
            </Button>
          </div>
          {totals.data ? (
            <dl
              className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[14rem_1fr]"
              aria-label="Report totals"
            >
              <dt className="text-muted-foreground">Rows</dt>
              <dd className="tabular">{formatNumber(totals.data.rowCount)}</dd>
              {Object.entries(totals.data.totals).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{totalLabel(k)}</dt>
                  <dd className="tabular">
                    {/Paise$/.test(k) ? formatRupees(v) : formatNumber(v)}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </CardContent>
      </Card>
    </>
  );
}
