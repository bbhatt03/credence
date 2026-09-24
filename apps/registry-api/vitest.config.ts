import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const TEST_SECRET = 'test-secret-value-that-is-long-enough-000000';

/** Published RFC test keys + committed certification (valid 2026-01-01 → 2027-01-01). */
function signedVector(name: string): string {
  return readFileSync(
    new URL(`../../packages/spec/test-vectors/signed/${name}`, import.meta.url),
    'utf8',
  ).trim();
}
const testKeys = JSON.parse(signedVector('test-keys.json')) as { feed: unknown };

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
            ROOT_PUBLIC_JWK: signedVector('root.public.json'),
            FEED_SIGNING_KEY: JSON.stringify(testKeys.feed),
            FEED_KEY_CERTIFICATION: signedVector('feed-key.cert.jws'),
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
