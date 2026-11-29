import { describe, expect, it } from 'vitest';

import type { AnnouncementRow } from './api';
import { showingNow } from './display-order';

const NOW = Date.parse('2026-11-30T06:00:00.000Z');
/** `endsAt` is exclusive: a bar ending exactly now is gone. */
const ENDS_NOW = new Date(NOW).toISOString();

function row(id: string, over: Partial<AnnouncementRow> = {}): AnnouncementRow {
  return {
    id,
    message: id,
    linkUrl: null,
    linkLabel: null,
    backgroundHex: null,
    textHex: null,
    isDismissible: true,
    startsAt: null,
    endsAt: null,
    isActive: true,
    position: 0,
    deviceVisibility: 'ALL',
    version: 1,
    createdAt: '2026-11-01T00:00:00.000Z',
    ...over,
  };
}

describe('showingNow', () => {
  it('picks the lowest position, then the newest, per device', () => {
    const rows = [
      row('old', { position: 1, createdAt: '2026-10-01T00:00:00.000Z' }),
      row('new', { position: 1, createdAt: '2026-11-20T00:00:00.000Z' }),
      row('later', { position: 2 }),
    ];
    expect(showingNow(rows, NOW)).toEqual({ DESKTOP: 'new', MOBILE: 'new' });
  });

  it('skips bars that are off, not started, ended or for the other device', () => {
    const rows = [
      row('off', { isActive: false }),
      row('future', { startsAt: '2026-12-01T00:00:00.000Z' }),
      row('ended', { endsAt: ENDS_NOW }),
      row('phones', { position: 1, deviceVisibility: 'MOBILE_ONLY' }),
      row('computers', { position: 2, deviceVisibility: 'DESKTOP_ONLY' }),
      row('started', { position: 3, startsAt: '2026-11-29T00:00:00.000Z' }),
    ];
    expect(showingNow(rows, NOW)).toEqual({ DESKTOP: 'computers', MOBILE: 'phones' });
  });

  it('breaks a full tie by id, as the API does', () => {
    const rows = [row('b'), row('a')];
    expect(showingNow(rows, NOW)).toEqual({ DESKTOP: 'a', MOBILE: 'a' });
  });

  it('shows nothing when nothing is live', () => {
    expect(showingNow([row('off', { isActive: false })], NOW)).toEqual({
      DESKTOP: null,
      MOBILE: null,
    });
  });
});
