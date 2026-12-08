/** Types for what TypeScript code (its unit test) imports from lib.mjs. */

/** The backend repository from `--backend`, CLEARWOOD_BACKEND_DIR or the sibling checkout. */
export function resolveBackendDir(
  argv: readonly string[],
  env?: Readonly<Record<string, string | undefined>>,
): { dir: string; ok: boolean; missing: string[] };
