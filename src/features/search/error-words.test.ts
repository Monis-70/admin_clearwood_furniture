import { describe, expect, it } from 'vitest';

import { describeError } from '@/lib/api/error-messages';
import { ApiError } from '@/lib/api/errors';

// The search screens get these words through the search API module, and so does this test.
import './api';

describe('a popularity recompute asked for while one runs (B0, ADM-04)', () => {
  it('shows the API sentence as sent, as something to wait for', () => {
    const sentence =
      'Popularity scores are being recomputed right now. Try again in a few minutes.';
    const shown = describeError(
      new ApiError({
        status: 409,
        code: 'POPULARITY_RECOMPUTE_RUNNING',
        message: sentence,
        requestId: 'req-1',
        method: 'POST',
        path: '/admin/search/popularity/recompute',
        retryAfterSeconds: 60,
      }),
    );
    expect(shown.title).toBe('Already running');
    expect(shown.message).toBe(sentence);
    expect(shown.action).toBe('wait');
  });
});
