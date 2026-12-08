import { describe, expect, it } from 'vitest';

import type { RateRow } from './delivery-api';
import { describeRate, etaText, kilograms } from './delivery-model';

const rate = (over: Partial<RateRow>): RateRow =>
  ({
    id: 'r_1',
    zoneId: 'z_1',
    method: 'STANDARD',
    name: 'Standard',
    conditionType: 'PRICE',
    minValue: null,
    maxValue: null,
    basePaise: 0,
    perUnitPaise: null,
    freeAbovePaise: null,
    etaMinDays: null,
    etaMaxDays: null,
    isActive: true,
    priority: 100,
    version: 1,
    updatedAt: '',
    ...over,
  }) as RateRow;

describe('delivery rates in words (UX-67)', () => {
  it('says "Free", never "₹0", and drops a free-above beside it', () => {
    expect(describeRate(rate({ basePaise: 0, freeAbovePaise: 5_000_000 }))).toBe('Free');
    expect(describeRate(rate({ basePaise: 0, perUnitPaise: 5_000 }))).toBe(
      'Free for one item, ₹50 for each item after the first',
    );
    expect(describeRate(rate({ basePaise: 99_900, perUnitPaise: 5_000 }))).toBe(
      '₹999 + ₹50 for each item after the first',
    );
  });

  it('counts items in the singular for one, weighs in kg and formats counts', () => {
    expect(
      describeRate(
        rate({ basePaise: 49_900, conditionType: 'ITEM_COUNT', minValue: 1, maxValue: 1_000 }),
      ),
    ).toBe('₹499 for number of items from 1 item up to 1,000 items');
    expect(
      describeRate(
        rate({ basePaise: 149_900, conditionType: 'WEIGHT', minValue: 2_500, maxValue: 20_000 }),
      ),
    ).toBe('₹1,499 for weight from 2.5 kg up to 20 kg');
    expect(kilograms(750)).toBe('0.75 kg');
  });

  it('says delivery times as people do', () => {
    expect(etaText(1, 1)).toBe('1 day');
    expect(etaText(3, 7)).toBe('3–7 days');
    expect(etaText(null, 7)).toBe('up to 7 days');
    expect(etaText(2, null)).toBe('from 2 days');
    expect(etaText(0, 0)).toBe('same day');
    expect(etaText(null, null)).toBe('');
    expect(describeRate(rate({ basePaise: 99_900, etaMinDays: 1, etaMaxDays: 1 }))).toBe(
      '₹999, 1 day',
    );
  });
});
