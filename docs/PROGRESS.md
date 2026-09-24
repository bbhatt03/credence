# Progress

_Last updated: 2026-09-24 (session 2, after M2)_

Mode: **local-first, autonomous** (founder, 2026-09-23: "do whatever you need to do… local first"). No domain, no
hosting, no external accounts until the founder decides. See ADR-0009.

## Milestones

| Milestone                       | Status                                                   |
| ------------------------------- | -------------------------------------------------------- |
| M0 Foundations                  | ✅ done (CI not yet run on GitHub — no remote by choice) |
| M1 Spec + crypto core           | ✅ done                                                  |
| M2 Registry API core            | ⏳ next                                                  |
| M3 Feed, JWKS, transparency log | ⬜                                                       |
| M4 Verifier + middleware        | ⬜                                                       |
| M5 Web app                      | ⬜                                                       |
| M6 Hardening                    | ⬜                                                       |
| M7 Deploy                       | ⬜ prepared only (no accounts)                           |

## M2 — done

- D1 schema (16 tables, hashed secrets, partial unique indexes for "one verified owner per domain" and "one pending
  company review per org"). Agent level is derived from the org (deviation from brief §6, documented in the migration).
- Hono + `@hono/zod-openapi` API: 30+ routes, OpenAPI 3.1 at `/v1/openapi.json`, RFC 9457 errors, cursors,
  idempotency keys, D1 rate limits, security headers, redacting JSON logger.
- GitHub OAuth (state bound to browser + PKCE S256), server-side sessions, CSRF (Origin + HMAC token),
  admin = role + Cloudflare Access JWT (outside dev).
- Domain verification (DNS TXT via DoH, well-known file), CIMD validation per draft-02 with SSRF-safe fetch.
- Company (L1) review, suspension/reinstatement, permanent revocation (org revocation cascades), abuse reports.
- Hash-chained transparency log appended atomically with every trust-relevant change.
- Local-first: dev login + simulated `.example`/`.test` network; verified end-to-end against real `wrangler dev`.
- Tests: 213 in workerd (lifecycle, full authorization matrix with completeness check, CSRF, sessions, SSRF,
  OAuth, config safety) + unit tests. Whole repo: 592 tests.

## M1 — done

- `packages/spec`: constants, wire types, CIMD/issuer URL rules, lookup normalization, dependency-free guards,
  zod schemas + generated JSON Schemas, ULID ids, test vectors. 100 % lines.
- `packages/crypto`: RFC 8785 JCS (in-house, zero deps), SHA-256, strict EdDSA compact JWS, feed-key certification,
  key revocations, feed/checkpoint signing, hash chain. 98.8 % lines.
- Deterministic signed vectors (26 files) in `packages/spec/test-vectors/signed/`, regenerated and byte-compared in tests.
- `tools/keys` CLI: root:generate (encrypted JWE), feed:generate, feed:certify, cert:verify, revoke, log:verify, dev:setup.
- Coverage gates (≥ 95 % on spec/crypto/verifier) enforced by `pnpm test:coverage` in CI.

Evidence: 380 tests passing; RFC vectors mechanically cross-checked against RFC text; CLI smoke-tested end to end.

## Open questions (need founder; defaults applied)

| ID         | Question                  | Default applied                               |
| ---------- | ------------------------- | --------------------------------------------- |
| Q1         | Product name + domain     | placeholder `agent-registry`; spec not frozen |
| Q-SPEC-1/2 | CIMD redirects / body cap | none / 5 KiB (CIMD draft-02)                  |
| Q-TM-2     | Feed lifetime             | 24 h                                          |

## Decisions

ADR-0002…0008 accepted (delegated). ADR-0005 updated (JCS in-house, header allowlist, `EdDSA` kept despite
RFC 9864, key revocation list, root-key JWE). ADR-0009 local-first development mode.

## Risks being tracked

- Workers Free 10 ms CPU per invocation vs feed signing at scale (ADR-0004) — benchmark in M3.
- R2 requires a payment method on file (unverified in official docs) — only relevant at deploy time.
- Dev-only shims (dev login, simulated network, Access bypass) must be impossible to enable outside development.
