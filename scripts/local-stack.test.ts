import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * ADM-58 and AG-4: local-stack/stack.ps1's backend switches (-DevOutbox, -SsrToken, -Jobs), its worker
 * command and its status report, through its own PowerShell checks (stack.test.ps1). They start
 * nothing: no docker, no API, no worker, no real secrets.
 */
describe.runIf(process.platform === 'win32')('local-stack/stack.ps1', () => {
  it('passes its PowerShell checks', () => {
    const result = spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        path.resolve('local-stack', 'stack.test.ps1'),
      ],
      { encoding: 'utf8', timeout: 90_000 },
    );
    const lines = result.stdout.split(/\r?\n/).filter(Boolean);
    expect(
      lines.filter((line) => !line.startsWith('ok - ')),
      `${result.stdout}\n${result.stderr}`,
    ).toEqual([]);
    expect(lines).toHaveLength(21);
    expect(result.status).toBe(0);
  }, 120_000);
});
