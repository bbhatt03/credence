# Progress

_Last updated: 2026-09-24 (session 2, all milestones M0–M8 complete locally)_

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
| M6 Hardening                    | ✅ done                                                       |
| M7 Deploy                       | ✅ prepared — waits on accounts/domain (MANUAL_STEPS)         |
| M8 Later (design only)          | ✅ design written (`packages/signer`)                         |

## Web polish (2026-09-24)

- Redesigned web app (light/dark, responsive), "?" help popovers on every form field, getting-started
  checklist on the organization page.
- Plain-language guide with diagrams at `/about` (`/spec` alias): problem, glossary, big picture, levels and
  statuses, builder and server-owner steps, tour of every page, trust model, FAQ, technical spec.
- E2E: axe on light and dark mode; runs with reduced motion.
- Next: public demo deploy (Vercel for the site + Cloudflare workers.dev for the API) once the founder picks a
  demo sign-in approach.

## M8 — design written

- `packages/signer`: typed interfaces (signer, request-signature verifier, feed v2 key thumbprints) and a design
  README: Web Bot Auth / RFC 9421 flow, registry integration (key directories, feed v2, registry-hosted directories
  per draft-singh-webbotauth-hosted-directories, log entry types), ID-JAG issuer notes, open questions.

## M7 — prepared (deploy waits on the founder)

- Wrangler `staging`/`production` environments (separate D1/R2/secrets/OAuth/Access; no public Worker route, no
  workers.dev), Pages project config with service bindings, `_routes.json` (anchored API paths).
- Production topology (ADR-0011): app + API on one origin; feed from an R2 custom domain via the CDN so relying-party
  polling costs no Worker requests; R2 objects carry their own `Cache-Control`.
- Workflows: `deploy` (main → staging, tag → production; migrations, Worker, Pages, smoke test; skips itself until
  configured), `backup` (daily D1 export → private R2), `release` (Changesets + npm provenance; skips until enabled).
- `tools/ops`: `check-deploy-config` (refuses REPLACE_ME), `smoke` (dogfoods the verifier; dry-run locally: all
  checks pass except the two that must fail outside production), `restore-drill`.
- `docs/MANUAL_STEPS.md` rewritten as a zero-to-production guide (13 sections, exact commands from the installed
  wrangler's own help). README polished.
- Verified offline: `wrangler deploy --dry-run --env production` bundles (211 KiB gzip); Pages Functions build.

## M6 — done

- Hardening fixes: streaming body limit (chunked bypass), malformed JSON → 400 (was 500), admin bootstrap by
  immutable GitHub id (username re-registration takeover; demotion; audited).
- Feed-signing CPU measured (≈3.7 ms / 1,000 agents) → Free-plan budget ≈1,500 agents in-request, warning logged.
- Backups (GitHub Actions → private R2) + restore drill **passed**; runbooks: restore, incident response.
- SECURITY.md, DRAFT policies (verification, privacy, terms, abuse — need legal review), `docs/SECURITY_CHECKLIST.md`
  (every brief §8 item with evidence; accepted risks R-01…R-09).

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
