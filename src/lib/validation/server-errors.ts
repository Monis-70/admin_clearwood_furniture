import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';

import { DATE_TIME_WORDS, DAY_WORDS, describeError } from '@/lib/api/error-messages';
import { isApiError, type ApiError } from '@/lib/api/errors';

export interface MappedServerErrors {
  /** Field path (dot notation, as the form names it) → message. */
  fields: Record<string, string>;
  /** Messages that belong to no visible field. */
  form: string[];
}

/** A refusal's words by its code: a sentence, or one built from the field it names. */
export type RefusalWords = Readonly<Record<string, string | ((field: string) => string)>>;

export interface MapOptions {
  /** Server field name → form field name (e.g. the password policy reports `password`). */
  aliases?: Readonly<Record<string, string>>;
  /** Only these form fields can show an error; anything else becomes a form-level message. */
  fields?: readonly string[];
  /** The form's own words for a code (SLUG_TAKEN in the record's words: "Another page …"). */
  words?: RefusalWords;
}

interface IssueLike {
  location?: unknown;
  path?: unknown;
  code?: unknown;
  message?: unknown;
  type?: unknown;
  maximum?: unknown;
  minimum?: unknown;
  inclusive?: unknown;
}

const capitalise = (text: string): string => (text ? text[0]!.toUpperCase() + text.slice(1) : text);

/** 774208c: the words for a refusal about one field when the form has none of its own. */
const FIELD_WORDS: RefusalWords = {
  VALUE_TOO_LONG: 'This is too long.',
  DUPLICATE_RESOURCE: 'This value is already used by another record.',
};

/**
 * A-195 (d4b5daa): the words of a length or size issue, built from the limit the answer carries,
 * never from a limit copied into the admin. Null when the issue carries none.
 */
function limitWords(issue: IssueLike): string | null {
  const big = issue.code === 'too_big';
  if (!big && issue.code !== 'too_small') return null;
  const limit = big ? issue.maximum : issue.minimum;
  if (typeof limit !== 'number') return null;
  const exclusive = issue.inclusive === false;
  switch (issue.type) {
    case 'string':
      return big
        ? `This is too long: at most ${limit} characters.`
        : `This is too short: at least ${limit} characters.`;
    case 'array':
    case 'set':
      return big ? `Choose at most ${limit}.` : `Choose at least ${limit}.`;
    case 'number':
    case 'bigint':
      if (exclusive) return big ? `Enter less than ${limit}.` : `Enter more than ${limit}.`;
      return big ? `Enter at most ${limit}.` : `Enter at least ${limit}.`;
    default:
      return null;
  }
}

/** The words of one 422 issue: its limit or date in words, else the API's own sentence. */
function issueWords(issue: IssueLike, location: string, error: ApiError): string {
  // L5: a date that does not exist (a body date carries a time; a query one is a day).
  if (issue.code === 'invalid_date') return location === 'query' ? DAY_WORDS : DATE_TIME_WORDS;
  return (
    limitWords(issue) ??
    (typeof issue.message === 'string' ? capitalise(issue.message) : error.message)
  );
}

/** The words of a refusal naming one field: the form's own, the code's, or the API's. */
function refusalWords(error: ApiError, field: string, options: MapOptions): string {
  const own = options.words?.[error.code] ?? FIELD_WORDS[error.code];
  if (typeof own === 'function') return own(field);
  return own ?? describeError(error).message;
}

/**
 * One mechanism for every form (L4): a refusal that names a field shows under that field, one that
 * names none at the top of the form, and the form keeps what was typed. A field is named by
 * `details.field` on any refusal (409 SLUG_TAKEN, 422 VALUE_TOO_LONG, 401 INVALID_CREDENTIALS on
 * `currentPassword` …; a dotted path is a list row: `items.2.role`) or by each issue's `path` in a
 * 422's `details[]`. The words come from the answer. Null when nothing names a field and it is not a
 * 422: the caller shows the refusal at the top as it is.
 */
export function mapServerErrors(
  error: unknown,
  options: MapOptions = {},
): MappedServerErrors | null {
  if (!isApiError(error)) return null;
  const details = error.details;
  const named =
    details && typeof details === 'object' && !Array.isArray(details)
      ? (details as Record<string, unknown>).field
      : undefined;
  if (error.status !== 422 && typeof named !== 'string') return null;

  const out: MappedServerErrors = { fields: {}, form: [] };
  const alias = (name: string): string => options.aliases?.[name] ?? name;
  const accepts = (name: string): boolean => !options.fields || options.fields.includes(name);
  const put = (name: string | null, message: string): void => {
    if (name && accepts(name) && !out.fields[name]) out.fields[name] = message;
    else if (!out.form.includes(message)) out.form.push(message);
  };

  if (Array.isArray(details)) {
    for (const raw of details as IssueLike[]) {
      const location = typeof raw.location === 'string' ? raw.location : 'body';
      const path =
        typeof raw.path === 'string' ? raw.path : Array.isArray(raw.path) ? raw.path.join('.') : '';
      put(location === 'body' && path ? alias(path) : null, issueWords(raw, location, error));
    }
  } else if (typeof named === 'string') {
    const record = details as Record<string, unknown>;
    const issues = Array.isArray(record.issues)
      ? record.issues.filter((i): i is string => typeof i === 'string')
      : [];
    if (issues.length > 0) {
      // The password policy lists what the password lacks.
      const subject = /password$/i.test(named) ? 'Password' : capitalise(named);
      put(alias(named), issues.map((i) => `${subject} ${i}`).join('. '));
    } else {
      put(alias(named), refusalWords(error, named, options));
    }
  } else if (details && typeof details === 'object') {
    const record = details as Record<string, unknown>;
    if (Array.isArray(record.rejected)) {
      put(null, `${error.message}: ${record.rejected.join(', ')}`);
    } else {
      put(null, error.message);
    }
  } else {
    put(null, error.message);
  }
  return out;
}

/**
 * Every place in a form's values a refusal can show: each field (`seo.title`), each list as a whole
 * and each of its rows' fields (`items`, `items.0.name`). A refusal naming any other path shows at
 * the top of the form instead of on a field nobody sees.
 */
export function fieldPaths(values: unknown, prefix = ''): string[] {
  const leaf =
    values === null ||
    typeof values !== 'object' ||
    values instanceof Date ||
    (typeof Blob !== 'undefined' && values instanceof Blob);
  if (leaf) return prefix ? [prefix] : [];
  const out: string[] = [];
  if (Array.isArray(values)) {
    if (prefix) out.push(prefix);
    values.forEach((item, index) =>
      out.push(...fieldPaths(item, prefix ? `${prefix}.${index}` : String(index))),
    );
    return out;
  }
  for (const [key, item] of Object.entries(values as Record<string, unknown>)) {
    out.push(...fieldPaths(item, prefix ? `${prefix}.${key}` : key));
  }
  return out;
}

/** L4 for a screen that is not one form: the words under each control, and what goes at the top. */
export interface SplitRefusal {
  /** Field, as the screen names it → the words to show under its control. */
  fields: Record<string, string>;
  /** The refusal to show at the top as it is, when it names none of the screen's fields. */
  top: unknown;
  /** Words for the top beside field words: what named a field the screen does not show. */
  messages: string[];
}

/**
 * Splits a refusal for a screen that is not one form: what names one of `fields` goes under that
 * control, the rest at the top. Nothing on a field: the refusal stays whole for the top (its title
 * and trace id).
 */
export function splitRefusal(
  error: unknown,
  fields: readonly string[],
  options: Omit<MapOptions, 'fields'> = {},
): SplitRefusal {
  const mapped = error ? mapServerErrors(error, { ...options, fields }) : null;
  if (!mapped || Object.keys(mapped.fields).length === 0) {
    return { fields: {}, top: error ?? null, messages: [] };
  }
  return { fields: mapped.fields, top: null, messages: mapped.form };
}

/**
 * The row a refusal about a list names (`lines.2.qty` → the third row sent), read against the rows
 * the request sent, never the screen's: a list sent without its empty rows is counted differently.
 */
export function refusedRow<Row>(
  fields: Readonly<Record<string, string>>,
  list: string,
  sent: readonly Row[] | undefined,
): { row: Row; field: string; message: string } | null {
  if (!sent) return null;
  const pattern = new RegExp(`^${list.replace(/\./g, '\\.')}\\.(\\d+)(?:\\.(.+))?$`);
  for (const [name, message] of Object.entries(fields)) {
    const match = pattern.exec(name);
    const row = match ? sent[Number(match[1])] : undefined;
    if (match && row !== undefined) return { row, field: match[2] ?? '', message };
  }
  return null;
}

/** Applies mapped errors to React Hook Form and focuses the first invalid field. */
export function applyServerErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  options: MapOptions = {},
): MappedServerErrors | null {
  const mapped = mapServerErrors(error, options);
  if (!mapped) return null;
  const names = Object.keys(mapped.fields);
  names.forEach((name, index) => {
    setError(
      name as Path<T>,
      { type: 'server', message: mapped.fields[name] },
      { shouldFocus: index === 0 },
    );
  });
  return mapped;
}
