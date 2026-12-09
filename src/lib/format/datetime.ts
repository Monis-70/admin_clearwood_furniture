const IST = 'Asia/Kolkata';
/** IST is UTC+05:30 all year (India has no daylight saving). */
const IST_OFFSET_MS = 330 * 60_000;

/*
 * India time as `shared/time.ts` (S4) computes it. Its functions are copied here, not imported:
 * that module builds its zod schemas as it loads, so importing it ships zod with every page that
 * shows a date. A test holds each copy equal to shared's (as PAGINATION.MAX_LIMIT is held).
 */

const pad = (value: number, width = 2): string => String(value).padStart(width, '0');

/** The instant moved onto IST wall-clock time, so its UTC fields read as IST. */
const onIstWallClock = (at: Date | number): Date => new Date(Number(at) + IST_OFFSET_MS);

/** The IST calendar day `YYYY-MM-DD` of an instant (shared `istDateString`): the day meant in India. */
export function istDateString(at: Date | number = Date.now()): string {
  const wall = onIstWallClock(at);
  return `${pad(wall.getUTCFullYear(), 4)}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}`;
}

/** The IST calendar day as Indian documents print it, `DD/MM/YYYY` (shared `formatIstDate`). */
export function formatIstDate(
  value: string | number | Date | null | undefined,
  empty = '—',
): string {
  const date = toDate(value);
  if (!date) return empty;
  const wall = onIstWallClock(date);
  return `${pad(wall.getUTCDate())}/${pad(wall.getUTCMonth() + 1)}/${pad(wall.getUTCFullYear(), 4)}`;
}

const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/;

/**
 * A date and time written in India without a zone (a `datetime-local` value, `2027-04-01T10:00`) as
 * the instant it names; null for anything else, or a day or time that does not exist (shared
 * `istLocalToInstant`).
 */
export function istLocalToInstant(value: string): Date | null {
  const match = LOCAL_DATE_TIME.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1, 6).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const second = Number(match[6] ?? '0');
  const millisecond = Number((match[7] ?? '0').slice(0, 3).padEnd(3, '0'));
  const midnight = new Date(0);
  midnight.setUTCFullYear(year, month - 1, day);
  const exists =
    midnight.getUTCFullYear() === year &&
    midnight.getUTCMonth() === month - 1 &&
    midnight.getUTCDate() === day;
  if (!exists || hour > 23 || minute > 59 || second > 59) return null;
  const wall = midnight.getTime() + ((hour * 60 + minute) * 60 + second) * 1_000 + millisecond;
  return new Date(wall - IST_OFFSET_MS);
}

/**
 * An instant as a `datetime-local` value in India time (`2027-04-01T10:00`), whatever zone the
 * browser is in; '' when unset.
 */
export function istDateTimeLocal(value: string | number | Date | null | undefined): string {
  const date = toDate(value);
  if (!date) return '';
  const wall = onIstWallClock(date);
  return `${istDateString(date)}T${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}`;
}

const dateTime = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: IST,
});

const dateOnly = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: IST,
});

const relative = new Intl.RelativeTimeFormat('en-IN', { numeric: 'auto' });

/**
 * en-IN spells September "Sept" in current browsers (CLDR) and every other month in three letters,
 * so dates read unevenly ("25 Sept", "05 Nov"). The month is always written from this list.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthNumber = new Intl.DateTimeFormat('en-GB', { month: 'numeric', timeZone: IST });

function evenMonths(format: Intl.DateTimeFormat, date: Date): string {
  const month = Number(monthNumber.format(date));
  return format
    .formatToParts(date)
    .map((part) => (part.type === 'month' ? (MONTHS[month - 1] ?? part.value) : part.value))
    .join('');
}

function toDate(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "25 Sep 2026, 15:07 IST" — the API sends UTC ISO strings; operators read IST. */
export function formatDateTime(
  value: string | number | Date | null | undefined,
  empty = '—',
): string {
  const date = toDate(value);
  // UX-74: a no-break space keeps "IST" on the line of its time.
  return date ? `${evenMonths(dateTime, date)}\u00a0IST` : empty;
}

export function formatDate(value: string | number | Date | null | undefined, empty = '—'): string {
  const date = toDate(value);
  return date ? evenMonths(dateOnly, date) : empty;
}

/** "5 minutes ago": a secondary hint next to an absolute time, never on its own. */
export function formatRelative(
  value: string | number | Date | null | undefined,
  now = Date.now(),
): string {
  const date = toDate(value);
  if (!date) return '';
  const seconds = Math.round((date.getTime() - now) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 45) return 'just now';
  if (abs < 3600) return relative.format(Math.round(seconds / 60), 'minute');
  if (abs < 86_400) return relative.format(Math.round(seconds / 3600), 'hour');
  if (abs < 30 * 86_400) return relative.format(Math.round(seconds / 86_400), 'day');
  return formatDate(date);
}

/** Uptime and durations: "3 d 4 h", "12 min", "45 s". */
export function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '—';
  const s = Math.floor(totalSeconds);
  const days = Math.floor(s / 86_400);
  const hours = Math.floor((s % 86_400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  if (days > 0) return `${days} d ${hours} h`;
  if (hours > 0) return `${hours} h ${minutes} min`;
  if (minutes > 0) return `${minutes} min`;
  return `${s} s`;
}

const integer = new Intl.NumberFormat('en-IN');

export function formatNumber(value: number | null | undefined, empty = '—'): string {
  return typeof value === 'number' && Number.isFinite(value) ? integer.format(value) : empty;
}

/** "1 row", "2,480 rows": a formatted count with the noun in the right number. */
export function formatCount(
  count: number | null | undefined,
  one: string,
  many = `${one}s`,
): string {
  return `${formatNumber(count)} ${count === 1 ? one : many}`;
}

/** Part of the day in IST for greetings. */
export function greetingFor(now = new Date()): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: IST }).format(now),
  );
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}
