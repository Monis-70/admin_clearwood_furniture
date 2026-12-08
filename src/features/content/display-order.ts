import type { AnnouncementRow } from './api';

/** Banners and announcements sort by position, then newest first (API DISPLAY_ORDER). */
export const ORDER_HELP = 'Lower numbers show first. With the same number, the newest shows first.';

type Device = 'DESKTOP' | 'MOBILE';

/** The API's DISPLAY_ORDER: position ascending, then newest first, then id ascending. */
export const displayOrder = (a: AnnouncementRow, b: AnnouncementRow): number =>
  a.position - b.position ||
  Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** 1 → "1st", 2 → "2nd", 12 → "12th": a place in the display order (UX-59). */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

/**
 * The announcement the storefront shows on each device right now, picked as the API does
 * (banner.service `current`): on, inside its window, for that device, then position ascending,
 * newest first, id ascending.
 */
export function showingNow(
  rows: readonly AnnouncementRow[],
  now = Date.now(),
): Record<Device, string | null> {
  const live = rows
    .filter(
      (row) =>
        row.isActive &&
        (!row.startsAt || Date.parse(row.startsAt) <= now) &&
        (!row.endsAt || Date.parse(row.endsAt) > now),
    )
    .sort(displayOrder);
  const pick = (device: Device) =>
    live.find(
      (row) =>
        row.deviceVisibility === 'ALL' ||
        row.deviceVisibility === (device === 'MOBILE' ? 'MOBILE_ONLY' : 'DESKTOP_ONLY'),
    )?.id ?? null;
  return { DESKTOP: pick('DESKTOP'), MOBILE: pick('MOBILE') };
}
