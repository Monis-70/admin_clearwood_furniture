const IST = 'Asia/Kolkata';
/** IST is UTC+05:30 all year (India has no daylight saving). */
const IST_OFFSET_MS = 330 * 60_000;

/** The IST calendar date ("2026-12-07") of an instant: the day an operator in India means. */
export function istDate(at: Date | number = Date.now()): string {
  return new Date(Number(at) + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The instant an IST calendar date ("2026-12-07") starts, for `from` filters read as instants. */
export function istDayStart(date: string): string {
  return new Date(`${date}T00:00:00.000+05:30`).toISOString();
}

/** The last instant of an IST calendar date, for `to` filters read as instants. */
export function istDayEnd(date: string): string {
  return new Date(`${date}T23:59:59.999+05:30`).toISOString();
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
