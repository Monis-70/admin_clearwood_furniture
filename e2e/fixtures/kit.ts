import type { PaginationMeta } from '../../src/contracts/shared/types/api';
import type { FakeReply, ServeCall } from '../fake-api';

/**
 * Shared tools for the fixture world. Every timestamp is relative to NOW, a fixed moment, so
 * screenshots and baselines see the same "2 days ago" on every run (freeze the browser clock at
 * NOW too, with `page.clock.setFixedTime(NOW)`).
 */
export const NOW = new Date('2026-12-07T05:00:00.000Z'); // 7 Dec 2026, 10:30 IST

/** An ISO timestamp `days`, `hours` and `minutes` before NOW. */
export function ago(days: number, hours = 0, minutes = 0): string {
  return new Date(NOW.getTime() - ((days * 24 + hours) * 60 + minutes) * 60_000).toISOString();
}

/** An ISO timestamp after NOW (schedules, expiries). */
export function ahead(days: number, hours = 0): string {
  return new Date(NOW.getTime() + (days * 24 + hours) * 3_600_000).toISOString();
}

/** A rupee amount as integer paise: `rupees(12_34_567)` is ₹12,34,567.00. */
export const rupees = (amount: number): number => Math.round(amount * 100);

const RECORDED_AT = ago(300);

type RecordStamp = 'createdAt' | 'updatedAt' | 'deletedAt';

/**
 * A stored row as the API sends it (U6): the record stamps the world does not keep, each added only
 * when the row lacks it. `createdAt` and `updatedAt` come from the row's other stamp, or a moment
 * months before NOW; `deletedAt` is null, as lists show live rows.
 */
export function recorded<T extends object>(
  row: T,
  stamps: readonly RecordStamp[],
): T & { createdAt?: string; updatedAt?: string; deletedAt?: null } {
  const own = row as { createdAt?: string; updatedAt?: string };
  const added: { createdAt?: string; updatedAt?: string; deletedAt?: null } = {};
  for (const stamp of stamps) {
    if (stamp in row) continue;
    if (stamp === 'deletedAt') added.deletedAt = null;
    else if (stamp === 'createdAt') added.createdAt = own.updatedAt ?? RECORDED_AT;
    else added.updatedAt = own.createdAt ?? RECORDED_AT;
  }
  return { ...row, ...added };
}

/** Picks deterministically from a list by index. */
export const pick = <T>(list: readonly T[], index: number): T => list[index % list.length]!;

export interface Paging<T> {
  /** Free-text search over these strings (the API's `q`). */
  search?: (item: T) => (string | null | undefined)[];
  /** Exact-match filters by query parameter. */
  filters?: Record<string, (item: T, value: string) => boolean>;
  defaultLimit?: number;
}

/** Filters a fixture list the way the screen's query asks (q and the listed filters). */
export function narrow<T>(items: readonly T[], url: URL, paging: Paging<T> = {}): T[] {
  const q = url.searchParams.get('q')?.trim().toLowerCase();
  let rows = [...items];
  if (q && paging.search) {
    rows = rows.filter((item) =>
      paging.search!(item).some((value) => value?.toLowerCase().includes(q)),
    );
  }
  for (const [key, test] of Object.entries(paging.filters ?? {})) {
    const value = url.searchParams.get(key);
    if (value !== null && value !== '') rows = rows.filter((item) => test(item, value));
  }
  return rows;
}

/** A page of a fixture list in the API's paging shape (R5 meta); no rows in the empty variant. */
export function paginate<T>(
  items: readonly T[],
  call: ServeCall,
  paging: Paging<T> = {},
): FakeReply {
  const rows = call.variant === 'empty' ? [] : narrow(items, call.url, paging);
  const limit = Math.min(
    100,
    Number(call.url.searchParams.get('limit')) || paging.defaultLimit || 25,
  );
  const page = Math.max(1, Number(call.url.searchParams.get('page')) || 1);
  const total = rows.length;
  const totalPages = Math.ceil(total / limit);
  const meta: PaginationMeta = {
    page,
    limit,
    total,
    totalPages,
    hasNext: page < totalPages,
  };
  return { data: rows.slice((page - 1) * limit, page * limit), meta };
}

/** A whole (unpaged) list; no rows in the empty variant. */
export function all<T>(items: readonly T[], call: ServeCall): FakeReply {
  return { data: call.variant === 'empty' ? [] : items };
}

/** The API's 404 for an id the world does not hold. */
export function notFound(what: string): FakeReply {
  return { status: 404, error: { code: 'NOT_FOUND', message: `${what} not found` } };
}

/** An image the fake serves (generated artwork, see fakeMediaSvg). */
export function mediaUrl(seed: string, width = 800, height = width): string {
  return `/fake-media/${encodeURIComponent(seed)}.svg?w=${width}&h=${height}`;
}

function hash(text: string): number {
  let h = 2166136261;
  for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return h >>> 0;
}

const WOODS = [
  ['#7a4a2a', '#b07a4f', '#efe3d3'],
  ['#5b3a24', '#8f5e3b', '#f3ece2'],
  ['#9c6b43', '#d2a679', '#f7efe4'],
  ['#3f2a1e', '#6f4a32', '#e9dfd2'],
  ['#8a5a3c', '#c48b5e', '#f1e6da'],
  ['#4e5d4a', '#7c8f6e', '#eef1e8'],
] as const;

/** Deterministic furniture-like artwork for a seed: a sofa, table, chair, lamp, shelf or bed. */
export function fakeMediaSvg(url: URL): string {
  const seed = decodeURIComponent(url.pathname.split('/').pop() ?? 'x').replace(/\.svg$/, '');
  const w = Number(url.searchParams.get('w')) || 800;
  const h = Number(url.searchParams.get('h')) || w;
  const n = hash(seed);
  const [dark, mid, light] = WOODS[n % WOODS.length]!;
  const shapes = [
    // sofa
    `<rect x="18%" y="44%" width="64%" height="22%" rx="3%" fill="${mid}"/><rect x="14%" y="38%" width="10%" height="30%" rx="3%" fill="${dark}"/><rect x="76%" y="38%" width="10%" height="30%" rx="3%" fill="${dark}"/><rect x="22%" y="30%" width="56%" height="18%" rx="3%" fill="${mid}" opacity=".8"/><rect x="20%" y="66%" width="3%" height="8%" fill="${dark}"/><rect x="77%" y="66%" width="3%" height="8%" fill="${dark}"/>`,
    // table
    `<rect x="16%" y="40%" width="68%" height="6%" rx="1%" fill="${dark}"/><rect x="22%" y="46%" width="4%" height="30%" fill="${mid}"/><rect x="74%" y="46%" width="4%" height="30%" fill="${mid}"/>`,
    // chair
    `<rect x="36%" y="22%" width="28%" height="30%" rx="2%" fill="${mid}"/><rect x="32%" y="50%" width="36%" height="8%" rx="2%" fill="${dark}"/><rect x="34%" y="58%" width="3%" height="20%" fill="${dark}"/><rect x="63%" y="58%" width="3%" height="20%" fill="${dark}"/>`,
    // lamp
    `<path d="M ${0.38 * w} ${0.22 * h} L ${0.62 * w} ${0.22 * h} L ${0.68 * w} ${0.42 * h} L ${0.32 * w} ${0.42 * h} Z" fill="${mid}"/><rect x="49%" y="42%" width="2%" height="34%" fill="${dark}"/><rect x="40%" y="76%" width="20%" height="3%" rx="1%" fill="${dark}"/>`,
    // shelf
    `<rect x="28%" y="16%" width="44%" height="66%" fill="none" stroke="${dark}" stroke-width="${0.02 * w}"/><rect x="28%" y="36%" width="44%" height="2%" fill="${dark}"/><rect x="28%" y="58%" width="44%" height="2%" fill="${dark}"/><rect x="34%" y="24%" width="6%" height="12%" fill="${mid}"/><rect x="42%" y="26%" width="5%" height="10%" fill="${mid}"/><rect x="56%" y="46%" width="10%" height="12%" fill="${mid}"/>`,
    // bed
    `<rect x="14%" y="34%" width="10%" height="40%" rx="2%" fill="${dark}"/><rect x="20%" y="50%" width="66%" height="16%" rx="2%" fill="${mid}"/><rect x="24%" y="44%" width="14%" height="8%" rx="3%" fill="${light}" stroke="${mid}"/><rect x="82%" y="56%" width="4%" height="18%" fill="${dark}"/>`,
  ];
  const shape = shapes[(n >>> 3) % shapes.length]!;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="#ffffff"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><rect x="0" y="80%" width="100%" height="20%" fill="${light}" opacity=".7"/>${shape}</svg>`;
}
