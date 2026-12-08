'use client';

import { useQuery } from '@tanstack/react-query';

import { catalogRoutes } from '@/lib/api/routes/catalog';
import { contentRoutes } from '@/lib/api/routes/content';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { catalogApi, catalogKeys } from '../catalog/api';
import {
  categoryTrail,
  flattenTree,
  useBrandOptions,
  useCategoryOptions,
} from '../catalog/lookups';

import { contentApi, contentKeys } from './api';

export interface Choice {
  value: string;
  label: string;
  /** Its state when the read says it is switched off or deleted ("switched off"); else unset. */
  off?: string;
}

const offOf = (row: { isActive: boolean; deletedAt?: string | null }) =>
  row.deletedAt ? { off: 'deleted' } : row.isActive ? {} : { off: 'switched off' };

/** "Summer Edit (switched off)": the choice with its state, where it is only shown. */
export function choiceText(choice: Choice): string {
  return choice.off ? `${choice.label} (${choice.off})` : choice.label;
}

/**
 * Options for a target the API takes only while it is live (UX-52): menu items on save, page
 * blocks on publish. A switched-off or deleted one is listed with its state but cannot be chosen,
 * unless it is the one already stored.
 */
export function liveOptions(choices: readonly Choice[], stored?: unknown) {
  return choices.map((choice) => ({
    value: choice.value,
    label: choiceText(choice),
    disabled: Boolean(choice.off) && choice.value !== stored,
  }));
}

/**
 * Why a page can't show this product, or null when it can (UX-52). Publishing a page refuses a
 * product whose status is not ACTIVE (BLOCK_REFERENCE_MISSING); a scheduled product is ACTIVE.
 */
export function pageProductRefusal(product: { publication: string }): string | null {
  if (product.publication === 'DRAFT') return 'Not published yet: a page can show it once it is.';
  if (product.publication === 'ARCHIVED') return 'Archived: a page cannot show it.';
  return null;
}

/** Categories as "Parent › Child" choices; empty without catalog.category.read. */
export function useCategoryChoices(): Choice[] {
  const tree = useCategoryOptions();
  const all = tree.data ?? [];
  return flattenTree(all).map((c) => ({
    value: c.id,
    label: categoryTrail(all, c.id),
    ...offOf(c),
  }));
}

/** The first 100 collections by name; empty without catalog.collection.read. */
export function useCollectionChoices(): Choice[] {
  const { canCall } = usePermissions();
  const query = { page: 1, limit: 100, sort: 'name', order: 'asc' as const };
  const list = useQuery({
    queryKey: [...catalogKeys.all, 'collections', query],
    queryFn: ({ signal }) => catalogApi.collections(query, signal),
    enabled: canCall(catalogRoutes.collections),
    ...cachePolicy.reference,
  });
  return (list.data?.items ?? []).map((c) => ({ value: c.id, label: c.name, ...offOf(c) }));
}

export function useBrandChoices(): Choice[] {
  const brands = useBrandOptions();
  return (brands.data ?? []).map((b) => ({ value: b.id, label: b.name }));
}

export function useFaqChoices(): Choice[] {
  const { canCall } = usePermissions();
  const list = useQuery({
    queryKey: contentKeys.faqs(),
    queryFn: ({ signal }) => contentApi.faqs(signal),
    enabled: canCall(contentRoutes.faqs),
    ...cachePolicy.reference,
  });
  return (list.data ?? []).map((f) => ({ value: f.id, label: f.question, ...offOf(f) }));
}

export function useTestimonialChoices(): Choice[] {
  const { canCall } = usePermissions();
  const list = useQuery({
    queryKey: contentKeys.testimonials(),
    queryFn: ({ signal }) => contentApi.testimonials(signal),
    enabled: canCall(contentRoutes.testimonials),
    ...cachePolicy.reference,
  });
  return (list.data ?? []).map((t) => ({
    value: t.id,
    label: `${t.authorName}: ${t.quote.slice(0, 60)}`,
  }));
}

export function useStoreChoices(): Choice[] {
  const { canCall } = usePermissions();
  const list = useQuery({
    queryKey: contentKeys.stores(),
    queryFn: ({ signal }) => contentApi.stores(signal),
    enabled: canCall(contentRoutes.stores),
    ...cachePolicy.reference,
  });
  return (list.data ?? []).map((s) => ({ value: s.id, label: `${s.name}, ${s.city}` }));
}
