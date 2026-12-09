import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { MODULES, renderModule } from '../../../scripts/field-limits';

describe('field limits', () => {
  it('equal the shared schemas they come from (npm run limits:gen after a re-pin)', () => {
    for (const [name, module] of Object.entries(MODULES)) {
      const file = fs
        .readFileSync(path.resolve('src/config/limits', `${name}.ts`), 'utf8')
        .replace(/\r\n/g, '\n');
      expect(file, `src/config/limits/${name}.ts`).toBe(renderModule(name, module));
    }
  });
});
