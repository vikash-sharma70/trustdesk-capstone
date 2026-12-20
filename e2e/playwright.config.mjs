import { defineConfig, devices } from '@playwright/test';

/**
 * Browser end-to-end tests of the support-agent UI against a running deployment.
 *   BASE_URL=http://localhost:8080 E2E_PASSWORD=<SEED_DEMO_PASSWORD> npx playwright test
 * The tests share server state (they follow one demo story), so they run serially.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: Number(process.env.E2E_TEST_TIMEOUT_MS ?? 120_000),
  expect: { timeout: Number(process.env.E2E_EXPECT_TIMEOUT_MS ?? 15_000) },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:8080',
    // Only for local HTTPS stacks with a self-signed certificate (Caddy on localhost).
    ignoreHTTPSErrors: process.env.E2E_IGNORE_HTTPS_ERRORS === '1',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
