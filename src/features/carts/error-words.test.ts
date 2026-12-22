import { describe, expect, it } from 'vitest';

import { describeError } from '@/lib/api/error-messages';
import { ApiError } from '@/lib/api/errors';

// The cart screens get these words through the carts API module, and so does this test.
import './api';

describe('the cart clean-up refusal (B0, ADM-04)', () => {
  it('says a clean-up is already running, once', () => {
    const shown = describeError(
      new ApiError({
        status: 409,
        code: 'CART_CLEANUP_RUNNING',
        message: 'A cart clean-up is running.',
        requestId: 'req-1',
        method: 'POST',
        path: '/admin/carts/cleanup',
        retryAfterSeconds: 120,
      }),
    );
    expect(shown.title).toBe('Clean-up already running');
    expect(shown.message).toBe(
      'The cart clean-up is running right now. Try again in a few minutes.',
    );
  });
});
