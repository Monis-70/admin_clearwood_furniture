import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 7183);
const channel = process.env.PW_CHANNEL ?? 'msedge';

/**
 * The UX capture (Pass 4, not a gate): every screen in every state at four widths, on the fake API,
 * into .artifacts/ux-admin/ with an audit JSON per screen. `npm run ux:capture` runs it and then
 * builds the gallery (.artifacts/ux-admin/index.html); `npm run ux:summary` then prints what the
 * probes found, by kind. UX_SCREENS=/orders,/customers narrows it.
 */
export default defineConfig({
  testDir: 'e2e-ux',
  fullyParallel: true,
  workers: Number(process.env.UX_WORKERS ?? 2),
  retries: 0,
  timeout: 15 * 60_000,
  reporter: [['list']],
  outputDir: 'test-results/ux',
  use: {
    ...devices['Desktop Edge'],
    channel,
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 1,
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
    actionTimeout: 20_000,
    navigationTimeout: 60_000,
    trace: 'off',
    screenshot: 'off',
  },
  webServer: {
    command: 'node scripts/serve-static.mjs',
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: true,
    env: { PORT: String(PORT) },
    timeout: 30_000,
  },
});
