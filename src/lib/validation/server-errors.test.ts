import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/errors';

import { applyServerErrors, mapServerErrors, refusedRow, splitRefusal } from './server-errors';

const validation = (details: unknown, message = 'Request validation failed') =>
  new ApiError({
    status: 422,
    code: 'VALIDATION_ERROR',
    message,
    details,
    requestId: 'r-12345678',
    method: 'POST',
    path: '/x',
  });

describe('mapServerErrors', () => {
  it('maps validate() middleware issues by body path', () => {
    const mapped = mapServerErrors(
      validation([
        { location: 'body', path: 'email', code: 'invalid_string', message: 'invalid email' },
        { location: 'body', path: 'items.0.name', code: 'too_small', message: 'required' },
        { location: 'query', path: 'page', code: 'too_small', message: 'page must be positive' },
      ]),
    );
    expect(mapped).toEqual({
      fields: { email: 'Invalid email', 'items.0.name': 'Required' },
      form: ['Page must be positive'],
    });
  });

  it('maps the password policy shape onto the aliased field', () => {
    const mapped = mapServerErrors(
      validation(
        { field: 'password', issues: ['is too common', 'must not be your email address'] },
        'Password is too common',
      ),
      { aliases: { password: 'newPassword' } },
    );
    expect(mapped?.fields).toEqual({
      newPassword: 'Password is too common. Password must not be your email address',
    });
  });

  it('maps single-field service checks', () => {
    const mapped = mapServerErrors(
      validation({ field: 'newPassword' }, 'Password must be different from your current password'),
    );
    expect(mapped?.fields).toEqual({
      newPassword: 'Password must be different from your current password',
    });
  });

  it('puts errors for fields the form does not show at form level', () => {
    const mapped = mapServerErrors(
      validation([{ location: 'body', path: 'secret', message: 'nope' }]),
      { fields: ['email'] },
    );
    expect(mapped).toEqual({ fields: {}, form: ['Nope'] });
  });

  it('keeps settings rejections readable', () => {
    const mapped = mapServerErrors(
      validation(
        { rejected: ['storeName', 'gstin'], writable: [] },
        'These settings cannot be edited here',
      ),
    );
    expect(mapped?.form).toEqual(['These settings cannot be edited here: storeName, gstin']);
  });

  it('never drops an unknown shape', () => {
    expect(mapServerErrors(validation(null, 'Something specific'))?.form).toEqual([
      'Something specific',
    ]);
    expect(mapServerErrors(validation({ odd: true }, 'Odd'))?.form).toEqual(['Odd']);
  });

  it('ignores errors that are not 422', () => {
    expect(mapServerErrors(new Error('x'))).toBeNull();
    expect(
      mapServerErrors(
        new ApiError({
          status: 409,
          code: 'CONFLICT',
          message: 'm',
          requestId: 'r',
          method: 'GET',
          path: '/',
        }),
      ),
    ).toBeNull();
  });
});

const refused = (status: number, code: string, message: string, details: unknown) =>
  new ApiError({ status, code, message, details, requestId: 'r-1', method: 'POST', path: '/x' });

describe('refusals in place (L4)', () => {
  it('puts a refusal of any status on the field `details.field` names, in the form’s words first', () => {
    const taken = refused(409, 'SLUG_TAKEN', 'Slug "sale" is already used by another page', {
      slug: 'sale',
      field: 'slug',
    });
    expect(mapServerErrors(taken)?.fields).toEqual({
      slug: 'Slug "sale" is already used by another page',
    });
    expect(
      mapServerErrors(taken, { words: { SLUG_TAKEN: 'Another page already uses this slug.' } })
        ?.fields,
    ).toEqual({ slug: 'Another page already uses this slug.' });
    // 774208c: the code's words when the form has none of its own.
    expect(
      mapServerErrors(refused(422, 'VALUE_TOO_LONG', 'Value too long', { field: 'name' }))?.fields,
    ).toEqual({ name: 'This is too long.' });
  });

  it('words a length or size issue from the limit the answer carries (A-195)', () => {
    const issue = (extra: object) => validation([{ location: 'body', path: 'x', ...extra }]);
    const words = (extra: object) => mapServerErrors(issue(extra))?.fields.x;
    expect(words({ code: 'too_big', type: 'string', maximum: 191, inclusive: true })).toBe(
      'This is too long: at most 191 characters.',
    );
    expect(words({ code: 'too_small', type: 'array', minimum: 1, inclusive: true })).toBe(
      'Choose at least 1.',
    );
    expect(words({ code: 'too_big', type: 'number', maximum: 100, inclusive: false })).toBe(
      'Enter less than 100.',
    );
    // No limit in the answer: the API's own sentence.
    expect(words({ code: 'too_big', type: 'string', message: 'too long' })).toBe('Too long');
  });

  it('splits a refusal for a screen that is not one form, keeping it whole when no field shows it', () => {
    const named = refused(409, 'STOCK_BELOW_RESERVED', 'Below reserved', { field: 'delta' });
    expect(splitRefusal(named, ['delta', 'absolute'])).toEqual({
      fields: { delta: 'Stock cannot go below what is reserved for open orders.' },
      top: null,
      messages: [],
    });
    // Named, but not a field this screen shows: the whole refusal, for its title and trace id.
    expect(splitRefusal(named, ['absolute'])).toEqual({ fields: {}, top: named, messages: [] });
    expect(splitRefusal(null, ['delta'])).toEqual({ fields: {}, top: null, messages: [] });
  });

  it('reads a list row against the rows sent, not the rows shown', () => {
    const sent = [{ orderItemId: 'oi_2' }, { orderItemId: 'oi_5' }];
    expect(refusedRow({ 'lines.1.qty': 'Only 1 left' }, 'lines', sent)).toEqual({
      row: { orderItemId: 'oi_5' },
      field: 'qty',
      message: 'Only 1 left',
    });
    expect(refusedRow({ 'productIds.0': 'Gone' }, 'productIds', ['p_9'])).toEqual({
      row: 'p_9',
      field: '',
      message: 'Gone',
    });
    // A row the request did not send, or the list as a whole: no row.
    expect(refusedRow({ 'lines.4.qty': 'x' }, 'lines', sent)).toBeNull();
    expect(refusedRow({ lines: 'Choose a line' }, 'lines', sent)).toBeNull();
  });
});

describe('applyServerErrors', () => {
  it('sets errors on the form and focuses the first one', () => {
    const setError = vi.fn();
    applyServerErrors(
      validation([
        { location: 'body', path: 'email', message: 'taken' },
        { location: 'body', path: 'name', message: 'short' },
      ]),
      setError,
    );
    expect(setError).toHaveBeenNthCalledWith(
      1,
      'email',
      { type: 'server', message: 'Taken' },
      { shouldFocus: true },
    );
    expect(setError).toHaveBeenNthCalledWith(
      2,
      'name',
      { type: 'server', message: 'Short' },
      { shouldFocus: false },
    );
  });
});
