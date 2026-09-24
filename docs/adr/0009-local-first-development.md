# 0009 — Local-first development mode

- Status: Accepted (decision delegated by founder, 2026-09-23)
- Date: 2026-09-23

## Context

The founder is not registering a domain or creating hosted infrastructure yet. Everything must be runnable and
reviewable on one machine, and deploying later must be a configuration change, not a rewrite.

## Decision

1. **All origins and hostnames are configuration.** Defaults point at `localhost`; production values are set in
   `wrangler.jsonc` `env.production` when the domain exists. No code contains a hostname.
2. **The Worker serves feed objects itself** (`/feed/v1/*`, `/.well-known/jwks.json`, `/log/v1/*`) by proxying R2
   with the correct cache headers. In production, the R2 custom domain can serve the same keys directly; both paths
   serve identical bytes, so verifiers do not care.
3. **Development-only affordances**, all refused at startup unless `ENVIRONMENT=development`:
   - _Dev login_ (`POST /v1/dev/login`) instead of GitHub OAuth, so no OAuth app is needed locally.
   - _Admin without Cloudflare Access_: in development, the app-level admin role check still applies; the Access
     JWT check is skipped. In any other environment a missing/invalid Access JWT is a hard failure.
   - _Simulated network_ for domain challenges and CIMD documents on hostnames under `.example` / `.test`, so the full
     registration flow can be clicked through without owning a domain. Real hostnames still use real DNS-over-HTTPS
     and real fetches, with all SSRF protections.
4. `pnpm dev` starts API + web together; `pnpm seed` loads demo data; `tools/keys dev:setup` creates throwaway keys.

## Consequences

The local experience matches production code paths except for three clearly fenced shims, each with tests proving
it cannot be enabled outside development. The shims are the main new risk (misconfiguration) and are covered in the
threat model.
