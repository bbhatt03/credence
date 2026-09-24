# Progress

_Last updated: 2026-09-23 (M0 session 1)_

## Current milestone: M0 — Foundations and plan

### Done

- Repo initialized (`main`), hygiene files, Apache-2.0 licence.
- CLAUDE.md, ARCHITECTURE.md, THREAT_MODEL.md, SPEC.md (draft), MANUAL_STEPS.md, ADRs 0001–0008.
- Monorepo scaffold (pnpm 11 workspaces), strict TS 6.0, ESLint type-aware + Prettier, Vitest projects, placeholder tests.
- Git hooks (gitleaks + lint/typecheck + conventional commit check), CI (verify matrix Node 22/24, gitleaks, audit),
  CodeQL, Dependabot.

### In progress

- Founder review of M0 docs and ADRs.

### Next

- Founder: MANUAL_STEPS §1 (toolchain) and §2 (GitHub repo) so CI runs.
- M1 plan: spec schemas + test vectors, crypto core, tools/keys.

### Open questions (need founder)

| ID       | Question                                   | Recommendation                          |
| -------- | ------------------------------------------ | --------------------------------------- |
| Q1       | Product name + domain                      | Decide before M1 spec freeze (ADR-0007) |
| Q2       | Public repo?                               | Yes (ADR-0007)                          |
| Q3       | Licence                                    | Apache-2.0 for all (ADR-0007)           |
| Q7       | Email notices for domain downgrade         | Dashboard-only in MVP; email later      |
| Q8       | JCS: `canonicalize` dependency vs in-house | Decide at M1 planning                   |
| Q-SPEC-1 | CIMD redirects                             | None (per CIMD draft-02)                |
| Q-SPEC-2 | CIMD body cap                              | 5 KiB (per CIMD draft-02)               |
| Q-TM-1   | Root-signed feed-key revocation list       | Yes, add in M1 spec                     |
| Q-TM-2   | Feed lifetime                              | 24 h                                    |

### Decisions (see docs/adr)

- 0002 pnpm workspaces, no Turborepo · 0003 ESLint + Prettier · 0004 Cloudflare free-tier budget (10 ms CPU!) ·
  0005 Ed25519/JWS/JCS/root→feed keys · 0006 hash chain, Merkle-ready · 0007 public, Apache-2.0, placeholder name ·
  0008 Node ≥ 22, pinned toolchain.
- Defaults were applied for Q2–Q7 because the founder said "start" without overriding; all are ADR status **Proposed**.

### Risks being tracked

- Workers Free 10 ms CPU per invocation vs feed signing at scale (ADR-0004).
- R2 requires a payment method on file (unverified in official docs).
- Rate-limiting binding availability on Free is undocumented.
