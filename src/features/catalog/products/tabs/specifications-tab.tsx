'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useMemo, useState, type ReactNode } from 'react';

import type { ProductAttributeValuesInput } from '@shared/schemas/catalogAdmin';
import type { ResolvedCategoryAttributeDto } from '@shared/types/catalog';
import type { AdminProductDetailDto } from '@shared/types/catalogAdmin';

import { FormAlert } from '@/components/patterns/form/form-alert';
import { useUnsavedChangesGuard } from '@/components/patterns/form/use-unsaved-changes-guard';
import {
  EmptyState,
  ErrorState,
  PermissionNotice,
  SectionLoader,
} from '@/components/patterns/states';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { productAttributeValuesLimits } from '@/config/limits/catalogAdmin';
import { hasCode } from '@/lib/api/errors';
import { categoriesRoutes } from '@/lib/api/routes/categories';
import { productsRoutes } from '@/lib/api/routes/products';
import { notifySuccess } from '@/lib/notify';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';
import { cn } from '@/lib/utils';

import { useAttributeOptions, useCategoryOptions } from '../../lookups';
import { categoriesApi, taxonomyKeys, type AttributeRow } from '../../taxonomy/api';
import { productsApi, productKeys } from '../api';
import { productHref } from '../href';

type Entry = ProductAttributeValuesInput['values'][number];
type Slot = { valueIds: string[]; text: string; number: string; bool: '' | 'yes' | 'no' };
type Draft = Record<string, Slot>;

const EMPTY: Slot = { valueIds: [], text: '', number: '', bool: '' };

const CHOICE = new Set(['SELECT', 'SWATCH_COLOR', 'SWATCH_IMAGE']);
const YES_NO = [
  { id: 'yes', label: 'Yes' },
  { id: 'no', label: 'No' },
] as const;

/**
 * One answer from a few (UX-48): radio choices, never a "Not set" option; Clear takes the answer
 * back. The group is named by the field's label and carries `aria-invalid` when the API refused it.
 */
function ChoiceGroup({
  id,
  name,
  label,
  options,
  value,
  disabled,
  invalid,
  onChange,
}: {
  id: string;
  name: string;
  label: ReactNode;
  options: readonly { id: string; label: string }[];
  value: string;
  disabled: boolean;
  invalid: boolean;
  onChange(next: string): void;
}) {
  return (
    <>
      <span id={`${id}-label`} className="text-sm font-medium">
        {label}
      </span>
      <div
        role="radiogroup"
        aria-labelledby={`${id}-label`}
        aria-invalid={invalid || undefined}
        className="flex flex-wrap items-center gap-2"
      >
        {options.map((option) => (
          <label
            key={option.id}
            className={cn(
              'flex min-h-11 items-center gap-2 rounded-md border px-3 py-1.5 text-sm lg:min-h-9',
              'has-[:checked]:border-primary has-[:checked]:bg-primary/10',
              disabled ? 'opacity-60' : 'cursor-pointer',
            )}
          >
            <input
              type="radio"
              name={id}
              className="size-4 accent-primary"
              checked={value === option.id}
              disabled={disabled}
              onChange={() => onChange(option.id)}
            />
            {option.label}
          </label>
        ))}
        {value && !disabled ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Clear ${name}`}
            onClick={() => onChange('')}
          >
            Clear
          </Button>
        ) : null}
      </div>
    </>
  );
}

function toDraft(product: AdminProductDetailDto): Draft {
  const draft: Draft = {};
  for (const value of product.attributeValues) {
    const entry = (draft[value.attributeId] ??= { ...EMPTY, valueIds: [] });
    if (value.attributeValueId) entry.valueIds.push(value.attributeValueId);
    if (value.valueText !== null) entry.text = value.valueText;
    if (value.valueNumber !== null) entry.number = String(value.valueNumber);
    if (value.valueBoolean !== null) entry.bool = value.valueBoolean ? 'yes' : 'no';
  }
  return draft;
}

function toEntries(draft: Draft): { entries: Entry[]; invalid: string[] } {
  const entries: Entry[] = [];
  const invalid: string[] = [];
  let position = 0;
  for (const [attributeId, entry] of Object.entries(draft)) {
    for (const valueId of entry.valueIds) {
      entries.push({ attributeId, attributeValueId: valueId, position: position++ });
    }
    if (entry.text.trim())
      entries.push({ attributeId, valueText: entry.text.trim(), position: position++ });
    if (entry.number.trim()) {
      if (/^-?\d+$/.test(entry.number.trim())) {
        entries.push({
          attributeId,
          valueNumber: Number(entry.number.trim()),
          position: position++,
        });
      } else invalid.push(attributeId);
    }
    if (entry.bool)
      entries.push({ attributeId, valueBoolean: entry.bool === 'yes', position: position++ });
  }
  return { entries, invalid };
}

const hasValue = (slot: Slot | undefined): boolean =>
  Boolean(
    slot && (slot.valueIds.length > 0 || slot.text.trim() || slot.number.trim() || slot.bool),
  );

/** The attributes a refused save named (422 INVALID_CATEGORY_ATTRIBUTES `details.attributeIds`). */
function refusedIds(error: unknown): Set<string> {
  if (!hasCode(error, 'INVALID_CATEGORY_ATTRIBUTES')) return new Set();
  const ids = (error.details as { attributeIds?: unknown } | null)?.attributeIds;
  return new Set(
    Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [],
  );
}

function summarise(slot: Slot, attribute: AttributeRow | undefined): string {
  const parts = slot.valueIds.map(
    (id) => attribute?.values.find((value) => value.id === id)?.label ?? 'Unknown value',
  );
  if (slot.text.trim()) parts.push(slot.text.trim());
  if (slot.number.trim()) {
    parts.push(attribute?.unit ? `${slot.number.trim()} ${attribute.unit}` : slot.number.trim());
  }
  if (slot.bool) parts.push(slot.bool === 'yes' ? 'Yes' : 'No');
  return parts.join(', ');
}

/**
 * Product specifications: one value (or several) per attribute, saved as one set. Only the
 * attributes the primary category resolves (its own links and its parents') are offered; the API
 * refuses a new value for any other with 422 INVALID_CATEGORY_ATTRIBUTES, while values the product
 * already holds are kept (backend 524633b) and only block publishing.
 */
export function SpecificationsTab({ product }: { product: AdminProductDetailDto }) {
  const queryClient = useQueryClient();
  const { canCall } = usePermissions();
  const attributes = useAttributeOptions();
  const tree = useCategoryOptions();
  const primary = product.categories.find((c) => c.isPrimary)?.categoryId ?? null;
  const canRead = canCall(categoriesRoutes.resolvedAttributes);
  const resolved = useQuery({
    queryKey: taxonomyKeys.resolvedAttributes(primary ?? '-'),
    queryFn: ({ signal }) => categoriesApi.resolvedAttributes(primary!, signal),
    enabled: Boolean(primary) && canRead,
    ...cachePolicy.detail,
  });
  const canEdit = canCall(productsRoutes.setAttributeValues) && !product.deletedAt;
  const initial = useMemo(() => toDraft(product), [product]);
  const [draft, setDraft] = useState<Draft>(initial);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useUnsavedChangesGuard(dirty);
  const { entries, invalid } = toEntries(draft);

  const save = useMutation({
    mutationFn: () => productsApi.setAttributeValues(product.id, { values: entries }),
    onSuccess: (next) => {
      queryClient.setQueryData(productKeys.detail(product.id), next);
      notifySuccess('Specifications saved');
    },
    onError: (error) => {
      // The allowed set changed after it loaded (an attribute was unlinked): show the new one.
      if (primary && hasCode(error, 'INVALID_CATEGORY_ATTRIBUTES')) {
        void queryClient.invalidateQueries({ queryKey: taxonomyKeys.resolvedAttributes(primary) });
      }
    },
  });
  const refused = refusedIds(save.error);

  const category = (tree.data ?? []).find((row) => row.id === primary);
  const categoryName = category?.name ?? 'the primary category';
  const nameBySlug = new Map((tree.data ?? []).map((row) => [row.slug, row.name]));
  const attributeById = new Map((attributes.data ?? []).map((row) => [row.id, row]));
  const nameOf = (id: string) => attributeById.get(id)?.name ?? 'Unknown attribute';

  if (!canRead) {
    return <PermissionNotice area="specifications" all={['catalog.attribute.read']} compact />;
  }

  if (!primary) {
    const current = Object.entries(initial).filter(([, slot]) => hasValue(slot));
    return (
      <div className="flex flex-col gap-5">
        <Alert tone="info" title="Choose a primary category in General first">
          The primary category decides which specifications this product can have.{' '}
          <Link href={productHref(product.id, 'general')}>Go to General</Link>
        </Alert>
        {current.length > 0 ? (
          <section aria-labelledby="spec-current" className="rounded-lg border bg-card p-4 sm:p-5">
            <h2 id="spec-current" className="mb-2 text-base font-semibold">
              Current specifications
            </h2>
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
              {current.map(([attributeId, slot]) => (
                <div key={attributeId} className="contents">
                  <dt className="font-medium">{nameOf(attributeId)}</dt>
                  <dd className="text-muted-foreground">
                    {summarise(slot, attributeById.get(attributeId))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}
      </div>
    );
  }

  if (resolved.isPending) return <SectionLoader label="Loading attributes…" />;
  if (resolved.error) {
    return <ErrorState error={resolved.error} onRetry={() => void resolved.refetch()} />;
  }

  const allowed = new Set(resolved.data.map((row) => row.id));
  const foreign = Object.keys(draft).filter((id) => !allowed.has(id) && hasValue(draft[id]));
  // UX-48: what the category requires first, then its groups in the category's order.
  const byGroup = new Map<string, ResolvedCategoryAttributeDto[]>();
  const required = resolved.data.filter((row) => row.isRequiredForCategory);
  if (required.length > 0) byGroup.set(`Required for ${categoryName}`, required);
  for (const row of resolved.data) {
    if (row.isRequiredForCategory) continue;
    const group = row.groupName ?? 'Other';
    byGroup.set(group, [...(byGroup.get(group) ?? []), row]);
  }

  const set = (attributeId: string, patch: Partial<Slot>) =>
    setDraft((current) => ({
      ...current,
      [attributeId]: Object.assign({ ...EMPTY }, current[attributeId], patch),
    }));
  const remove = (attributeId: string) =>
    setDraft((current) => {
      const next = { ...current };
      delete next[attributeId];
      return next;
    });

  return (
    <div className="flex flex-col gap-5">
      <FormAlert
        error={save.error}
        messages={invalid.length > 0 ? ['Numbers must be whole numbers.'] : []}
      />
      {foreign.length > 0 ? (
        <Alert tone="warning" live="off" title={`Not used by ${categoryName}`}>
          <p>
            {foreign.length === 1 ? 'This specification belongs' : 'These specifications belong'} to
            an attribute that is not linked to {categoryName} or its parents. A value the product
            already has is kept when you save, but publishing is refused until you remove{' '}
            {foreign.length === 1 ? 'it' : 'them'} or link the attribute to the category. A new
            value is refused at once.
          </p>
          <ul className="mt-2 flex flex-col divide-y rounded-md border bg-card text-foreground">
            {foreign.map((attributeId) => (
              <li
                key={attributeId}
                className={cn(
                  'flex flex-wrap items-center gap-2 px-3 py-2',
                  refused.has(attributeId) && 'ring-2 ring-danger ring-inset',
                )}
              >
                <span className="font-medium">{nameOf(attributeId)}</span>
                <span className="min-w-0 flex-1 text-muted-foreground">
                  {summarise(draft[attributeId]!, attributeById.get(attributeId))}
                </span>
                {refused.has(attributeId) ? <Badge tone="danger">Refused</Badge> : null}
                {canEdit ? (
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Remove ${nameOf(attributeId)}`}
                    onClick={() => remove(attributeId)}
                  >
                    Remove
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {resolved.data.length === 0 ? (
        <EmptyState
          title={`No attributes are linked to ${categoryName} or its parents`}
          description="Link attributes such as Material or Seat depth to the category; they become the specifications of its products."
          action={
            canCall(categoriesRoutes.linkAttribute) ? (
              <Button asChild variant="outline">
                <Link href={`/catalog/categories?id=${encodeURIComponent(primary)}&tab=attributes`}>
                  Open the category&apos;s attributes
                </Link>
              </Button>
            ) : undefined
          }
          compact
        />
      ) : null}
      {[...byGroup.entries()].map(([group, list]) => (
        <fieldset key={group} className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:p-5">
          <legend className="px-1 text-base font-semibold">{group}</legend>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {list.map((attribute) => {
              const entry = draft[attribute.id] ?? EMPTY;
              const id = `spec-${attribute.id}`;
              const isRefused = refused.has(attribute.id);
              const label = (
                <span className="flex flex-wrap items-center gap-1.5">
                  {attribute.name}
                  {attribute.unit ? (
                    <span className="text-muted-foreground">({attribute.unit})</span>
                  ) : null}
                  {category && attribute.inheritedFrom !== category.slug ? (
                    <span className="text-xs font-normal text-muted-foreground">
                      From {nameBySlug.get(attribute.inheritedFrom) ?? attribute.inheritedFrom}
                    </span>
                  ) : null}
                  {attribute.isRequiredForCategory ? (
                    <Badge tone="warning">Required by category</Badge>
                  ) : null}
                  {isRefused ? <Badge tone="danger">Not allowed for {categoryName}</Badge> : null}
                  {attribute.isVariantDefiningForCategory ? (
                    <Badge tone="outline">Variant option</Badge>
                  ) : null}
                </span>
              );
              // Values deactivated since they were chosen are kept (and named) until changed.
              const values = [
                ...attribute.values.map((value) => ({ id: value.id, label: value.label })),
                ...entry.valueIds
                  .filter((valueId) => !attribute.values.some((value) => value.id === valueId))
                  .map((valueId) => ({
                    id: valueId,
                    label: `${
                      attributeById.get(attribute.id)?.values.find((value) => value.id === valueId)
                        ?.label ?? 'Unknown value'
                    } (inactive)`,
                  })),
              ];
              return (
                <div key={attribute.id} className="flex flex-col gap-1.5">
                  {CHOICE.has(attribute.inputType) ? (
                    <ChoiceGroup
                      id={id}
                      name={attribute.name}
                      label={label}
                      options={values}
                      value={entry.valueIds[0] ?? ''}
                      disabled={!canEdit}
                      invalid={isRefused}
                      onChange={(next) => set(attribute.id, { valueIds: next ? [next] : [] })}
                    />
                  ) : attribute.inputType === 'BOOLEAN' ? (
                    <ChoiceGroup
                      id={id}
                      name={attribute.name}
                      label={label}
                      options={YES_NO}
                      value={entry.bool}
                      disabled={!canEdit}
                      invalid={isRefused}
                      onChange={(next) => set(attribute.id, { bool: next as Slot['bool'] })}
                    />
                  ) : attribute.inputType === 'MULTISELECT' ? (
                    <fieldset>
                      <legend className="mb-1 text-sm font-medium">{label}</legend>
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        {values.map((value) => (
                          <label key={value.id} className="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              className="size-4 accent-primary"
                              disabled={!canEdit}
                              checked={entry.valueIds.includes(value.id)}
                              onChange={(event) =>
                                set(attribute.id, {
                                  valueIds: event.target.checked
                                    ? [...entry.valueIds, value.id]
                                    : entry.valueIds.filter((v) => v !== value.id),
                                })
                              }
                            />
                            {value.label}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  ) : (
                    <>
                      <label htmlFor={id} className="text-sm font-medium">
                        {label}
                      </label>
                      {attribute.inputType === 'NUMBER' ? (
                        <Input
                          id={id}
                          inputMode="numeric"
                          disabled={!canEdit}
                          value={entry.number}
                          aria-invalid={invalid.includes(attribute.id) || isRefused || undefined}
                          onChange={(event) => set(attribute.id, { number: event.target.value })}
                        />
                      ) : attribute.inputType === 'TEXTAREA' ? (
                        <Textarea
                          id={id}
                          rows={3}
                          maxLength={productAttributeValuesLimits.values.valueText}
                          disabled={!canEdit}
                          value={entry.text}
                          aria-invalid={isRefused || undefined}
                          onChange={(event) => set(attribute.id, { text: event.target.value })}
                        />
                      ) : (
                        <Input
                          id={id}
                          maxLength={productAttributeValuesLimits.values.valueText}
                          disabled={!canEdit}
                          value={entry.text}
                          aria-invalid={isRefused || undefined}
                          onChange={(event) => set(attribute.id, { text: event.target.value })}
                        />
                      )}
                    </>
                  )}
                  {attribute.helpText ? (
                    <p className="text-xs text-muted-foreground">{attribute.helpText}</p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
      {canEdit ? (
        <div className="sticky bottom-0 z-10 flex items-center justify-end gap-2 border-t bg-background py-3">
          <span role="status" className="mr-auto text-sm text-muted-foreground">
            {dirty ? 'Unsaved changes' : 'All changes saved'}
          </span>
          <Button
            variant="ghost"
            disabled={!dirty || save.isPending}
            onClick={() => setDraft(initial)}
          >
            Discard
          </Button>
          <Button
            disabled={!dirty || invalid.length > 0}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            Save specifications
          </Button>
        </div>
      ) : null}
    </div>
  );
}
