import { describe, expect, it } from 'vitest';

import {
  formatCount,
  formatDate,
  formatDateTime,
  formatDuration,
  formatNumber,
  formatRelative,
  greetingFor,
  istDate,
  istDayEnd,
  istDayStart,
} from './datetime';

describe('date formatting (IST)', () => {
  it('shows UTC instants in India time', () => {
    // UX-74: IST never wraps away from its time.
    expect(formatDateTime('2026-09-25T09:37:00.000Z')).toBe('25 Sep 2026, 15:07\u00a0IST');
    expect(formatDate('2026-09-24T20:00:00.000Z')).toBe('25 Sep 2026');
  });

  it('writes every month in three letters, September too', () => {
    const months = Array.from({ length: 12 }, (_, m) =>
      formatDate(Date.UTC(2026, m, 15, 6)).slice(3, -5),
    );
    expect(months).toEqual([
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ]);
  });

  it('shows a dash for missing or invalid values', () => {
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('not a date')).toBe('—');
    expect(formatDate(undefined, 'Never')).toBe('Never');
  });

  it('gives relative hints', () => {
    const now = Date.parse('2026-09-25T10:00:00.000Z');
    expect(formatRelative('2026-09-25T09:59:40.000Z', now)).toBe('just now');
    expect(formatRelative('2026-09-25T09:55:00.000Z', now)).toBe('5 minutes ago');
    expect(formatRelative('2026-09-24T10:00:00.000Z', now)).toBe('yesterday');
  });

  it('formats durations and numbers', () => {
    expect(formatDuration(93_784)).toBe('1 d 2 h');
    expect(formatDuration(3_900)).toBe('1 h 5 min');
    expect(formatDuration(45)).toBe('45 s');
    expect(formatNumber(1240000)).toBe('12,40,000');
  });

  it('counts with the noun in the right number', () => {
    expect(formatCount(1, 'row')).toBe('1 row');
    expect(formatCount(0, 'row')).toBe('0 rows');
    expect(formatCount(2480, 'category', 'categories')).toBe('2,480 categories');
    expect(formatCount(null, 'product')).toBe('— products');
  });

  it('greets by the time of day in IST', () => {
    expect(greetingFor(new Date('2026-09-25T03:00:00.000Z'))).toBe('Good morning');
    expect(greetingFor(new Date('2026-09-25T09:00:00.000Z'))).toBe('Good afternoon');
    expect(greetingFor(new Date('2026-09-25T13:00:00.000Z'))).toBe('Good evening');
  });

  it('works in IST calendar days: 01:30 IST is already the next day, which starts at 18:30 UTC', () => {
    expect(istDate(Date.parse('2026-12-06T20:00:00.000Z'))).toBe('2026-12-07');
    expect(istDate(Date.parse('2026-12-07T18:29:59.999Z'))).toBe('2026-12-07');
    expect(istDayStart('2026-12-07')).toBe('2026-12-06T18:30:00.000Z');
    expect(istDayEnd('2026-12-07')).toBe('2026-12-07T18:29:59.999Z');
  });
});
