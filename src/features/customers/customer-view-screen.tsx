'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, ClipboardList, ShieldCheck, ShoppingCart } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { KeyValueList } from '@/components/patterns/key-value-list';
import { PageHeader } from '@/components/patterns/page-header';
import {
  DetailErrorState,
  NotFoundState,
  PermissionNotice,
  SectionLoader,
} from '@/components/patterns/states';
import { StatusBadge } from '@/components/patterns/status-badge';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/surface';
import { cartsRoutes } from '@/lib/api/routes/carts';
import { customersRoutes } from '@/lib/api/routes/customers';
import { ordersRoutes } from '@/lib/api/routes/orders';
import { formatDateTime } from '@/lib/format/datetime';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { customerKeys, customersApi } from './api';
import { CUSTOMER_STATUS, contactOf, customerName, ordersHref } from './model';

const CustomerStatusDialog = dynamic(
  () => import('./status-dialog').then((m) => m.CustomerStatusDialog),
  { ssr: false },
);
const CartDetailSheet = dynamic(
  () => import('../carts/cart-detail-sheet').then((m) => m.CartDetailSheet),
  { ssr: false },
);

// A-020 (ADM-45): the account's sign-in blocks, in their own chunk.
const SignInBlocks = dynamic(
  () => import('../sign-in-blocks/sign-in-blocks').then((m) => m.SignInBlocks),
  { ssr: false },
);

const BACK = { backHref: '/customers', backLabel: 'Back to customers' };

export function CustomerViewScreen() {
  const { canCall } = usePermissions();
  const id = useSearchParams().get('id');
  if (!canCall(customersRoutes.get))
    return <PermissionNotice area="customers" all={['order.customer.read']} />;
  if (!id)
    return (
      <NotFoundState
        title="No customer chosen"
        description="Open a customer from the list."
        {...BACK}
      />
    );
  return <CustomerView id={id} />;
}

function Contact({ value, verified }: { value: string | null; verified: boolean }) {
  if (!value) return <>—</>;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="break-all">{value}</span>
      <Badge tone={verified ? 'success' : 'neutral'}>
        {verified ? 'Verified' : 'Not verified'}
      </Badge>
    </span>
  );
}

function CustomerView({ id }: { id: string }) {
  const { canCall } = usePermissions();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<'status' | 'cart' | null>(null);
  const customer = useQuery({
    queryKey: customerKeys.detail(id),
    queryFn: ({ signal }) => customersApi.get(id, signal),
    ...cachePolicy.detail,
  });

  if (customer.isPending) return <SectionLoader label="Loading customer…" />;
  if (customer.error) {
    return (
      <DetailErrorState
        error={customer.error}
        onRetry={() => void customer.refetch()}
        notFoundTitle="Customer not found"
        {...BACK}
      />
    );
  }
  const c = customer.data;
  const name = customerName(c);
  const contact = contactOf(c);
  const closed = c.status === 'CLOSED';
  const canChange = !closed && canCall(customersRoutes.setStatus);
  const showOrders = canCall(ordersRoutes.list);
  // Closing an account unlinks its carts (backend closeAccount): it never has a live cart.
  const showCart = !closed && canCall(cartsRoutes.customerCart);
  /** Every change is followed by a fresh read of the customer and of the list. */
  const reread = () => {
    setDialog(null);
    void queryClient.invalidateQueries({ queryKey: customerKeys.all });
  };

  return (
    <>
      <Link
        href="/customers"
        className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Customers
      </Link>
      <PageHeader
        title={name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={c.status} registry={CUSTOMER_STATUS} />
            <span>Joined {formatDateTime(c.createdAt)}</span>
          </span>
        }
        actions={
          canChange ? (
            c.status === 'BLOCKED' ? (
              <Button variant="outline" onClick={() => setDialog('status')}>
                <ShieldCheck aria-hidden />
                Unblock…
              </Button>
            ) : (
              <Button
                variant="outline"
                className="text-destructive"
                onClick={() => setDialog('status')}
              >
                <Ban aria-hidden />
                Block…
              </Button>
            )
          ) : null
        }
      />
      {closed ? (
        <Alert tone="neutral" title="Closed account" className="mb-4">
          The customer closed this account
          {c.closedAt ? ` on ${formatDateTime(c.closedAt)}` : ''}. Its name and contact details were
          removed and it can’t be used to sign in again; its orders are kept.
        </Alert>
      ) : c.status === 'BLOCKED' ? (
        <Alert tone="warning" title="Blocked" className="mb-4">
          <p>They can’t sign in or check out until someone unblocks them.</p>
          {c.statusReason ? (
            <p>
              Reason given
              {c.statusChangedAt ? ` on ${formatDateTime(c.statusChangedAt)}` : ''}:{' '}
              {c.statusReason}
            </p>
          ) : null}
        </Alert>
      ) : null}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Account</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <KeyValueList
              items={[
                {
                  label: 'Email',
                  value: <Contact value={contact.email} verified={c.emailVerified} />,
                },
                {
                  label: 'Phone',
                  value: <Contact value={contact.phone} verified={c.phoneVerified} />,
                },
                { label: 'Marketing e-mails', value: c.marketingOptIn ? 'Yes' : 'No' },
                { label: 'WhatsApp updates', value: c.acceptsWhatsapp ? 'Yes' : 'No' },
                {
                  label: 'Last sign-in',
                  // Closing an account clears its sign-in record (backend closeAccount).
                  value: closed ? '—' : c.lastLoginAt ? formatDateTime(c.lastLoginAt) : 'Never',
                  hint: closed ? 'Not kept once an account is closed.' : undefined,
                },
                ...(c.lockedUntil && new Date(c.lockedUntil).getTime() > customer.dataUpdatedAt
                  ? [
                      {
                        // A-020 (77be6e0): one browser or network cools down; never the account.
                        label: 'A device waits until',
                        value: formatDateTime(c.lockedUntil),
                        hint: 'One browser or network failed to sign in too often. The account is not locked: every other device signs in as usual.',
                      },
                    ]
                  : []),
                {
                  // Only an admin's block or unblock sets it; closing an account does not.
                  label: 'Last block or unblock',
                  value: c.statusChangedAt ? formatDateTime(c.statusChangedAt) : 'Never',
                  hint: c.statusReason ? `Reason: ${c.statusReason}` : undefined,
                },
              ]}
            />
            <SignInBlocks realm="CUSTOMER" accountId={c.id} />
          </CardContent>
        </Card>
        {showOrders || showCart ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Shopping</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col items-start gap-2">
              {showOrders ? (
                <Button asChild variant="outline">
                  <Link href={ordersHref(c.id)}>
                    <ClipboardList aria-hidden />
                    Orders
                  </Link>
                </Button>
              ) : null}
              {showCart ? (
                <Button variant="outline" onClick={() => setDialog('cart')}>
                  <ShoppingCart aria-hidden />
                  View live cart
                </Button>
              ) : null}
            </CardContent>
          </Card>
        ) : null}
      </div>
      {dialog === 'status' ? (
        <CustomerStatusDialog customer={c} onClose={() => setDialog(null)} onChanged={reread} />
      ) : null}
      {dialog === 'cart' ? (
        <CartDetailSheet customerId={c.id} onClose={() => setDialog(null)} />
      ) : null}
    </>
  );
}
