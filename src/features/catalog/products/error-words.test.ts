import { describe, expect, it } from 'vitest';

import { describeError } from '@/lib/api/error-messages';
import { ApiError } from '@/lib/api/errors';

// The screens get these words through the products API module, and so does this test.
import './api';

const refusal = (status: number, code: string, message: string, details: unknown = null) =>
  new ApiError({ status, code, message, details, requestId: 'req-1', method: 'POST', path: '/x' });

/** Backend Part F's product refusals (B0, ADM-04): [status, code, the API's sentence, details, title, words]. */
const PART_F: readonly (readonly [number, string, string, unknown, string, string])[] = [
  [
    409,
    'PRODUCT_DELETED',
    'Restore this product before unpublishing it',
    { id: 'prd_1' },
    'Product in the trash',
    'Restore this product before unpublishing it.',
  ],
  [
    409,
    'PRODUCT_DELETED',
    'Restore this product before publishing it',
    { id: 'prd_1' },
    'Product in the trash',
    'Restore this product before publishing it.',
  ],
  [
    409,
    'DEFAULT_VARIANT_INACTIVE',
    'Switch this variant on before you make it the default',
    { variantId: 'var_1', sku: 'OAK-1', field: 'isDefault' },
    'Variant switched off',
    'Switch this variant on before you make it the default',
  ],
  [
    409,
    'DEFAULT_VARIANT_REQUIRED',
    'This is the only variant a shopper can buy: switch on or add another before you remove it or take away its default',
    { productId: 'prd_1', variantId: 'var_1', sku: 'OAK-1' },
    'The only variant for sale',
    'This is the only variant a shopper can buy: switch on or add another before you remove it or take away its default',
  ],
  [
    409,
    'SLUG_REDIRECT_CONFLICT',
    '"oak-table" already redirects to "oak-table-v2"',
    { entityType: 'PRODUCT', slug: 'oak-table', redirectsTo: 'oak-table-v2', field: 'slug' },
    'That address still leads elsewhere',
    'That slug still leads to another product. Choose another.',
  ],
];

describe('Part F product refusals (B0, ADM-04)', () => {
  it.each(PART_F)('words %i %s for staff', (status, code, sentence, details, title, text) => {
    const shown = describeError(refusal(status, code, sentence, details));
    expect(shown.title).toBe(title);
    expect(shown.message).toBe(text);
  });
});
