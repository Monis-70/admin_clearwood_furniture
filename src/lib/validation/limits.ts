/**
 * The most characters each field of a shared write schema takes, generated from `shared` by
 * `npm run limits:gen` into src/config/limits (a test holds them equal to the schemas). Inputs set
 * `maxLength` from them, never from a number typed into the admin (L4, backend 2a470a8).
 */
export interface FieldLimits {
  readonly [field: string]: number | FieldLimits;
}

/**
 * The limit of a form field by its path (`seo.title`); a list row's index is skipped
 * (`items.2.name` reads `items.name`). Undefined when the schema sets none.
 */
export function limitAt(limits: FieldLimits | undefined, path: string): number | undefined {
  let node: number | FieldLimits | undefined = limits;
  for (const segment of path.split('.')) {
    if (/^\d+$/.test(segment)) continue;
    if (node === undefined || typeof node === 'number') return undefined;
    node = node[segment];
  }
  return typeof node === 'number' ? node : undefined;
}
