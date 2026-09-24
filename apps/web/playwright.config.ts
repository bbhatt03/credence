import { defineConfig, devices } from '@playwright/test';

/**
 * E2E against the production topology, locally: the production build served by the Cloudflare
 * Pages runtime (`wrangler pages dev`: _headers, _routes.json and the Pages Function), which forwards
 * API/feed/log paths over a service binding to a fresh local registry Worker (`wrangler dev` with its
 * own persisted D1/R2 under .wrangler/e2e, migrated from scratch).
 * Prerequisite: `pnpm setup:local` once (creates apps/registry-api/.dev.vars with dev keys).
 */
const API_DIR = '../registry-api';
const PERSIST = '.wrangler/e2e';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    // Transitions off, so axe never measures colours mid-animation.
    contextOptions: { reducedMotion: 'reduce' },
  },
  webServer: [
    {
      command: `cd ${API_DIR} && rm -rf ${PERSIST} && ./node_modules/.bin/wrangler d1 migrations apply registry-dev --local --persist-to ${PERSIST} && exec ./node_modules/.bin/wrangler dev --port 8787 --ip 127.0.0.1 --persist-to ${PERSIST} --test-scheduled`,
      url: 'http://127.0.0.1:8787/v1/health',
      reuseExistingServer: false,
      timeout: 120_000,
      env: { WRANGLER_SEND_METRICS: 'false' },
    },
    {
      command: `pnpm run build && exec ${API_DIR}/node_modules/.bin/wrangler pages dev dist --port 5173 --ip localhost --service API=registry-api --compatibility-date 2026-09-01`,
      // Through the Pages Function and service binding: ready only when the site can reach the API.
      url: 'http://localhost:5173/v1/health',
      reuseExistingServer: false,
      timeout: 120_000,
      env: { WRANGLER_SEND_METRICS: 'false' },
    },
  ],
});
