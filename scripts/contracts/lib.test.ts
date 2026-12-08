import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resolveBackendDir } from './lib.mjs';

/**
 * Pass 5 A16: contracts:sync and contracts:check take the backend repository or its `backend`
 * folder (what local-stack/stack.ps1 means by CLEARWOOD_BACKEND_DIR), by flag or by variable.
 */
describe('resolveBackendDir', () => {
  let root: string;
  let repository: string;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'contracts-backend-'));
    repository = path.join(root, 'clearwood-backend-repo');
    for (const rel of ['shared/src/index.ts', 'backend/src/app.ts', 'backend/tsconfig.json']) {
      fs.mkdirSync(path.dirname(path.join(repository, rel)), { recursive: true });
      fs.writeFileSync(path.join(repository, rel), '');
    }
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('takes the repository by --backend', () => {
    expect(resolveBackendDir(['--backend', repository], {})).toEqual({
      dir: repository,
      ok: true,
      missing: [],
    });
  });

  it('takes its backend folder by --backend and answers the repository', () => {
    expect(resolveBackendDir(['--backend', path.join(repository, 'backend')], {})).toMatchObject({
      dir: repository,
      ok: true,
    });
  });

  it("takes CLEARWOOD_BACKEND_DIR in stack.ps1's meaning (the backend folder) and in the repository's", () => {
    const backendFolder = { CLEARWOOD_BACKEND_DIR: path.join(repository, 'backend') };
    expect(resolveBackendDir([], backendFolder)).toMatchObject({ dir: repository, ok: true });
    expect(resolveBackendDir([], { CLEARWOOD_BACKEND_DIR: repository })).toMatchObject({
      dir: repository,
      ok: true,
    });
  });

  it('still refuses a folder that is neither, naming what is missing', () => {
    const other = path.join(root, 'backend');
    fs.mkdirSync(other, { recursive: true });
    expect(resolveBackendDir(['--backend', other], {})).toEqual({
      dir: other,
      ok: false,
      missing: ['shared/src/index.ts', 'backend/src/app.ts', 'backend/tsconfig.json'],
    });
  });
});
