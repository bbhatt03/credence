# CLAUDE.md — project brief for AI assistants and humans

> Condensed from the founder's original brief. When this file and the code disagree, raise it.
> Working name: **agent-registry** (placeholder until the product name/domain is chosen — see ADR-0007).

## Product (one sentence)

A neutral registry that verifies the **company behind each AI agent (MCP client)**, so MCP server and API
operators can see which verified company is calling them and set access policy, instead of hand-maintaining allowlists.

- MCP spec 2026-07-28 makes **Client ID Metadata Documents (CIMD)** the preferred client identification: the
  `client_id` is an HTTPS URL serving JSON metadata. CIMD proves only domain control. We add a shared, signed,
  auditable trust list (the spec explicitly allows AS "trust policies" — we are one).
- **Three parts:** Registry (builders sign up, verify domain, register agents, request company verification; admin
  reviews manually) · Signed Trust Feed (JWS on CDN, verified locally by servers; we never see MCP traffic) ·
  Verifier (open-source TS library + Hono/Express middleware).
- **Levels:** L0 Domain (proved control of CIMD domain) · L1 Company (L0 + legal company verified manually + abuse
  contact) · L2 Hardened (schema only, no flow). **Statuses:** `active`, `suspended`, `revoked`.
- **Out of scope for MVP:** payments, automated KYB, Web Bot Auth signing SDK (interfaces only), SOC 2, HSMs, any
  proxy in the traffic path, blockchain, ML reputation.

## Hard constraints

1. **$0 infrastructure.** Free tiers only; the only spend is the domain. If something needs a paid plan: stop, tell
   the founder, offer a free alternative. (Note: Workers Free = 10 ms CPU/invocation — see ADR-0004.)
2. **Privacy by design.** Store only org details, agent metadata, verification results, audit events. Never MCP
   requests, prompts, tool calls or end-user data.
3. **Verifier fails open.** Feed unavailable → `verified: false` with reason (or last valid cached result within its
   window). Never throws to the caller, never blocks traffic.
4. **Standards only:** OAuth 2.1 / CIMD, JWS/JWK/JWKS (RFC 7515/7517), Ed25519 (EdDSA), RFC 8785 JCS when hashing
   JSON, RFC 9421 / Web Bot Auth later. **Never invent cryptography.**

## Stack (all free tier)

TypeScript strict (no `any`; `unknown` + narrowing) · pnpm workspaces (no Turborepo) · Hono on Cloudflare Workers +
`@hono/zod-openapi` · D1 (wrangler migrations) · R2 for feed/JWKS/checkpoints on custom domain · Cron Triggers ·
Vite + React on Pages · GitHub OAuth login, server-side sessions in D1 · Admin behind Cloudflare Access + app role
check · zod at every trust boundary · `jose` + Web Crypto · Vitest (+ `@cloudflare/vitest-pool-workers`) ·
Playwright · ESLint (typescript-eslint strict-type-checked) + Prettier · GitHub Actions · Changesets for npm.

Pinned toolchain: Node 24 LTS for dev; CI on Node 22 + 24; pnpm 11 (via `packageManager`); TypeScript 6.0.x
(typescript-eslint does not support TS 7 yet); Vitest 4.1.x (required by the Workers pool). See ADR-0008.

## Repository layout

```
docs/            ARCHITECTURE, THREAT_MODEL, SPEC, API, PROGRESS, MANUAL_STEPS, runbooks/, policies/, adr/
apps/registry-api  Hono Worker + D1 + R2 + cron
apps/web           Vite React on Pages
packages/spec      zod schemas, TS types, JSON Schemas, test vectors
packages/crypto    JCS, hashing, sign/verify, key certification (internal)
packages/verifier  PUBLIC npm package — feed fetch/verify/cache, fail-open
packages/middleware Hono + Express adapters
packages/signer    interfaces + README only (Web Bot Auth later)
examples/          mcp-server-hono, consent-badge
tools/keys         offline root key + feed-key certification scripts (founder runs locally)
```

## Working rules (apply to every session)

- **Milestones in order (M0…M8).** Start each with a short plan (files, steps, tests) and **wait for approval**. End
  each with: what was built, how it was tested, what's left — then stop.
- **Keep `docs/PROGRESS.md` updated** after every work session (done / in progress / next / open questions / decisions).
- **Ask, don't guess.** Unclear requirement or real trade-off → ask with a recommendation. Record decisions as ADRs in
  `docs/adr/NNNN-title.md` (status: Proposed → Accepted by founder).
- **Ask before adding any dependency**; justify each in one line. Fewest possible in `packages/verifier`.
- **Secrets never touch the repo.** Only `wrangler secret`; `.dev.vars.example` with placeholders; gitleaks pre-commit + CI.
- **Manual steps** (founder's accounts, browser, money, key ceremonies) go in `docs/MANUAL_STEPS.md` with exact
  click-by-click / command-by-command instructions. Never attempt them.
- **Small Conventional Commits** (`feat:`, `fix:`, `test:`, `docs:`, `chore:`, `ci:`), one logical change each, tests
  passing before each commit.
- **Verify current docs** before relying on any platform feature/limit; record the date checked in the ADR.
- **Security review pass** at the end of every milestone: findings fixed or recorded as accepted risk.

## Definition of done (any feature)

Typed + validated input · unit (+ integration where relevant) tests · error handling · logs without sensitive data ·
docs updated · `pnpm lint && pnpm typecheck && pnpm test` clean.

## Coding standards

- Small pure functions, clear names, no clever one-liners in security code.
- Typed error classes/results at boundaries; never leak internals or stack traces to clients (RFC 9457 problem+json).
- Time is always UTC ISO-8601; **inject a clock** for tests. Inject `fetch` and randomness where they affect trust decisions.
- Public IDs are prefixed ULIDs (`org_`, `agt_`); never expose sequential DB ids.
- Config via typed env bindings validated at startup.
- Every package has a README (purpose, install, usage, security notes). Public APIs have TSDoc.
- Tests: arrange-act-assert, no network in unit tests, deterministic fixtures, **success and failure cases for every
  branch that makes a trust decision**. Crypto paths get known-answer test vectors. Verifier/crypto/spec ≥ 95% line coverage.
- Logs: structured JSON, no tokens, no full emails, IPs hashed with a secret salt.

## Commands

```sh
corepack pnpm install        # or `pnpm install` once pnpm is on PATH
pnpm lint | pnpm typecheck | pnpm test | pnpm format:check
pnpm setup:hooks             # point git at .githooks (gitleaks + lint + conventional commit check)
```

## Key specs (details in docs/SPEC.md)

- CIMD validation follows draft-ietf-oauth-client-id-metadata-document-02: https, path required, no userinfo/fragment/
  dot-segments, **no redirects followed**, 5 s timeout, small body cap, JSON only, `client_id` == URL exactly,
  SSRF checks against special-use IPs.
- Feed: compact JWS, `alg: EdDSA`, `typ: agent-feed+jws`, JCS payload, strictly increasing `serial`, `expires_at`.
- Keys: offline Ed25519 **root** certifies online Ed25519 **feed** keys; verifier pins root; active + next keys.
- Transparency log: `entry_hash = SHA-256(prev_hash || JCS(entry))`, daily signed checkpoint; Merkle-ready API.

## Current state (2026-09-24)

- M0–M6 built and tested locally; M7 deploy is one guided command (`docs/DEPLOY.md`; full setup `docs/MANUAL_STEPS.md`);
  M8 designed (`packages/signer/README.md`). Mode: local-first, decisions delegated (ADR-0009).
- Daily commands: `pnpm setup:local` (dev keys + local D1), `pnpm dev` (API :8787 + web :5173), `pnpm check`,
  `pnpm test:coverage`, `pnpm --filter @agent-registry/web e2e`, `node tools/ops/restore-drill.ts`.
- `pnpm prod:local` = production build through the Pages runtime + service binding (http://localhost:8788); the
  E2E suite uses the same topology. `pnpm deploy:cloudflare [--dry-run]` = guided no-domain deploy (docs/DEPLOY.md).
- Web design system: `apps/web/src/styles/` (tokens, base, components, home, guide); motion in `src/motion.ts`
  (GSAP + Lenis; always gate on reduced motion; never inline `data:` assets — CSP). ADR-0012.
- Workers tests run inside workerd (`workerd/*` vitest projects, no V8 coverage there).
- Relative imports use `.ts` extensions (Node runs the tools directly; `tsc` rewrites on build).
- Admins are bootstrapped by numeric GitHub id (`ADMIN_GITHUB_IDS`), never by username.
- When scripting edits, assert that the anchor text exists — prettier reflows files and silent misses happened.
