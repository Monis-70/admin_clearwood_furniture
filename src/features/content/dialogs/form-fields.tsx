'use client';

import { useQueries } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useController, type FieldPath, type FieldValues } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { ImageField } from '@/features/media/image-field';
import { catalogRoutes } from '@/lib/api/routes/catalog';
import { productsRoutes } from '@/lib/api/routes/products';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { ProductSearch } from '../../catalog/product-search';
import { productKeys, productsApi } from '../../catalog/products/api';

/** One image of a content record: upload a new one or choose from the library, with a preview. */
export function MediaField<T extends FieldValues>({
  name,
  label,
  description,
}: {
  name: FieldPath<T>;
  label: string;
  description?: string;
}) {
  return <ImageField<T> name={name} label={label} description={description} />;
}

/** Several choices from a known list, stored as an array of values. */
export function ChecklistField<T extends FieldValues>({
  name,
  label,
  description,
  choices,
  emptyText = 'Nothing to choose from yet.',
}: {
  name: FieldPath<T>;
  label: string;
  description?: ReactNode;
  /** `off` is the choice's state when it is switched off or deleted (UX-52), shown beside it. */
  choices: readonly { value: string; label: string; off?: string }[];
  emptyText?: string;
}) {
  const { field } = useController<T>({ name });
  const value = (field.value as string[] | undefined) ?? [];
  const known = new Set(choices.map((c) => c.value));
  const unknown = value.filter((v) => !known.has(v));
  const toggle = (v: string) =>
    field.onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-sm font-medium">{label}</legend>
      {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      {choices.length === 0 && unknown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <div className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-md border p-2">
          {choices.map((c) => (
            <label key={c.value} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={value.includes(c.value)}
                disabled={field.disabled}
                onChange={() => toggle(c.value)}
              />
              {c.label}
              {c.off ? (
                <>
                  {' '}
                  <span className="text-muted-foreground">({c.off})</span>
                </>
              ) : null}
            </label>
          ))}
          {unknown.map((v) => (
            <label key={v} className="flex items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked
                disabled={field.disabled}
                onChange={() => toggle(v)}
              />
              Not found (deleted, or hidden from your role)
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

/** Names for product ids: picked ones are known, the rest are read from the API. */
function useProductNames(ids: readonly string[], picked: Readonly<Record<string, string>>) {
  const { canCall } = usePermissions();
  const canRead = canCall(productsRoutes.get);
  const missing = ids.filter((id) => !picked[id]);
  const results = useQueries({
    queries: missing.map((id) => ({
      queryKey: productKeys.detail(id),
      queryFn: ({ signal }: { signal: AbortSignal }) => productsApi.get(id, signal),
      enabled: canRead,
      ...cachePolicy.detail,
    })),
  });
  const byId = new Map(missing.map((id, index) => [id, results[index]]));
  return (id: string): string => {
    const result = byId.get(id);
    return (
      picked[id] ??
      result?.data?.name ??
      (result?.error ? 'Product not found' : canRead ? 'Loading…' : 'A product')
    );
  };
}

/** Products found by name or SKU, stored as an array of ids and shown by name. */
export function ProductListField<T extends FieldValues>({
  name,
  label,
  description,
  max,
}: {
  name: FieldPath<T>;
  label: string;
  description?: ReactNode;
  max: number;
}) {
  const { canCall } = usePermissions();
  const { field } = useController<T>({ name });
  const ids = (field.value as string[] | undefined) ?? [];
  const [picked, setPicked] = useState<Record<string, string>>({});
  const nameOf = useProductNames(ids, picked);
  const editable = !field.disabled;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium">
        {label}
        <span className="font-normal text-muted-foreground"> (up to {max})</span>
      </legend>
      {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      {ids.length > 0 ? (
        <ul aria-label={label} className="flex flex-col divide-y rounded-md border text-sm">
          {ids.map((id) => (
            <li key={id} className="flex items-center gap-2 px-2 py-1">
              <span className="min-w-0 flex-1 truncate">{nameOf(id)}</span>
              {editable ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${nameOf(id)}`}
                  onClick={() => field.onChange(ids.filter((other) => other !== id))}
                >
                  <Trash2 aria-hidden />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {editable && ids.length < max ? (
        canCall(catalogRoutes.products) ? (
          <ProductSearch
            label={`Add to ${label.toLowerCase()}`}
            actionLabel="Add"
            exclude={new Set(ids)}
            onPick={(product) => {
              setPicked((current) => ({ ...current, [product.id]: product.name }));
              field.onChange([...ids, product.id]);
            }}
          />
        ) : (
          <p className="text-sm text-muted-foreground">Products are not available to your role.</p>
        )
      ) : null}
    </fieldset>
  );
}

/** One product found by name or SKU, stored as its id ('' for none) and shown by name. */
export function ProductField<T extends FieldValues>({
  name,
  label,
  description,
}: {
  name: FieldPath<T>;
  label: string;
  description?: ReactNode;
}) {
  const { canCall } = usePermissions();
  const { field } = useController<T>({ name });
  const id = (field.value as string | null | undefined) ?? '';
  const [picked, setPicked] = useState<Record<string, string>>({});
  const nameOf = useProductNames(id ? [id] : [], picked);
  const editable = !field.disabled;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium">{label}</legend>
      {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      {id ? (
        <div className="flex items-center gap-2 rounded-md border px-2 py-1 text-sm">
          <span className="min-w-0 flex-1 truncate">{nameOf(id)}</span>
          {editable ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Remove ${nameOf(id)}`}
              onClick={() => field.onChange('')}
            >
              Remove
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">None chosen.</p>
      )}
      {editable ? (
        canCall(catalogRoutes.products) ? (
          <ProductSearch
            label={id ? 'Choose another product' : 'Find a product'}
            exclude={new Set(id ? [id] : [])}
            onPick={(product) => {
              setPicked((current) => ({ ...current, [product.id]: product.name }));
              field.onChange(product.id);
            }}
          />
        ) : (
          <p className="text-sm text-muted-foreground">Products are not available to your role.</p>
        )
      ) : null}
    </fieldset>
  );
}
