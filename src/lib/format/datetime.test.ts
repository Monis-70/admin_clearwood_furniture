import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import * as shared from '@shared/time';

import {
  formatCount,
  formatDate,
  formatDateTime,
  formatDuration,
  formatIstDate,
  formatNumber,
  formatRelative,
  greetingFor,
  istDateString,
  istDateTimeLocal,
  istLocalToInstant,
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
});

describe('India time, as shared/time.ts computes it, whatever the browser\u2019s zone', () => {
  // A browser far from India: nothing below may depend on the machine's zone.
  const zone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'America/New_York';
  });
  afterAll(() => {
    process.env.TZ = zone;
  });

  // Every half hour across the 00:00 / 05:30 IST day change, a month end and the year end.
  const instants = [Date.UTC(2026, 11, 31, 12), Date.UTC(2027, 1, 27, 12)].flatMap((start) =>
    Array.from({ length: 48 }, (_, step) => new Date(start + step * 30 * 60_000)),
  );

  it('gives the same IST day and document date as shared, for every instant', () => {
    expect(new Date(Date.UTC(2026, 0, 1)).getTimezoneOffset()).toBe(300);
    for (const instant of instants) {
      expect(istDateString(instant)).toBe(shared.istDateString(instant));
      expect(formatIstDate(instant)).toBe(shared.formatIstDate(instant));
    }
    // 00:30 IST on 1 January is already the new year in India.
    expect(istDateString(Date.parse('2026-12-31T19:00:00.000Z'))).toBe('2027-01-01');
    expect(formatIstDate('2026-12-31T19:00:00.000Z')).toBe('01/01/2027');
  });

  it('shows an instant in a datetime-local input as India wall-clock time', () => {
    for (const instant of instants) {
      const { year, month, day, hour, minute } = shared.istParts(instant);
      const pad = (n: number) => String(n).padStart(2, '0');
      expect(istDateTimeLocal(instant)).toBe(
        `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`,
      );
    }
    expect(istDateTimeLocal('2027-04-01T04:30:00.000Z')).toBe('2027-04-01T10:00');
    expect(istDateTimeLocal(null)).toBe('');
  });

  it('reads a typed date and time as shared does, and refuses one that does not exist', () => {
    for (const typed of [
      '2027-04-01T10:00',
      '2027-04-01 10:00:30',
      '2027-04-01T00:00:00.1234',
      '2028-02-29T23:59',
      '2027-02-29T10:00',
      '2027-02-30T10:00',
      '2027-03-31T24:00',
      '2027-03-31T10:60',
      '2027-04-01',
      '2027-04-01T10:00Z',
      '01/04/2027 10:00',
    ]) {
      expect(istLocalToInstant(typed)?.toISOString() ?? null, typed).toBe(
        shared.istLocalToInstant(typed)?.toISOString() ?? null,
      );
    }
    expect(istLocalToInstant('2027-04-01T10:00')?.toISOString()).toBe('2027-04-01T04:30:00.000Z');
  });
});
