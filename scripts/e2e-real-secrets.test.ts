import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { readStackSecrets, stackSecretsPath } from '../e2e-real/secrets';

/** Pass 5 A16: the real-stack tests can run from a worktree that has no local-stack secrets. */
describe('e2e-real stack secrets', () => {
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads local-stack/secrets.env in the folder the tests run in by default', () => {
    const cwd = path.resolve(os.tmpdir(), 'admin-checkout');
    expect(stackSecretsPath({}, cwd)).toBe(path.join(cwd, 'local-stack', 'secrets.env'));
  });

  it('reads CLEARWOOD_STACK_SECRETS, an absolute path, from another worktree', () => {
    const file = path.resolve(os.tmpdir(), 'main-checkout', 'local-stack', 'secrets.env');
    expect(stackSecretsPath({ CLEARWOOD_STACK_SECRETS: ` ${file} ` }, 'C:\\worktree')).toBe(file);
  });

  it('refuses a relative CLEARWOOD_STACK_SECRETS rather than guess what it is relative to', () => {
    expect(() =>
      stackSecretsPath({ CLEARWOOD_STACK_SECRETS: 'local-stack/secrets.env' }, 'C:\\worktree'),
    ).toThrow(/must be an absolute path/);
  });

  it('reads the KEY=VALUE lines, and names the override when the file is missing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-secrets-'));
    made.push(dir);
    const file = path.join(dir, 'secrets.env');
    fs.writeFileSync(
      file,
      '# local only\r\nADMIN_SEED_PASSWORD=Dev-a=b-Oak9\r\n\r\nlower=ignored\n',
    );
    expect(readStackSecrets(file)).toEqual({ ADMIN_SEED_PASSWORD: 'Dev-a=b-Oak9' });
    expect(() => readStackSecrets(path.join(dir, 'absent.env'))).toThrow(/CLEARWOOD_STACK_SECRETS/);
  });
});
