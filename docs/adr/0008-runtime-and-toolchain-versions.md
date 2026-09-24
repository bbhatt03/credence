# 0008 — Supported runtimes and pinned toolchain

- Status: Accepted (decision delegated by founder, 2026-09-23)
- Date: 2026-09-23
- Checked 2026-09-23 via `npm view` (engines/peerDependencies) and Node release schedule.

## Context

Brief says the verifier must run on "Node 20+". Node 20 reached end-of-life in April 2026.

## Decision

- **Verifier / middleware support:** Node ≥ 22, Deno, Bun, Cloudflare Workers (Web-standard APIs only).
- **Development:** Node 24 LTS (`.nvmrc`). **CI matrix:** Node 22 and 24.
- **Pinned tools (exact versions, lockfile committed):**
  - pnpm 11.27.1 (ADR-0002)
  - TypeScript 6.0.3 (ADR-0003: typescript-eslint requires < 6.1)
  - Vitest 4.1.11 + @vitest/coverage-v8 4.1.11 — `@cloudflare/vitest-pool-workers@0.22.0` peers `vitest ^4.1.0`, so we
    stay on 4.x rather than Vitest 5.
  - ESLint 10.x, typescript-eslint 8.70.x, Prettier 3.x, @types/node 24.x.
- GitHub Actions pinned by full commit SHA with a version comment; Dependabot keeps them fresh.

## Consequences

Deliberately one major behind on TypeScript and Vitest; revisit when typescript-eslint and the Workers pool catch up.
