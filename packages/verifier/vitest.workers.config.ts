import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

/** Runs the verifier inside workerd (the Cloudflare Workers runtime) to prove Web-standard-only code. */
export default defineConfig({
  plugins: [cloudflareTest({ miniflare: { compatibilityDate: '2026-09-01' } })],
  test: {
    name: 'workerd/verifier',
    include: ['test-workers/**/*.test.ts'],
  },
});
