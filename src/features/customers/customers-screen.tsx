'use client';

import { useQuery } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import Link from 'next/link';

import type { AdminCustomerSummaryDto } from '@shared/types/auth';

import { DataTable, type DataTableColumn } from '@/components/patterns/data-table/data-table';
import { FilterSelect } from '@/components/patterns/data-table/filter-select';
import { SearchInput } from '@/components/patterns/data-table/search-input';
import { useListParams } from '@/components/patterns/data-table/use-list-params';
import { PageHeader } from '@/components/patterns/page-header';
import { EmptyState, PermissionNotice } from '@/components/patterns/states';
import { StatusBadge } from '@/components/patterns/status-badge';
import { Button } from '@/components/ui/button';
import { customersRoutes } from '@/lib/api/routes/customers';
import { formatDateTime, formatRelative } from '@/lib/format/datetime';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { customerKeys, customersApi, type CustomerListQuery } from './api';
import { CUSTOMER_STATUS, contactOf, customerHref, customerName } from './model';

/** `adminCustomerListQuerySchema.q`: the API refuses a shorter search. */
const MIN_SEARCH = 2;

export function CustomersScreen() {
  const { canCall } = usePermissions();
  if (!canCall(customersRoutes.list))
    return <PermissionNotice area="customers" all={['order.customer.read']} />;
  return <Customers />;
}

function When({ at }: { at: string }) {
  return (
    <time dateTime={at} title={formatDateTime(at)}>
      {formatRelative(at)}
    </time>
  );
}

function Customers() {
  // No default sort: the API then orders a search by the field it matched, else newest first.
  const params = useListParams<'status'>({ filters: ['status'] });
  const q = params.q.length >= MIN_SEARCH ? params.q : '';
  const query: CustomerListQuery = {
    page: params.page,
    limit: params.limit,
    order: params.order,
    ...(params.sort ? { sort: params.sort } : {}),
    ...(q ? { q } : {}),
    ...(params.filters.status ? { status: params.filters.status } : {}),
  };
  const rows = useQuery({
    queryKey: customerKeys.list(query),
    queryFn: ({ signal }) => customersApi.list(query, signal),
    ...cachePolicy.list,
  });

  const columns: DataTableColumn<AdminCustomerSummaryDto>[] = [
    {
      id: 'name',
      meta: { label: 'Name', sortKey: 'name', pinned: true, mobile: 'title' },
      header: 'Name',
      cell: ({ row }) => (
        <Link href={customerHref(row.original.id)} className="font-medium hover:underline">
          {customerName(row.original)}
        </Link>
      ),
    },
    {
      id: 'email',
      meta: { label: 'Email', sortKey: 'email', mobile: 'detail' },
      header: 'Email',
      cell: ({ row }) => contactOf(row.original).email ?? '—',
    },
    {
      id: 'phone',
      meta: { label: 'Phone', sortKey: 'phone', mobile: 'detail' },
      header: 'Phone',
      cell: ({ row }) => <span className="tabular">{contactOf(row.original).phone ?? '—'}</span>,
    },
    {
      id: 'status',
      meta: { label: 'Status', mobile: 'detail' },
      header: 'Status',
      cell: ({ row }) => <StatusBadge status={row.original.status} registry={CUSTOMER_STATUS} />,
    },
    {
      id: 'createdAt',
      meta: { label: 'Joined', sortKey: 'createdAt', mobile: 'detail' },
      header: 'Joined',
      cell: ({ row }) => <When at={row.original.createdAt} />,
    },
    {
      id: 'lastLoginAt',
      meta: { label: 'Last sign-in', mobile: 'detail' },
      header: 'Last sign-in',
      cell: ({ row }) =>
        row.original.lastLoginAt ? <When at={row.original.lastLoginAt} /> : 'Never',
    },
  ];

  return (
    <>
      <PageHeader
        title="Customers"
        description="Find a customer by name, email or phone, see their orders, and block or unblock their account."
      />
      <DataTable
        label="Customers"
        columns={columns}
        query={rows}
        getRowId={(row) => row.id}
        sort={{ field: params.sort, order: params.order, onChange: params.setSort }}
        onPageChange={params.setPage}
        onLimitChange={params.setLimit}
        preferenceKey="customers"
        filtered={Boolean(q || params.filters.status)}
        toolbar={
          <div className="flex w-full flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <SearchInput
              value={params.q}
              onSearch={params.setSearch}
              label="Search by name, email or phone"
              minLength={MIN_SEARCH}
            />
            <FilterSelect
              label="Status"
              value={params.filters.status}
              options={Object.entries(CUSTOMER_STATUS).map(([value, d]) => ({
                value,
                label: d.label,
              }))}
              onChange={(v) => params.setFilter('status', v)}
            />
          </div>
        }
        empty={
          <EmptyState
            icon={Users}
            title="No customers yet"
            description="Customers appear here when they create an account."
          />
        }
        emptyFiltered={
          <EmptyState
            title="No customer matches"
            description="A search matches the start of a name, an email or a phone number."
            action={
              <Button variant="outline" onClick={params.clearAll}>
                Clear filters
              </Button>
            }
          />
        }
      />
    </>
  );
}
