import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Where the real-stack tests read the local stack's secrets (the dev super admin's password). From
 * the main checkout: `local-stack/secrets.env` in the folder they run in. From another worktree,
 * which has none of its own: `CLEARWOOD_STACK_SECRETS`, the absolute path of the main checkout's
 * file. Never copy the file.
 */
export function stackSecretsPath(
  env: Readonly<Record<string, string | undefined>> = process.env,
  cwd: string = process.cwd(),
): string {
  const override = env.CLEARWOOD_STACK_SECRETS?.trim();
  if (override) {
    if (!path.isAbsolute(override)) {
      throw new Error(`CLEARWOOD_STACK_SECRETS must be an absolute path (got "${override}").`);
    }
    return override;
  }
  return path.resolve(cwd, 'local-stack', 'secrets.env');
}

/** The KEY=VALUE lines of a secrets file. The values are returned to the tests, never printed. */
export function readStackSecrets(file: string): Record<string, string> {
  if (!existsSync(file)) {
    throw new Error(
      `${file} is missing: run local-stack/stack.ps1 init, up, migrate, seed, provision in the main checkout, or point CLEARWOOD_STACK_SECRETS at its local-stack/secrets.env.`,
    );
  }
  return Object.fromEntries(
    readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((line) => /^[A-Z_]+=/.test(line))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
}
