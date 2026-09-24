# 0002 — Monorepo with pnpm workspaces, no Turborepo

- Status: Accepted (decision delegated by founder, 2026-09-23)
- Date: 2026-09-23

## Context

We have ~5 packages, 2 apps, 2 examples, and tools. Brief suggests pnpm workspaces; Turborepo only if it clearly helps.

## Decision

- pnpm workspaces; pnpm version pinned via `packageManager` (**pnpm 11.27.1**). pnpm 12.6.0 is the latest release, but
  its package layout fails under the Corepack bundled with Node 24 (verified locally 2026-09-23), so we stay on 11 until
  that is resolved. pnpm ≥ 10 blocks dependency lifecycle scripts by default; we allowlist explicitly.
- Workspace packages are scoped `@agent-registry/*` (placeholder scope, see ADR-0007).
- Root scripts fan out with `pnpm -r`. **No Turborepo** — at this size task caching saves seconds, and it would add a
  dependency and config surface. Revisit if CI exceeds ~5 minutes.
- Single root Vitest config using `test.projects`; single root ESLint flat config.

## Consequences

Simple, few tools. Builds are not cached across packages (acceptable).

## Alternatives considered

npm/yarn workspaces (weaker strictness; pnpm's isolated `node_modules` catches undeclared deps); Nx/Turborepo (overkill).
