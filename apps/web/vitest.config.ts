import { defineConfig } from 'vitest/config';

// Unit tests only; Playwright specs in e2e/ run with `pnpm --filter @agent-registry/web e2e`.
export default defineConfig({
  test: { name: '@agent-registry/web', include: ['src/**/*.test.ts'], environment: 'node' },
});
