/**
 * An Indian mobile number in its usual groups (UX-74): "919820418873" reads "+91 98204 18873" and
 * "9820418873" reads "98204 18873". A country code is shown only when it was stored, and any other
 * number is shown exactly as stored. No-break spaces keep the number on one line, so the result is
 * for reading only: never put it in a tel: link or an export.
 */
export function formatPhone(value: string | null | undefined, empty = '—'): string {
  if (!value) return empty;
  const match = /^(\+?91)?([6-9]\d{4})(\d{5})$/.exec(value.replace(/[\s-]/g, ''));
  if (!match) return value;
  const [, country, first, rest] = match;
  return `${country ? '+91\u00a0' : ''}${first}\u00a0${rest}`;
}
