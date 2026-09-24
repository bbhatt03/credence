# Progress

_Last updated: 2026-09-24 (session 2, after M5)_

Mode: **local-first, autonomous** (founder, 2026-09-23: "do whatever you need to do… local first"). No domain, no
hosting, no external accounts until the founder decides. See ADR-0009.

## Milestones

| Milestone                       | Status                                                        |
| ------------------------------- | ------------------------------------------------------------- |
| M0 Foundations                  | ✅ done (CI defined; not run on GitHub — no remote by choice) |
| M1 Spec + crypto core           | ✅ done                                                       |
| M2 Registry API core            | ✅ done                                                       |
| M3 Feed, JWKS, transparency log | ✅ done                                                       |
| M4 Verifier + middleware        | ✅ done                                                       |
| M5 Web app                      | ✅ done                                                       |
| M6 Hardening                    | ⏳ next                                                       |
| M7 Deploy                       | ⬜ prepared only (no accounts)                                |

## M5 — done

- Vite + React SPA (no UI kit, no router dependency): directory, agent pages, transparency log with in-browser
  chain + checkpoint verification, spec page, abuse report form, GitHub/dev sign-in, builder dashboard
  (organizations, domain proof with dev "simulate publishing", agent registration, company verification, members,
  re-check/rename/revoke) and admin console (review queue, org actions, abuse triage, audit log).
- Strict CSP (Pages `_headers` + `vite preview`), raw HTML banned by lint.
- Playwright (6 tests, production build + fresh `wrangler dev`): login, register agent, admin approve (L1), revoke,
  in-browser log verification, CSP-violation watch, axe WCAG 2.2 A/AA on all key pages — **0 violations**. CI job added.
- E2E found and fixed: dev proxy `/log` prefix swallowing `/login`; three confirmation messages lost when their
  section unmounted after success.

## M4 — done

- `@agent-registry/verifier`: root-pinned, fail-open, stale-while-revalidate verifier (66 tests, 98.9 % lines) plus a
  workerd test project proving it runs in the Workers runtime. Packed tarballs installed into a clean project and
  verified in plain Node (3 packages: verifier, spec, jose).
- `@agent-registry/middleware`: Hono (`/hono`) and Express (`/express`) adapters + policies (18 tests, 98 %).
- Examples: MCP-style server granting tools by level (4 tests; run live against `wrangler dev`: L0 agent sees
  2 tools and is refused the L1 tool; unknown client sees 1), consent-screen badge with XSS tests.
- ADR-0010 (verifier design). Coverage script fixed (negated project filters combine as OR; workerd projects now
  share a `workerd/` prefix).

## M3 — done

- Signed trust feed: built from D1 (revoked entries kept 30 days), validated, signed with the active feed key,
  published to R2 as `agents.jws` / `agents.json` / `status.json` + JWKS with root certifications. Served by the
  Worker with ETag/304, cache headers and CORS.
- Publication after every successful mutation (`waitUntil`) plus a 5-minute cron safety net; D1 lease (one publisher)
  and change counter (no lost updates); strictly increasing serials.
- Keys: verified against the pinned root on every use; `next` key staging; `key_rotation` log entries; old keys stay
  in JWKS as `retired` until their certification expires; `KEY_REVOCATIONS` makes the Worker refuse a revoked key.
- Transparency log: daily signed checkpoints (`/log/v1/checkpoints/latest.jws`, numbered, `GET /v1/log/checkpoints`).
- Re-verification cron: CIMD documents (3-day grace) and domains (7-day grace) with automatic, reversible
  system suspensions.
- Tools: `keys log:fetch`, `keys feed:verify` (external audit against the pinned root).
- Runbooks: key rotation, key compromise, revocation.
- Evidence: 226 workerd tests incl. the M3 acceptance test (register → feed → verifies to root → revocation in next
  feed → log verifies against signed checkpoint); live run against `wrangler dev` with `--test-scheduled`:
  `feed:verify` OK, `log:fetch` + `log:verify` OK.

## M2 — done

- D1 schema, Hono + OpenAPI API (30+ routes), RFC 9457 errors, cursors, idempotency keys, D1 rate limits,
  security headers, redacting logger.
- GitHub OAuth (state + PKCE), sessions, CSRF, admin = role + Cloudflare Access JWT.
- Domain verification (DNS TXT / well-known), CIMD validation (draft-02) with SSRF-safe fetch, company (L1)
  review, suspension/revocation, abuse reports, hash-chained log.
- Local-first: dev login + simulated `.example`/`.test` network; verified against real `wrangler dev`.
- Full authorization matrix (anonymous/outsider/member/owner/admin × every protected route, with a completeness check).

## M1 — done

- `packages/spec` (100 % lines), `packages/crypto` (98.8 %), deterministic signed vectors, `tools/keys` CLI with
  passphrase-encrypted root key. RFC 8785/8037/8032 vectors mechanically cross-checked against RFC text.

## M0 — done

- Repo, docs, ADRs, monorepo tooling, hooks (gitleaks, lint, typecheck, Conventional Commits), CI workflows.
- Hooks proven to reject a bad commit message, a force-added `.dev.vars` and a planted token.

## Open questions (need founder; defaults applied)

| ID           | Question                                                 | Default applied                               |
| ------------ | -------------------------------------------------------- | --------------------------------------------- |
| Q1           | Product name + domain                                    | placeholder `agent-registry`; spec not frozen |
| Q-SPEC-1/2   | CIMD redirects / body cap                                | none / 5 KiB (CIMD draft-02)                  |
| Q-TM-2       | Feed lifetime                                            | 24 h                                          |
| Git identity | Repo-local `user.name`/`user.email` set to the founder's | confirm                                       |

## Decisions

ADR-0002…0009 accepted (delegated). Notable: JCS in-house (0005), `EdDSA` kept despite RFC 9864 (0005),
local-first dev mode (0009), free-tier throughput limits (0004 addendum). Agent level derived from org (migration 0001).

## Process notes

- Scripted edits are now always asserted; a silent-miss problem was found in M3 and M0–M3 edits were re-audited
  (see THREAT_MODEL review log).
- Some commits in M2/M3 were split by area and are not individually buildable (e.g. app core before routes); the
  pre-commit hook checks the working tree. Future milestones keep each commit green on its own.

## Risks being tracked

- Workers Free 10 ms CPU per invocation vs feed signing at scale (ADR-0004) — benchmark in M6.
- Re-check throughput ≈ 864 CIMD + 864 domain checks/day on the free plan (ADR-0004 addendum).
- R2 requires a payment method on file (unverified in official docs) — only relevant at deploy time.
- Dev-only shims (R-03) — covered by config validation and tests.
