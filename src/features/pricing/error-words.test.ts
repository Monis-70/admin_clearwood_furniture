import { describe, expect, it } from 'vitest';

import { describeError } from '@/lib/api/error-messages';
import { ApiError } from '@/lib/api/errors';

// Coupons and customer groups load these words through the promotions API module.
import './promotions-api';

const refusal = (status: number, code: string, message: string, details: unknown = null) =>
  new ApiError({ status, code, message, details, requestId: 'req-1', method: 'PATCH', path: '/x' });

/** Backend Parts D and F's pricing refusals (B0, ADM-04): [status, code, the API's sentence, details, title, words]. */
const PRICING: readonly (readonly [number, string, string, unknown, string, string])[] = [
  [
    409,
    'GROUP_IS_DEFAULT',
    'Retail is the default customer group.',
    { id: 'grp_1', code: 'RETAIL', name: 'Retail', field: 'isDefault' },
    'Default customer group',
    'Retail is the default group: customers in no group are priced as it. Make another group the default first.',
  ],
  [
    409,
    'COUPON_CODES_EXHAUSTED',
    'Could not draw enough free codes with prefix DIWALI.',
    { field: 'prefix', prefix: 'DIWALI' },
    'Prefix used up',
    'Too many codes with this prefix are already taken, so none were created. Choose a different prefix and generate again.',
  ],
  [
    422,
    'DISCOUNT_RULE_UNSUPPORTED',
    'A LINE rule cannot give free shipping.',
    { field: 'scope', scope: 'LINE', action: 'FREE_SHIPPING' },
    'Not for single items',
    'Free delivery is for the whole order: choose “the whole cart”, or remove the free delivery.',
  ],
  [
    422,
    'TAX_CLASS_UNKNOWN',
    'No tax class has that code. Choose one of the tax classes.',
    { field: 'shippingTaxClassCode', code: 'GST_99' },
    'Unknown tax class',
    'No tax class has that code. Choose one of the tax classes.',
  ],
];

describe('Pricing refusals of backend Parts D and F (B0, ADM-04)', () => {
  it.each(PRICING)('words %i %s for staff', (status, code, sentence, details, title, text) => {
    const shown = describeError(refusal(status, code, sentence, details));
    expect(shown.title).toBe(title);
    expect(shown.message).toBe(text);
  });
});
