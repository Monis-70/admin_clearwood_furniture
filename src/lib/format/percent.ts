const PERCENT = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

/**
 * Basis points as a percentage, the one rule for every screen (UX-81): exact to the basis point,
 * so up to two decimals, and none when whole: 1800 → "18%", 1428 → "14.28%", 50 → "0.5%".
 */
export function formatPercent(bp: number | null | undefined, empty = '—'): string {
  return typeof bp === 'number' && Number.isFinite(bp) ? `${PERCENT.format(bp / 100)}%` : empty;
}
