import { fileURLToPath } from 'node:url';

import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const TEST_SECRET = 'test-secret-value-that-is-long-enough-000000';

export default defineConfig(async () => {
  const migrations = await readD1Migrations(
    fileURLToPath(new URL('./migrations', import.meta.url)),
  );
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            ENVIRONMENT: 'test',
            APP_ORIGIN: 'http://localhost:5173',
            SESSION_SECRET: TEST_SECRET,
            IP_HASH_SECRET: `${TEST_SECRET}-ip`,
            DEV_LOGIN_ENABLED: 'true',
            DEV_SIMULATED_NETWORK: 'false',
          },
        },
      }),
    ],
    test: {
      name: '@agent-registry/registry-api',
      include: ['test/**/*.test.ts'],
      setupFiles: ['./test/setup.ts'],
    },
  };
});
