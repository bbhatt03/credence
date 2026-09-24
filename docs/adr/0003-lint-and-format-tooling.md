# 0003 — ESLint (typescript-eslint strict-type-checked) + Prettier

- Status: Accepted (decision delegated by founder, 2026-09-23)
- Date: 2026-09-23

## Context

Brief asks to pick ESLint+Prettier or Biome. Our riskiest code is async, security-critical TypeScript (verifier,
crypto, auth).

## Decision

ESLint 10 flat config with `typescript-eslint` `strictTypeChecked` + `stylisticTypeChecked` (type-aware via
`projectService`), plus Prettier 3 for formatting. Additional rules: `no-restricted-syntax` banning
`dangerouslySetInnerHTML` (added with React in M5), `@typescript-eslint/no-explicit-any: error` (in preset).

**TypeScript pinned to 6.0.x:** typescript-eslint 8.70 supports `typescript >=4.8.4 <6.1.0`; TypeScript 7 (native)
is not yet supported (checked 2026-09-23 via `npm view`).

## Consequences

Type-aware rules (`no-floating-promises`, `no-misused-promises`, `no-unsafe-*`, `restrict-template-expressions`,
`switch-exhaustiveness-check`) catch real defects in trust-decision code. Cost: ~5 dev dependencies, slower lint than Biome.

## Alternatives considered

Biome: one fast tool, but its type-aware rule coverage is narrower; for this product correctness beats lint speed.
