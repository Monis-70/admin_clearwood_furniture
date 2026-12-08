import { formatCount, formatNumber } from '@/lib/format/datetime';

import { formatRupees } from '../catalog/model';

import type { RateRow } from './delivery-api';
import { CONDITIONS } from './lookups';

const decimals = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

/** Grams, as the API stores weights, read in kilograms: 2500 → "2.5 kg". */
export const kilograms = (grams: number) => `${decimals.format(grams / 1000)} kg`;

/** Delivery time in words (UX-67): "1 day", "3–7 days", "up to 7 days", "same day". */
export function etaText(min: number | null, max: number | null): string {
  const days = (n: number) => (n === 0 ? 'same day' : formatCount(n, 'day'));
  if (min !== null && max !== null) return min === max ? days(min) : `${min}–${max} days`;
  if (max !== null) return max === 0 ? 'same day' : `up to ${days(max)}`;
  if (min !== null) return min === 0 ? 'from the same day' : `from ${days(min)}`;
  return '';
}

/**
 * A rate as checkout charges it (UX-67): "Free" when nothing is charged, never "₹0"; the charge for
 * each item after the first (the pricing engine adds it once per item beyond the first); bounds in
 * their own unit (₹, kg, "1 item"); the delivery time in words.
 */
export function describeRate(rate: RateRow): string {
  const condition = CONDITIONS[rate.conditionType];
  const bound = (value: number) =>
    rate.conditionType === 'PRICE'
      ? formatRupees(value)
      : rate.conditionType === 'WEIGHT'
        ? kilograms(value)
        : rate.conditionType === 'ITEM_COUNT'
          ? formatCount(value, 'item')
          : formatNumber(value);
  const extra = rate.perUnitPaise
    ? `${formatRupees(rate.perUnitPaise)} for each item after the first`
    : '';
  const charge =
    rate.basePaise === 0
      ? extra
        ? `Free for one item, ${extra}`
        : 'Free'
      : `${formatRupees(rate.basePaise)}${extra ? ` + ${extra}` : ''}`;
  const range =
    rate.minValue !== null || rate.maxValue !== null
      ? ` for ${condition?.label.toLowerCase() ?? 'value'}${
          rate.minValue !== null ? ` from ${bound(rate.minValue)}` : ''
        }${rate.maxValue !== null ? ` up to ${bound(rate.maxValue)}` : ''}`
      : '';
  const free =
    rate.freeAbovePaise && charge !== 'Free'
      ? `, free above ${formatRupees(rate.freeAbovePaise)}`
      : '';
  const eta = etaText(rate.etaMinDays, rate.etaMaxDays);
  return `${charge}${range}${free}${eta ? `, ${eta}` : ''}`;
}
