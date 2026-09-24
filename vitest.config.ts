import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'apps/*',
      'packages/*',
      'examples/*',
      'tools/keys',
      'tools/ops',
      'packages/verifier/vitest.workers.config.ts',
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**', 'tools/*/src/**'],
      exclude: [
        '**/*.test.ts',
        '**/*.test-helpers.ts',
        '**/*.d.ts',
        // Thin process glue, exercised by subprocess tests (tools/keys/src/cli.test.ts).
        'tools/keys/src/cli.ts',
      ],
      reporter: ['text', 'html', 'lcov'],
      // Trust-critical packages must keep ≥95% line coverage (CLAUDE.md). Workers-pool projects
      // (registry-api) cannot use V8 coverage inside workerd; `pnpm test:coverage` runs them separately.
      thresholds: {
        'packages/spec/src/**': { lines: 95, functions: 95, branches: 90, statements: 95 },
        'packages/crypto/src/**': { lines: 95, functions: 95, branches: 90, statements: 95 },
        'packages/verifier/src/**': { lines: 95, functions: 95, branches: 90, statements: 95 },
        'packages/middleware/src/**': { lines: 95, functions: 95, branches: 90, statements: 95 },
        'tools/keys/src/**': { lines: 90, functions: 90, branches: 85, statements: 90 },
      },
    },
  },
});
