'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ListTree, MoreHorizontal, Plus } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useState } from 'react';

import { DataTable, type DataTableColumn } from '@/components/patterns/data-table/data-table';
import { useListParams } from '@/components/patterns/data-table/use-list-params';
import { LazyConfirmDialog } from '@/components/patterns/lazy-confirm-dialog';
import { PageHeader } from '@/components/patterns/page-header';
import { EmptyState, ErrorState, SectionLoader } from '@/components/patterns/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/surface';
import { catalogRoutes } from '@/lib/api/routes/catalog';
import { formatDate, formatNumber, formatRelative } from '@/lib/format/datetime';
import { formatPercent } from '@/lib/format/percent';
import { notifySuccess } from '@/lib/notify';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { searchApi, searchKeys, type SynonymRow } from './api';
import { SearchGuard } from './search-guard';

const SynonymDialog = dynamic(() => import('./synonym-dialog').then((m) => m.SynonymDialog), {
  ssr: false,
});
const SearchTest = dynamic(() => import('./search-test').then((m) => m.SearchTest), {
  ssr: false,
});

/* --------------------------------------------------------------- insights */

export function SearchInsightsScreen() {
  return (
    <SearchGuard area="search insights">
      <Insights />
    </SearchGuard>
  );
}

/**
 * The synonym sets, one page at the API's largest size (UX-78): enough to know which searches
 * already have one. The API can neither search synonyms nor read one by its word, so beyond that
 * page a word reads as having none, and creating it is refused by the API, which says so.
 */
const KNOWN_SYNONYMS = { page: 1, limit: 100 };

/** A search as a link to the catalog's own search for it: what exists for the word, logged as nothing. */
function QueryLink({ query }: { query: string }) {
  const { canCall } = usePermissions();
  if (!canCall(catalogRoutes.products)) return <>{query}</>;
  return (
    <Link
      href={`/catalog/products?q=${encodeURIComponent(query)}`}
      aria-label={`${query} (find it in the catalog)`}
      className="underline-offset-2 hover:underline"
    >
      {query}
    </Link>
  );
}

function Insights() {
  const queryClient = useQueryClient();
  const [days, setDays] = useState(30);
  const [adding, setAdding] = useState<string | null>(null);
  const [editing, setEditing] = useState<SynonymRow | null>(null);
  const report = useQuery({
    queryKey: searchKeys.analytics(days),
    queryFn: ({ signal }) => searchApi.analytics(days, signal),
    ...cachePolicy.diagnostic,
  });
  const known = useQuery({
    queryKey: searchKeys.synonyms(KNOWN_SYNONYMS),
    queryFn: ({ signal }) => searchApi.synonyms(KNOWN_SYNONYMS, signal),
    ...cachePolicy.list,
  });
  // The API keeps a synonym's word trimmed and lower-cased.
  const synonymFor = (query: string) =>
    known.data?.items.find((row) => row.term === query.trim().toLowerCase());
  return (
    <>
      <PageHeader
        title="Search insights"
        description="What customers search for on the storefront, and which searches find nothing."
        actions={
          <div className="flex items-end gap-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="insight-days" className="text-xs">
                Period
              </Label>
              <NativeSelect
                id="insight-days"
                size="sm"
                value={String(days)}
                onChange={(e) => setDays(Number(e.target.value))}
              >
                <option value="7">Last 7 days</option>
                <option value="30">Last 30 days</option>
                <option value="90">Last 90 days</option>
              </NativeSelect>
            </div>
          </div>
        }
      />
      {report.isPending ? (
        <SectionLoader label="Loading search insights…" />
      ) : report.error ? (
        <ErrorState error={report.error} onRetry={() => void report.refetch()} />
      ) : (
        <div className="flex flex-col gap-6">
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['Searches', formatNumber(report.data.totals.searches)],
              ['Clicks on results', formatNumber(report.data.totals.clicks)],
              ['Searches with no result', formatNumber(report.data.totals.zeroResults)],
              ['Click-through', formatPercent(report.data.totals.clickThroughBp)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border bg-card p-4">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="tabular text-2xl font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Top searches</CardTitle>
                <CardDescription>
                  With the average number of results and click-through.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {report.data.topQueries.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No searches in this period. Searches are kept for 180 days.
                  </p>
                ) : (
                  <table className="w-full text-sm">
                    <caption className="sr-only">Top searches</caption>
                    <thead>
                      <tr className="text-left text-muted-foreground">
                        <th className="py-1 font-medium">Search</th>
                        <th className="py-1 text-right font-medium">Times</th>
                        <th className="py-1 text-right font-medium">Results</th>
                        <th className="py-1 text-right font-medium">Click-through</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.data.topQueries.map((q) => (
                        <tr key={q.query} className="border-t">
                          <td className="py-1.5">
                            <QueryLink query={q.query} />
                          </td>
                          <td className="tabular py-1.5 text-right">{formatNumber(q.count)}</td>
                          <td className="tabular py-1.5 text-right">
                            {q.avgResults.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
                          </td>
                          <td className="tabular py-1.5 text-right">
                            {formatPercent(q.clickThroughBp)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Searches that found nothing</CardTitle>
                <CardDescription>
                  A synonym often fixes these: e.g. &quot;couch&quot; should find sofas.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {report.data.zeroResultQueries.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Every search found something.</p>
                ) : (
                  <ul
                    className="flex flex-col divide-y text-sm"
                    aria-label="Searches that found nothing"
                  >
                    {report.data.zeroResultQueries.map((q) => {
                      const existing = synonymFor(q.query);
                      return (
                        <li key={q.query} className="flex flex-wrap items-center gap-2 py-1.5">
                          <span className="font-medium">
                            <QueryLink query={q.query} />
                          </span>
                          <span className="text-muted-foreground">
                            {formatNumber(q.count)}× · last searched {formatRelative(q.lastSeenAt)}
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            className="ml-auto"
                            aria-label={`${existing ? 'Edit' : 'Add'} synonym for ${q.query}`}
                            disabled={known.isPending}
                            onClick={() => (existing ? setEditing(existing) : setAdding(q.query))}
                          >
                            {existing ? 'Edit synonym' : 'Add synonym'}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Day by day</CardTitle>
            </CardHeader>
            <CardContent>
              <table className="w-full text-sm">
                <caption className="sr-only">Searches per day (India time)</caption>
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="py-1 font-medium">Day (India time)</th>
                    <th className="py-1 text-right font-medium">Searches</th>
                    <th className="py-1 text-right font-medium">No result</th>
                  </tr>
                </thead>
                <tbody>
                  {report.data.trend.map((d) => (
                    <tr key={d.date} className="border-t">
                      <td className="py-1">{formatDate(d.date)}</td>
                      <td className="tabular py-1 text-right">{formatNumber(d.searches)}</td>
                      <td className="tabular py-1 text-right">{formatNumber(d.zeroResults)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}
      {adding || editing ? (
        <SynonymDialog
          synonym={editing}
          term={adding ?? undefined}
          onClose={() => {
            setAdding(null);
            setEditing(null);
          }}
          onSaved={() => {
            setAdding(null);
            setEditing(null);
            void queryClient.invalidateQueries({ queryKey: searchKeys.all });
          }}
        />
      ) : null}
    </>
  );
}

/* --------------------------------------------------------------- synonyms */

export function SynonymsScreen() {
  return (
    <SearchGuard area="synonyms">
      <Synonyms />
    </SearchGuard>
  );
}

function Synonyms() {
  const queryClient = useQueryClient();
  const params = useListParams<never>({ filters: [], defaultSort: 'term', defaultOrder: 'asc' });
  const [editing, setEditing] = useState<SynonymRow | 'new' | null>(null);
  const [removing, setRemoving] = useState<SynonymRow | null>(null);
  const query = { page: params.page, limit: params.limit };
  const synonyms = useQuery({
    queryKey: searchKeys.synonyms(query),
    queryFn: ({ signal }) => searchApi.synonyms(query, signal),
    ...cachePolicy.list,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: searchKeys.all });
  const columns: DataTableColumn<SynonymRow>[] = [
    {
      id: 'term',
      meta: { label: 'Search for', pinned: true, mobile: 'title' },
      header: 'Search for',
      cell: ({ row }) => <span className="font-medium">{row.original.term}</span>,
    },
    {
      id: 'synonyms',
      meta: { label: 'Also finds', mobile: 'detail' },
      header: 'Also finds',
      cell: ({ row }) => row.original.synonyms.join(', '),
    },
    {
      id: 'direction',
      meta: { label: 'Direction', mobile: 'detail' },
      header: 'Direction',
      cell: ({ row }) => (row.original.isTwoWay ? 'Both ways' : 'One way'),
    },
    {
      id: 'status',
      meta: { label: 'Status', mobile: 'detail' },
      header: 'Status',
      cell: ({ row }) => (
        <Badge tone={row.original.isActive ? 'success' : 'neutral'}>
          {row.original.isActive ? 'Active' : 'Off'}
        </Badge>
      ),
    },
    {
      id: 'actions',
      meta: { label: 'Actions', align: 'right', mobile: 'detail' },
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${row.original.term}`}>
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setEditing(row.original)}>Edit</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onSelect={() => setRemoving(row.original)}
            >
              Delete…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];
  return (
    <>
      <PageHeader
        title="Synonyms"
        description="Words that should find the same products. Changes apply to new searches at once."
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus aria-hidden />
            New synonyms
          </Button>
        }
      />
      <DataTable
        label="Synonyms"
        columns={columns}
        query={synonyms}
        getRowId={(row) => row.term}
        onPageChange={params.setPage}
        onLimitChange={params.setLimit}
        preferenceKey="synonyms"
        empty={
          <EmptyState
            icon={ListTree}
            title="No synonyms yet"
            description="Add one, e.g. couch → sofa."
          />
        }
      />
      <div className="mt-6">
        <SearchTest />
      </div>
      {editing ? (
        <SynonymDialog
          synonym={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            refresh();
            setEditing(null);
          }}
        />
      ) : null}
      {removing ? (
        <LazyConfirmDialog
          open
          onOpenChange={(o) => (o ? undefined : setRemoving(null))}
          title={`Delete the synonyms for "${removing.term}"?`}
          description="Searches for these words stop finding each other's products."
          confirmLabel="Delete synonyms"
          level="destructive"
          onConfirm={async () => {
            await searchApi.removeSynonym(removing.term);
            refresh();
            notifySuccess('Synonyms deleted');
          }}
        />
      ) : null}
    </>
  );
}
