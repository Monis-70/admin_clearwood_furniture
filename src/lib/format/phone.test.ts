import { describe, expect, it } from 'vitest';

import { formatPhone } from './phone';

describe('formatPhone (UX-74)', () => {
  it('groups an Indian mobile, with the country code only when it was stored', () => {
    expect(formatPhone('919820418873')).toBe('+91\u00a098204\u00a018873');
    expect(formatPhone('9820418873')).toBe('98204\u00a018873');
  });

  it('shows any other number as stored, and a dash when there is none', () => {
    expect(formatPhone('447911123456')).toBe('447911123456');
    expect(formatPhone(null)).toBe('—');
  });
});
