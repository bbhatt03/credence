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

### M0 verification evidence (2026-09-23, local, Node 24.11 / pnpm 11.27.1)

- `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` → all pass (10 test files, 10 tests).
- Negative checks: type-aware lint rejects `any`, floating promises, `==`; strict TS rejects unchecked index access.
- Hooks: rejected a non-conventional commit message, a force-added `.dev.vars`, and a planted GitHub token.
- `pnpm audit --audit-level high` → no known vulnerabilities. `gitleaks dir .` → no leaks.
- `minimumReleaseAge` blocked prettier 3.9.9 (published < 24 h earlier); pinned 3.9.8 instead.
- **Not yet verified:** CI on GitHub (needs MANUAL_STEPS §2).

### M0 security review

| Finding                                                                                                              | Disposition                                                                               |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Hooks can be bypassed with `git commit --no-verify`                                                                  | Accepted: CI `secrets` job rescans full history; GitHub push protection (MANUAL_STEPS §2) |
| Placeholder packages are `private: true` — prevents accidental npm publish before M7 release pipeline                | Intended                                                                                  |
| CI: read-only `GITHUB_TOKEN`, `persist-credentials: false`, actions pinned by SHA, gitleaks binary checksum-verified | Done                                                                                      |
| pnpm ≥ 10 blocks dependency lifecycle scripts by default; none needed so far                                         | Done; allowlist explicitly if ever required                                               |
| Git author identity was set repo-locally (`user.name`/`user.email`) because none was configured globally             | Founder to confirm                                                                        |
