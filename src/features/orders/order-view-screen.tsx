'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, FileDown, FileText, PackagePlus, Workflow } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';

import type { AuditLogDto } from '@shared/types/auth';
import type { AdminOrderDetailDto } from '@shared/types/order';

import { FormAlert } from '@/components/patterns/form/form-alert';
import { KeyValueList } from '@/components/patterns/key-value-list';
import { LazyConfirmDialog } from '@/components/patterns/lazy-confirm-dialog';
import { OnHoldNotice } from '@/components/patterns/on-hold-notice';
import { PageHeader } from '@/components/patterns/page-header';
import {
  DetailErrorState,
  EmptyState,
  ErrorState,
  NotFoundState,
  PermissionNotice,
  SectionLoader,
} from '@/components/patterns/states';
import { StatusBadge } from '@/components/patterns/status-badge';
import { TabNav } from '@/components/patterns/tab-nav';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EntityHistory } from '@/features/audit/entity-history';
import { useIdempotencyKey } from '@/lib/api/idempotency';
import { ordersRoutes } from '@/lib/api/routes/orders';
import { formatDateTime, formatIstDate } from '@/lib/format/datetime';
import { notifySuccess } from '@/lib/notify';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { useDocumentTitle } from '@/lib/use-document-title';
import { cachePolicy } from '@/lib/query/policies';

import { formatRupees } from '../catalog/model';

import { orderKeys, ordersApi, saveDownload } from './api';
import {
  DOCUMENT_LABELS,
  FULFILMENT_STATUS,
  ORDER_STATUS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS,
  REFUND_STATUS,
  RESERVATION_STATUS,
  SHIPMENT_STATUS,
  cancelBlockedText,
  codCollectionText,
  codToCollect,
  gstText,
  orderAllows,
  shipmentRead,
  viewHref,
} from './model';

const OrderStatusDialog = dynamic(
  () => import('./order-dialogs').then((m) => m.OrderStatusDialog),
  {
    ssr: false,
  },
);
const CancelOrderDialog = dynamic(
  () => import('./order-dialogs').then((m) => m.CancelOrderDialog),
  {
    ssr: false,
  },
);
const CreateShipmentDialog = dynamic(
  () => import('./order-dialogs').then((m) => m.CreateShipmentDialog),
  { ssr: false },
);
const MoneyCheck = dynamic(() => import('./money-check').then((m) => m.MoneyCheck), {
  ssr: false,
  loading: () => <SectionLoader label="Loading the money check…" />,
});
const OrderPayments = dynamic(() => import('./order-payments').then((m) => m.OrderPayments), {
  ssr: false,
  loading: () => <SectionLoader label="Loading payments and refunds…" />,
});

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'payments', label: 'Payments' },
  { id: 'fulfilment', label: 'Shipping' },
  { id: 'documents', label: 'Documents' },
  { id: 'history', label: 'History' },
  { id: 'integrity', label: 'Money check' },
] as const;
type Tab = (typeof TABS)[number]['id'];

export function OrderViewScreen() {
  const { canCall } = usePermissions();
  const id = useSearchParams().get('id');
  if (!canCall(ordersRoutes.get))
    return <PermissionNotice area="orders" all={['order.order.read']} />;
  if (!id)
    return (
      <NotFoundState
        title="No order chosen"
        description="Open an order from the list."
        backHref="/orders"
        backLabel="Back to orders"
      />
    );
  return <OrderView id={id} />;
}

function OrderView({ id }: { id: string }) {
  const { canCall } = usePermissions();
  const router = useRouter();
  const queryClient = useQueryClient();
  const tabParam = useSearchParams().get('tab');
  const tab = (TABS.find((t) => t.id === tabParam)?.id ?? 'overview') as Tab;
  const [dialog, setDialog] = useState<'status' | 'cancel' | 'ship' | null>(null);
  const order = useQuery({
    queryKey: orderKeys.detail(id),
    queryFn: ({ signal }) => ordersApi.get(id, signal),
    ...cachePolicy.detail,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: orderKeys.all });
  useDocumentTitle(order.data ? `Order ${order.data.orderNumber}` : null);

  if (order.isPending) return <SectionLoader label="Loading order…" />;
  if (order.error)
    return (
      <DetailErrorState
        error={order.error}
        onRetry={() => void order.refetch()}
        notFoundTitle="Order not found"
        backHref="/orders"
        backLabel="Back to orders"
      />
    );
  const o = order.data;

  return (
    <>
      <Link
        href="/orders"
        className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Orders
      </Link>
      <PageHeader
        title={`Order ${o.orderNumber}`}
        description={
          <span className="flex flex-col gap-1">
            <span className="flex flex-wrap items-center gap-2">
              <StatusBadge status={o.status} registry={ORDER_STATUS} />
              <StatusBadge status={o.paymentStatus} registry={PAYMENT_STATUS} />
              {/* UX-44: each fact says what it is; the date has its own line, so a phone never
                  ends a line on a separator. */}
              <span>Shipping: {FULFILMENT_STATUS[o.fulfillmentStatus] ?? o.fulfillmentStatus}</span>
            </span>
            <span>Placed {formatDateTime(o.placedAt ?? o.createdAt)}</span>
          </span>
        }
        actions={
          <div className="flex flex-col items-start gap-1 sm:items-end">
            <div className="flex flex-wrap gap-2">
              {canCall(ordersRoutes.setStatus) && orderAllows(o, 'CHANGE_STATUS') ? (
                <Button variant="outline" onClick={() => setDialog('status')}>
                  <Workflow aria-hidden />
                  Change status
                </Button>
              ) : null}
              {canCall(ordersRoutes.createShipment) && orderAllows(o, 'SHIP') ? (
                <Button variant="outline" onClick={() => setDialog('ship')}>
                  <PackagePlus aria-hidden />
                  Ship items
                </Button>
              ) : null}
              {canCall(ordersRoutes.cancel) && orderAllows(o, 'CANCEL') ? (
                <Button
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => setDialog('cancel')}
                >
                  <Ban aria-hidden />
                  Cancel order
                </Button>
              ) : null}
            </div>
            {canCall(ordersRoutes.cancel) &&
            !orderAllows(o, 'CANCEL') &&
            o.order.cancelBlockedReason ? (
              <p id="order-cancel-blocked" className="text-sm text-muted-foreground">
                {cancelBlockedText(o.order.cancelBlockedReason)}
              </p>
            ) : null}
          </div>
        }
      />
      <TabNav
        label="Order"
        tabs={TABS}
        value={tab}
        onSelect={(next) =>
          router.replace(viewHref(id, next === 'overview' ? undefined : next), { scroll: false })
        }
      >
        {tab === 'overview' ? <Overview order={o} /> : null}
        {tab === 'payments' ? <OrderPayments order={o} /> : null}
        {tab === 'fulfilment' ? <Fulfilment order={o} onShip={() => setDialog('ship')} /> : null}
        {tab === 'documents' ? <Documents order={o} /> : null}
        {tab === 'history' ? <History order={o} /> : null}
        {tab === 'integrity' ? <MoneyCheck order={o} /> : null}
      </TabNav>
      {dialog === 'status' ? (
        <OrderStatusDialog
          order={o}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            refresh();
          }}
          {...(canCall(ordersRoutes.cancel) ? { onUseCancel: () => setDialog('cancel') } : {})}
        />
      ) : null}
      {dialog === 'cancel' ? (
        <CancelOrderDialog
          order={o}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            refresh();
          }}
        />
      ) : null}
      {dialog === 'ship' ? (
        <CreateShipmentDialog
          order={o}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            refresh();
            router.replace(viewHref(id, 'fulfilment'), { scroll: false });
          }}
        />
      ) : null}
    </>
  );
}

function Overview({ order }: { order: AdminOrderDetailDto }) {
  const o = order.order;
  const address = o.shippingAddress;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <section aria-labelledby="order-items" className="flex flex-col gap-3 lg:col-span-2">
        <h2 id="order-items" className="text-base font-semibold">
          Items
        </h2>
        <table className="w-full text-sm">
          <caption className="sr-only">Items in this order</caption>
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-1 font-medium">Item</th>
              <th className="py-1 text-right font-medium">Qty</th>
              <th className="py-1 text-right font-medium">Shipped</th>
              <th className="py-1 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {o.items.map((item) => (
              <tr key={item.id} className="border-t align-top">
                <td className="py-1.5">
                  <span className="block font-medium">{item.productName}</span>
                  <span className="text-xs text-muted-foreground">
                    {[item.variantName, item.sku, item.hsnCode ? `HSN ${item.hsnCode}` : null]
                      .filter(Boolean)
                      .join(' · ')}
                    {item.isMadeToOrder ? ' · made to order' : ''}
                  </span>
                </td>
                <td className="tabular py-1.5 text-right">{item.qty}</td>
                <td className="tabular py-1.5 text-right">
                  {item.fulfilledQty}
                  {item.cancelledQty ? ` (${item.cancelledQty} cancelled)` : ''}
                </td>
                <td className="tabular py-1.5 text-right">{formatRupees(item.lineTotalPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <KeyValueList
          items={[
            { label: 'Subtotal', value: formatRupees(o.subtotalPaise) },
            { label: 'Discounts', value: formatRupees(o.discountPaise) },
            { label: 'Delivery', value: formatRupees(o.shippingPaise) },
            {
              label: 'GST',
              value: gstText(o),
            },
            { label: 'Grand total', value: formatRupees(o.grandTotalPaise) },
            { label: 'Paid', value: formatRupees(o.paidPaise) },
            { label: 'Due', value: formatRupees(o.duePaise) },
            ...(o.refundedPaise
              ? [{ label: 'Refunded', value: formatRupees(o.refundedPaise) }]
              : []),
            ...(o.couponCode ? [{ label: 'Coupon', value: o.couponCode }] : []),
          ]}
        />
        <p className="text-xs text-muted-foreground">
          Figures are the order&apos;s own record from the pricing engine at checkout; the admin
          does not recalculate them.
        </p>
        {order.reservations.length > 0 ? (
          <section aria-labelledby="order-stock" className="flex flex-col gap-2 pt-2">
            <h2 id="order-stock" className="text-base font-semibold">
              Stock for this order
            </h2>
            <table className="w-full text-sm">
              <caption className="sr-only">Stock held, sold or returned for this order</caption>
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="py-1 font-medium">SKU</th>
                  <th className="py-1 text-right font-medium">Qty</th>
                  <th className="py-1 pl-4 font-medium">Stock</th>
                  <th className="py-1 font-medium">Since</th>
                </tr>
              </thead>
              <tbody>
                {order.reservations.map((r) => (
                  <tr key={r.id} className="border-t align-top">
                    <td className="py-1.5 font-mono text-xs">{r.sku ?? r.variantId}</td>
                    <td className="tabular py-1.5 text-right">{r.qty}</td>
                    <td className="py-1.5 pl-4">
                      <StatusBadge status={r.status} registry={RESERVATION_STATUS} />
                    </td>
                    <td className="py-1.5 text-muted-foreground">
                      {formatDateTime(r.releasedAt ?? r.consumedAt ?? r.reservedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}
      </section>
      <aside className="flex flex-col gap-4">
        <section
          aria-labelledby="order-customer"
          className="flex flex-col gap-2 rounded-lg border p-4"
        >
          <h2 id="order-customer" className="text-sm font-semibold">
            Customer
          </h2>
          <p className="text-sm">
            {order.customerName ?? (o.isGuest ? 'Guest checkout' : '—')}
            <span className="block text-muted-foreground">{o.contactEmail ?? ''}</span>
            <span className="block text-muted-foreground">{o.contactPhone ?? ''}</span>
          </p>
          {o.customerNote ? (
            <p className="rounded-md bg-muted/50 p-2 text-sm whitespace-pre-wrap">
              {o.customerNote}
            </p>
          ) : null}
        </section>
        {address ? (
          <section
            aria-labelledby="order-address"
            className="flex flex-col gap-1 rounded-lg border p-4 text-sm"
          >
            <h2 id="order-address" className="text-sm font-semibold">
              Delivery address
            </h2>
            <p>{address.fullName}</p>
            <p>{[address.line1, address.line2, address.landmark].filter(Boolean).join(', ')}</p>
            <p>
              {address.city}, {address.state} {address.pincode}
            </p>
            <p className="text-muted-foreground">{address.phone}</p>
            {address.deliveryInstructions ? (
              <p className="text-muted-foreground">{address.deliveryInstructions}</p>
            ) : null}
          </section>
        ) : null}
        <section
          aria-labelledby="order-payments"
          className="flex flex-col gap-2 rounded-lg border p-4 text-sm"
        >
          <h2 id="order-payments" className="text-sm font-semibold">
            Payments
          </h2>
          {order.payments.length === 0 ? (
            <p className="text-muted-foreground">
              No payment recorded (cash on delivery is collected by the courier).
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {order.payments.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={p.status} registry={PAYMENT_STATUS} />
                  <span className="tabular">{formatRupees(p.amountPaise)}</span>
                  <span className="text-muted-foreground">
                    {p.method ? (PAYMENT_METHOD_LABELS[p.method] ?? p.method) : p.provider}
                  </span>
                  {codCollectionText(order, p) ? (
                    <span className="basis-full">{codCollectionText(order, p)}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {order.refunds.length > 0 ? (
            <>
              <h3 className="pt-2 text-sm font-semibold">Refund requests</h3>
              <ul className="flex flex-col gap-1">
                {order.refunds.map((r) => (
                  <li key={r.id} className="flex flex-wrap gap-2">
                    <StatusBadge status={r.status} registry={REFUND_STATUS} />
                    <span className="tabular">{formatRupees(r.amountPaise)}</span>
                    <span className="text-muted-foreground">{r.refundNumber}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <Link
            href={viewHref(order.id, 'payments')}
            className="mt-1 self-start font-medium underline underline-offset-4"
          >
            Payments and refunds
          </Link>
        </section>
      </aside>
    </div>
  );
}

function Fulfilment({ order, onShip }: { order: AdminOrderDetailDto; onShip(): void }) {
  const { canCall } = usePermissions();
  const shipments = useQuery({
    queryKey: orderKeys.shipmentsFor(order.orderNumber),
    queryFn: ({ signal }) => ordersApi.shipmentsFor(order.orderNumber, signal),
    ...cachePolicy.live,
  });
  const read = shipmentRead(shipments);
  return (
    <section aria-label="Shipping" className="flex flex-col gap-3">
      <OnHoldNotice domain="shipping" />
      {shipments.isPending ? (
        <SectionLoader label="Loading shipments…" />
      ) : shipments.error ? (
        <ErrorState error={shipments.error} onRetry={() => void shipments.refetch()} compact />
      ) : shipments.data.shipments.length === 0 ? (
        <EmptyState
          title="Nothing shipped yet"
          description="Each parcel sent for this order appears here, with its tracking."
          action={
            canCall(ordersRoutes.createShipment) && orderAllows(order, 'SHIP') ? (
              <Button onClick={onShip}>
                <PackagePlus aria-hidden />
                Ship items
              </Button>
            ) : undefined
          }
          compact
        />
      ) : (
        <ul className="flex flex-col divide-y rounded-md border" aria-label="Shipments">
          {shipments.data.shipments.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              <Link
                href={`/orders/shipments?n=${encodeURIComponent(s.shipmentNumber)}`}
                className="font-medium hover:underline"
              >
                {s.shipmentNumber}
              </Link>
              <StatusBadge status={s.status} registry={SHIPMENT_STATUS} />
              <span className="text-muted-foreground">
                {s.items.reduce((n, i) => n + i.qty, 0)} items
                {s.awbNumber
                  ? ` · ${s.providerCourierName ?? 'Courier'} ${s.awbNumber}`
                  : ' · no tracking number yet'}
              </span>
              {s.isCod ? <span>Cash on delivery: {codToCollect(s, read)}</span> : null}
              <span className="ml-auto text-muted-foreground">{formatDateTime(s.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Documents({ order }: { order: AdminOrderDetailDto }) {
  const { canCall } = usePermissions();
  const queryClient = useQueryClient();
  const keyFor = useIdempotencyKey();
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const [confirmingInvoice, setConfirmingInvoice] = useState(false);
  const docs = useQuery({
    queryKey: orderKeys.documents(order.orderNumber),
    queryFn: ({ signal }) => ordersApi.documents(order.orderNumber, signal),
    ...cachePolicy.detail,
  });
  const issue = useMutation({
    mutationFn: () =>
      ordersApi.issueInvoice(order.orderNumber, keyFor({ invoice: order.orderNumber })),
    onSuccess: (doc) => {
      notifySuccess(`Invoice ${doc.documentNumber} issued`);
      void queryClient.invalidateQueries({ queryKey: orderKeys.documents(order.orderNumber) });
    },
  });
  const hasInvoice = docs.data?.some((d) => d.type === 'TAX_INVOICE') ?? false;
  return (
    <section aria-label="Documents" className="flex flex-col gap-3">
      <FormAlert error={downloadError} />
      {canCall(ordersRoutes.issueInvoice) && orderAllows(order, 'ISSUE_INVOICE') && !hasInvoice ? (
        <Alert tone="info" title="Tax invoice">
          <p>
            A GST invoice is issued once per order with a permanent number; corrections are made
            with a credit note, never by replacing it.
          </p>
          <Button className="mt-2" onClick={() => setConfirmingInvoice(true)}>
            <FileText aria-hidden />
            Issue tax invoice
          </Button>
        </Alert>
      ) : null}
      {confirmingInvoice ? (
        <LazyConfirmDialog
          open
          onOpenChange={(open) => (open ? undefined : setConfirmingInvoice(false))}
          title={`Issue the tax invoice for ${order.orderNumber}?`}
          description="It gets the next invoice number for good. It cannot be withdrawn or issued again: a correction is a credit note."
          confirmLabel="Issue tax invoice"
          onConfirm={async () => {
            await issue.mutateAsync();
          }}
        />
      ) : null}
      {docs.isPending ? (
        <SectionLoader label="Loading documents…" />
      ) : docs.error ? (
        <ErrorState error={docs.error} onRetry={() => void docs.refetch()} compact />
      ) : docs.data.length === 0 ? (
        <EmptyState
          title="No documents yet"
          description="The tax invoice appears here once it is issued. Packing slips follow a shipment."
          compact
        />
      ) : (
        <ul className="flex flex-col divide-y rounded-md border" aria-label="Order documents">
          {docs.data.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              <span className="font-medium">{DOCUMENT_LABELS[d.type] ?? d.type}</span>
              <span className="font-mono text-xs">{d.documentNumber ?? '—'}</span>
              {/* The date the document prints (DD/MM/YYYY, its IST day: backend b285be9). */}
              <span className="text-muted-foreground">Dated {formatIstDate(d.issuedAt)}</span>
              {d.documentNumber ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-auto"
                  onClick={() => {
                    setDownloadError(null);
                    saveDownload(
                      ordersApi.download(d.documentNumber!),
                      `${d.documentNumber}.pdf`,
                    ).catch(setDownloadError);
                  }}
                >
                  <FileDown aria-hidden />
                  Download<span className="sr-only"> {d.documentNumber}</span>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** UX-45 (594527c): every status change is an audit row: "Status changed from … to …". */
function statusChange(row: AuditLogDto): string | null {
  const meta = row.meta as { from?: unknown; to?: unknown } | null;
  if (typeof meta?.from !== 'string' || typeof meta.to !== 'string') return null;
  const words = (status: string) => ORDER_STATUS[status]?.label ?? status;
  return `Status changed from ${words(meta.from)} to ${words(meta.to)}`;
}

function History({ order }: { order: AdminOrderDetailDto }) {
  const entries = [...order.timeline].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="order-timeline" className="flex flex-col gap-2">
        <h2 id="order-timeline" className="text-sm font-semibold">
          Status history
        </h2>
        <Timeline entries={entries} />
      </section>
      <section aria-labelledby="order-audit" className="flex flex-col gap-2">
        <h2 id="order-audit" className="text-sm font-semibold">
          Admin actions
        </h2>
        <EntityHistory entity="Order" entityId={order.id} describe={statusChange} />
      </section>
    </div>
  );
}

function Timeline({ entries }: { entries: AdminOrderDetailDto['timeline'] }) {
  if (entries.length === 0)
    return (
      <EmptyState
        title="No history yet"
        description="Every status change is recorded here, with who made it and when."
        compact
      />
    );
  return (
    <ol className="flex flex-col divide-y rounded-md border" aria-label="Order history">
      {entries.map((t) => (
        <li key={t.id} className="flex flex-col gap-0.5 px-4 py-2 text-sm">
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={t.toStatus} registry={ORDER_STATUS} />
            <span className="text-muted-foreground">{formatDateTime(t.createdAt)}</span>
            <span className="text-muted-foreground">
              by {t.actorName ?? t.actorType.toLowerCase()}
            </span>
            {t.isCustomerVisible ? null : <Badge tone="outline">Staff only</Badge>}
          </span>
          {t.note ? (
            <span className="flex flex-wrap items-baseline gap-2">
              <span className="whitespace-pre-wrap">{t.note}</span>
              {/* A-200: a staff note reaches the customer only when shown. */}
              <Badge tone="outline">
                {t.noteIsCustomerVisible ? 'Shown to the customer' : 'Team only'}
              </Badge>
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
