import { describe, expect, it } from 'vitest';

import { ApiError } from './errors';
import { describeError, errorReference } from './error-messages';

const error = (
  status: number,
  code: string,
  message = 'Server sentence.',
  extra: Partial<ConstructorParameters<typeof ApiError>[0]> = {},
) =>
  new ApiError({
    status,
    code,
    message,
    requestId: 'req-12345678',
    method: 'GET',
    path: '/admin/x',
    ...extra,
  });

describe('describeError', () => {
  it('uses plain language for permission errors instead of the code', () => {
    const result = describeError(
      error(403, 'FORBIDDEN', 'You do not have access to this resource'),
    );
    expect(result.title).toBe("You don't have permission");
    expect(result.message).toContain("You don't have permission to perform this action");
    expect(result.retryable).toBe(false);
  });

  it('keeps human-written domain messages from the API', () => {
    const result = describeError(
      error(
        409,
        'IMPORT_FILE_MISMATCH',
        'This is not the file that was validated. Attach the same file, or validate the new one first.',
      ),
    );
    expect(result.message).toBe(
      'This is not the file that was validated. Attach the same file, or validate the new one first.',
    );
    expect(result.action).toBe('fix-input');
  });

  it('falls back to the server sentence for unknown 4xx codes', () => {
    expect(
      describeError(error(422, 'SOMETHING_NEW_FROM_THE_API', 'Pick a purchasable category.'))
        .message,
    ).toBe('Pick a purchasable category.');
  });

  it('never shows the server sentence for 5xx failures', () => {
    const result = describeError(
      error(500, 'INTERNAL_SERVER_ERROR', 'Something went wrong: stack…'),
    );
    expect(result.message).not.toContain('stack');
    expect(result.retryable).toBe(true);
  });

  it('distinguishes retryable from final failures', () => {
    expect(describeError(error(0, 'NETWORK_ERROR')).retryable).toBe(true);
    expect(describeError(error(0, 'TIMEOUT')).retryable).toBe(true);
    expect(describeError(error(409, 'WRITE_CONFLICT')).retryable).toBe(true);
    expect(describeError(error(422, 'VALIDATION_ERROR')).retryable).toBe(false);
    expect(describeError(error(409, 'STALE_RESOURCE')).retryable).toBe(false);
  });

  it('adds the wait time from Retry-After', () => {
    expect(
      describeError(error(429, 'RATE_LIMITED', 'Too many', { retryAfterSeconds: 42 })).message,
    ).toContain('Try again in 42 seconds.');
    expect(
      describeError(error(429, 'RATE_LIMITED', 'Too many', { retryAfterSeconds: 600 })).message,
    ).toContain('about 10 minutes');
  });

  it('says how long a sign-in cooldown lasts, once, and who can clear it (A-020)', () => {
    const cooldown = (seconds: number) =>
      describeError(
        error(429, 'SIGN_IN_COOLDOWN', 'Too many failed attempts.', {
          retryAfterSeconds: seconds,
          details: { retryAfterSeconds: seconds, until: '2026-12-11T10:12:00.000Z' },
        }),
      );
    expect(cooldown(125).title).toBe('Too many attempts');
    expect(cooldown(125).message).toBe(
      'Too many attempts from this device. Please try again in 3 minutes, or ask a super admin to clear it.',
    );
    expect(cooldown(45).message).toBe(
      'Too many attempts from this device. Please try again in a minute, or ask a super admin to clear it.',
    );
  });

  it('handles non-API errors and aborts', () => {
    expect(describeError(new Error('boom')).title).toBe('Something went wrong');
    expect(describeError(Object.assign(new Error('x'), { name: 'AbortError' })).title).toBe(
      'Cancelled',
    );
  });

  it.each([
    [
      409,
      'IDEMPOTENCY_IN_PROGRESS',
      'This change is already being saved. Wait a moment, then reload to see the result.',
    ],
    [
      409,
      'RETURN_ALREADY_COMPLETING',
      'This return is already being completed. Refresh in a moment.',
    ],
    [
      409,
      'ORDER_CHANGED',
      'This order changed while you were working on it. Reload it and try again.',
    ],
    [404, 'CAPABILITY_OFF', "This isn't switched on for this shop yet."],
    [
      409,
      'CUSTOMER_CLOSED',
      'This customer closed their account, so it can’t be blocked or unblocked.',
    ],
    [
      422,
      'ORDER_NOT_SHIPPABLE',
      'Only a confirmed order that is being prepared, is packed or is on its way can be shipped.',
    ],
    [422, 'SHIPMENT_EMPTY', 'Every item on this order is already in a parcel or was cancelled.'],
    [
      422,
      'SHIPMENT_ITEM_INVALID',
      'An item you chose is no longer on this order. Reload the order and try again.',
    ],
  ])('explains %i %s in the agreed words, not the server sentence', (status, code, text) => {
    const result = describeError(error(status, code, 'Server sentence.'));
    expect(result.message).toBe(text);
    expect(result.retryable).toBe(false);
  });

  it('names an over-shipping refusal and keeps the server sentence, which says what is left', () => {
    const result = describeError(
      error(422, 'SHIPMENT_OVER_QUANTITY', 'Only 1 of OSLO-3 is left to ship'),
    );
    expect(result.title).toBe('More than is left to ship');
    expect(result.message).toBe('Only 1 of OSLO-3 is left to ship');
  });

  it('references the API trace id, else the request id', () => {
    expect(errorReference(error(500, 'X', 'm', { traceId: 'trace-1' }))).toBe('trace-1');
    expect(errorReference(error(0, 'NETWORK_ERROR'))).toBe('req-12345678');
    expect(errorReference(new Error('x'))).toBeNull();
  });
});

describe('Parts C - G words shared by several screens (B0, ADM-04)', () => {
  it('says file storage is down once, without a second wait hint (0be7faa)', () => {
    const result = describeError(
      error(503, 'STORAGE_UNAVAILABLE', 'Storage is unavailable.', { retryAfterSeconds: 60 }),
    );
    expect(result.title).toBe('File storage unavailable');
    expect(result.message).toBe(
      'File storage is unavailable right now, so nothing was saved. Try again in a minute.',
    );
    expect(result.retryable).toBe(true);
  });

  it('words a product slug an old address still leads from, and keeps the sentence for others (623031b)', () => {
    const details = {
      entityType: 'PRODUCT',
      slug: 'oak-table',
      redirectsTo: 'oak-table-v2',
      field: 'slug',
    };
    expect(
      describeError(
        error(409, 'SLUG_REDIRECT_CONFLICT', '"oak-table" already redirects to "oak-table-v2"', {
          details,
        }),
      ).message,
    ).toBe('That slug still leads to another product. Choose another.');
    expect(
      describeError(
        error(409, 'SLUG_REDIRECT_CONFLICT', '"about" already redirects to "about-us"', {
          details: { ...details, entityType: 'PAGE' },
        }),
      ).message,
    ).toBe('"about" already redirects to "about-us"');
  });
});

describe('Part H words shared by every export (B0, ADM-04)', () => {
  it('says how many rows matched and how many one export holds (7a770c4)', () => {
    const result = describeError(
      error(422, 'EXPORT_TOO_LARGE', 'Too many rows.', {
        details: { matched: 12500, cap: 10000 },
      }),
    );
    expect(result.title).toBe('Too many rows to export');
    expect(result.message).toBe(
      'This export has 12,500 rows; one export holds at most 10,000. Narrow the filters (a status, a date range or a search) and export again.',
    );
  });
});
