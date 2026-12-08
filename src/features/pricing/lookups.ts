'use client';

import { useQuery } from '@tanstack/react-query';

import { pricingRoutes } from '@/lib/api/routes/pricing';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { customerGroupsApi, promotionsKeys } from './promotions-api';

/** Customer groups for pickers; empty (never requested) without `order.customer.read`. */
export function useCustomerGroupOptions(wanted = true) {
  const { canCall } = usePermissions();
  return useQuery({
    queryKey: promotionsKeys.groupList({ all: true }),
    queryFn: ({ signal }) => customerGroupsApi.all(signal),
    enabled: wanted && canCall(pricingRoutes.customerGroups),
    ...cachePolicy.reference,
  });
}

export const CHANNEL_LABELS: Record<string, string> = {
  ALL: 'Every channel',
  WEB: 'Website',
  APP: 'App',
  STORE: 'Showroom',
  B2B: 'Business (B2B)',
};

export const CONDITIONS: Record<string, { label: string; unit: string }> = {
  PRICE: { label: 'Cart value', unit: '₹' },
  WEIGHT: { label: 'Weight', unit: 'grams' },
  ITEM_COUNT: { label: 'Number of items', unit: 'items' },
};

/**
 * What a priority number does, per kind, as the backend uses it (UX-69), said the same way
 * everywhere: either every match applies in order, or one wins, and which end of the numbers
 * comes first. Price rules and automatic discounts are sorted ascending and all apply; a price list,
 * a customer group and the fallback zone are chosen highest first; a delivery rate lowest first.
 */
export const PRIORITY_WORDS = {
  priceRule: 'Every matching rule applies, the lowest number first.',
  discountRule:
    'Every matching rule applies, the lowest number first; a rule can stop the ones after it.',
  priceList: 'One list prices a product: when several could, the highest number wins.',
  customerGroup: 'A customer in several groups is priced by one: the highest number wins.',
  shippingZone: 'A pincode no zone lists goes to one active zone: the highest number wins.',
  shippingRate: 'One rate prices the delivery: when several fit the cart, the lowest number wins.',
} as const;

export const SHIPPING_METHOD_LABELS: Record<string, string> = {
  STANDARD: 'Standard delivery',
  EXPRESS: 'Express delivery',
  WHITE_GLOVE: 'White-glove delivery',
  SELF_PICKUP: 'Pickup from a store',
};

export const percent = (bp: number | null | undefined) =>
  bp === null || bp === undefined
    ? '—'
    : `${(bp / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;

export const bpInput = (bp: number | null | undefined): string =>
  bp === null || bp === undefined ? '' : String(bp / 100);
