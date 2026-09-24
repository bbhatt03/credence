import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['apps/*', 'packages/*', 'examples/*', 'tools/*'],
    coverage: {
      provider: 'v8',
      include: ['apps/*/src/**', 'packages/*/src/**', 'tools/*/src/**'],
      exclude: ['**/*.test.ts', '**/*.test-helpers.ts', '**/*.d.ts'],
      reporter: ['text', 'html', 'lcov'],
      // Per-package ≥95% thresholds for spec, crypto and verifier are enforced from M1 (CLAUDE.md).
    },
  },
});
