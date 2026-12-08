'use client';

import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';

import type { AdminProductSummaryDto } from '@shared/types/catalogAdmin';

import { SearchInput } from '@/components/patterns/data-table/search-input';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cachePolicy } from '@/lib/query/policies';

import { catalogApi, catalogKeys, type ProductListQuery } from '../catalog/api';
import { publicationOf } from '../catalog/model';

export interface PickedProduct {
  id: string;
  name: string;
  sku: string;
}

/**
 * Search the catalog by name or SKU and pick one product; the list is the API's, nothing cached
 * here. Each result shows its publication (UX-52); one the caller can't use (`refusal`) is
 * disabled, with the reason beside it.
 */
export function ProductPicker({
  label = 'Find a product by name or SKU',
  onPick,
  exclude = [],
  actionLabel = 'Choose',
  refusal,
}: {
  label?: string;
  onPick(product: PickedProduct): void;
  exclude?: readonly string[];
  actionLabel?: string;
  /** Why the caller can't use this product, or null when it can. */
  refusal?(product: AdminProductSummaryDto): string | null;
}) {
  const base = useId();
  const [term, setTerm] = useState('');
  const [typed, setTyped] = useState('');
  const query: ProductListQuery = { page: 1, limit: 8, order: 'asc', sort: 'name', q: term };
  const results = useQuery({
    queryKey: catalogKeys.products(query),
    queryFn: ({ signal }) => catalogApi.products(query, signal),
    enabled: term.length >= 2,
    ...cachePolicy.list,
  });
  // While a new term waits for its debounce or its answer, the previous term's products are not
  // offered: a click would pick the wrong one.
  const searching = typed.trim() !== term || results.isPending || results.isPlaceholderData;
  const items: AdminProductSummaryDto[] = (results.data?.items ?? []).filter(
    (p) => !exclude.includes(p.id),
  );

  return (
    <div className="flex flex-col gap-2">
      <SearchInput
        value={term}
        onSearch={setTerm}
        onTextChange={setTyped}
        label={label}
        placeholder={label}
        minLength={2}
      />
      {term.length >= 2 && typed.trim().length >= 2 ? (
        <ul className="flex flex-col divide-y rounded-md border" aria-label="Matching products">
          {searching ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">Searching…</li>
          ) : results.error ? (
            <li className="px-3 py-2 text-sm text-destructive">The search failed. Try again.</li>
          ) : items.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">No product matches.</li>
          ) : (
            items.map((p) => {
              const state = publicationOf(p.publication);
              const refused = refusal?.(p) ?? null;
              const reasonId = `${base}-${p.id}`;
              return (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
                >
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{p.name}</span>{' '}
                    <span className="font-mono text-xs text-muted-foreground">{p.sku}</span>
                  </span>
                  <Badge tone={state.tone}>{state.label}</Badge>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={`${actionLabel} ${p.name}`}
                    aria-describedby={refused ? reasonId : undefined}
                    disabled={refused !== null}
                    onClick={() => onPick({ id: p.id, name: p.name, sku: p.sku })}
                  >
                    {actionLabel}
                  </Button>
                  {refused ? (
                    <p id={reasonId} className="basis-full text-xs text-muted-foreground">
                      {refused}
                    </p>
                  ) : null}
                </li>
              );
            })
          )}
        </ul>
      ) : null}
    </div>
  );
}
