import { defineConfig, devices } from '@playwright/test';

import real from './playwright.real.config';

const channel = process.env.PW_CHANNEL ?? 'msedge';

/**
 * U6 (pass 5, C3): pass 4's sweep on the real local stack and the fake-versus-real read check
 * (e2e-real/u6.spec.ts). The real config's server and safety checks; only the @u6 tests, on desktop.
 */
export default defineConfig({
  ...real,
  timeout: 180_000,
  projects: [
    {
      name: 'u6',
      use: { ...devices['Desktop Edge'], channel, viewport: { width: 1366, height: 800 } },
      grep: /@u6/,
    },
  ],
});
