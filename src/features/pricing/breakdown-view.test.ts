import { describe, expect, it } from 'vitest';

import type { PriceComponent } from '@shared/types/pricing';

import { deliveryText } from './breakdown-view';

const ship = (amountPaise: number): PriceComponent =>
  ({ code: 'SHIP_STANDARD', label: 'Delivery', kind: 'SHIPPING', amountPaise }) as PriceComponent;

describe('the delivery line of a breakdown (BC-44, 1fd85fd)', () => {
  it('reads Free when the delivery component costs nothing, else its amount', () => {
    expect(deliveryText({ components: [ship(0)], shippingPaise: 0 })).toBe('Free');
    expect(deliveryText({ components: [ship(49_900)], shippingPaise: 49_900 })).toMatch(/499/);
    expect(deliveryText({ components: [], shippingPaise: 0 })).not.toBe('Free');
  });
});
