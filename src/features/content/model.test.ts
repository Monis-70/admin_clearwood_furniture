import { describe, expect, it } from 'vitest';

import { windowState } from './model';
import { pageOnStorefront, publishOutcome } from './page-labels';

const now = Date.parse('2026-12-07T05:00:00.000Z');
const format = { date: (iso: string) => iso.slice(0, 10), dateTime: (iso: string) => iso };

describe('what customers see now', () => {
  it('says a banner or announcement is on, scheduled, ended or off, not just on', () => {
    const row = { isActive: true, startsAt: null, endsAt: null };
    expect(windowState(row, now)).toBe('ON');
    expect(windowState({ ...row, endsAt: '2026-12-01T00:00:00.000Z' }, now)).toBe('ENDED');
    expect(windowState({ ...row, startsAt: '2026-12-20T00:00:00.000Z' }, now)).toBe('SCHEDULED');
    expect(windowState({ ...row, isActive: false }, now)).toBe('OFF');
  });

  it('reads a page the way the server serves it (page.service isLive)', () => {
    const page = {
      status: 'PUBLISHED' as const,
      publishedAt: '2026-11-01T00:00:00.000Z',
      scheduledAt: null,
      expiresAt: null,
    };
    expect(pageOnStorefront(page, format, now)).toBe('Live');
    // Published, but its end has passed: not live.
    expect(pageOnStorefront({ ...page, expiresAt: '2026-11-30T18:29:59.000Z' }, format, now)).toBe(
      'Ended 2026-11-30',
    );
    // Scheduled and its time has come: live, not "Scheduled".
    expect(
      pageOnStorefront(
        { ...page, status: 'SCHEDULED', expiresAt: '2026-12-31T18:29:59.000Z' },
        format,
        now,
      ),
    ).toBe('Live until 2026-12-31');
    expect(
      pageOnStorefront(
        {
          ...page,
          status: 'SCHEDULED',
          publishedAt: null,
          scheduledAt: '2026-12-20T03:30:00.000Z',
        },
        format,
        now,
      ),
    ).toBe('From 2026-12-20T03:30:00.000Z');
    // A draft that was once published is not on the storefront, whatever its old date.
    expect(pageOnStorefront({ ...page, status: 'DRAFT' }, format, now)).toBe(
      'Not on the storefront',
    );
  });

  it('knows what Publish leads to: publishing keeps the stored start and end (page.service publish)', () => {
    expect(publishOutcome({ publishedAt: null, expiresAt: null }, now)).toEqual({ kind: 'live' });
    expect(
      publishOutcome({ publishedAt: '2026-12-20T03:30:00.000Z', expiresAt: null }, now),
    ).toEqual({ kind: 'later', from: '2026-12-20T03:30:00.000Z' });
    expect(
      publishOutcome(
        { publishedAt: '2026-11-01T00:00:00.000Z', expiresAt: '2026-11-30T18:29:59.000Z' },
        now,
      ),
    ).toEqual({ kind: 'ended', at: '2026-11-30T18:29:59.000Z' });
  });
});
