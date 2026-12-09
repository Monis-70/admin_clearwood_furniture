import { istDateTimeLocal, istLocalToInstant } from '@/lib/format/datetime';

/** An instant as a `datetime-local` value in India time, whatever the browser's zone ('' when unset). */
export function dateTimeLocal(iso: string | null | undefined): string {
  return istDateTimeLocal(iso);
}

/**
 * A `datetime-local` value as a request sends it: as typed, India wall-clock time with no zone,
 * which the API reads as IST (backend 0493f94, L5); null when empty or not a real date and time.
 */
export function fromDateTimeLocal(value: string): string | null {
  return value && istLocalToInstant(value) ? value : null;
}

/**
 * A `datetime-local` value as the instant it names in India, for a value stored as it is sent
 * (a block's config, read by the storefront, holds an ISO instant: `z.string().datetime()`).
 */
export function instantFromDateTimeLocal(value: string): string | null {
  return (value && istLocalToInstant(value)?.toISOString()) || null;
}
