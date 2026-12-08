import { describe, expect, it } from 'vitest';

import { formatPercent } from './percent';

describe('formatPercent (UX-81)', () => {
  it('reads basis points exactly, whole numbers without decimals', () => {
    expect(formatPercent(1800)).toBe('18%');
    expect(formatPercent(1428)).toBe('14.28%');
    expect(formatPercent(50)).toBe('0.5%');
    expect(formatPercent(1)).toBe('0.01%');
    expect(formatPercent(12_345)).toBe('123.45%');
    expect(formatPercent(-250)).toBe('-2.5%');
  });

  it('says nothing is set rather than 0%', () => {
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent(undefined, '')).toBe('');
    expect(formatPercent(0)).toBe('0%');
  });
});
