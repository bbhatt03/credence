# 0010 — Verifier design: fail-open semantics, revalidation, packaging

- Status: Accepted (decision delegated by founder, 2026-09-24)
- Date: 2026-09-24

## Context

`@agent-registry/verifier` runs inside other companies' authorization paths. It must never become their outage,
must never be fooled into trusting a forged or stale feed, and should add as little supply-chain surface as possible.

## Decision

1. **Never throw.** Every public method resolves. Misconfiguration (bad root key, bad URL, http outside localhost)
   yields `feed_invalid` answers rather than exceptions at construction time.
2. **Answer from the last verified feed** (stale-while-revalidate); revalidate in the background after
   `cacheTtlMs`; single-flight; exponential backoff (≤ 60 s) after failures. Stop answering `verified` when the feed is
   past `expires_at + expiryGraceMs` or no refresh has succeeded for `maxStaleMs`.
3. **Revalidate with a conditional GET on the signed feed**, not on the unsigned `status.json`. It is equally cheap
   (304 from the CDN) and removes any question of trusting unsigned hints. `status.json` remains for monitors.
4. **Independent implementation** of verification (not the registry's internal crypto package), on `jose` + Web
   Crypto, so relying parties audit a small codebase. Both are tested against the same committed vectors.
5. **Rollback / equivocation:** reject serials lower than the highest seen (`minSerial` seeds it across restarts);
   reject a second, different feed with the same serial.
6. **Sticky key revocation:** kids in a root-signed `key_revocations` list are refused for the life of the process,
   and a cached feed signed by a newly revoked key is dropped immediately.
7. **Transport:** https only; plain http allowed for `localhost`/`127.0.0.1`/`[::1]` (local development).
8. **Packaging:** runtime deps `jose` + `@agent-registry/spec` (zero deps; `zod` is an optional peer for its `./zod`
   entry). Built with `tsc` to ESM + `.d.ts`; `publishConfig.exports` points at `dist`. Verified by packing and
   installing the tarballs into a clean project (3 packages total). Packages stay `private` until the M7 release flow.
9. **Middleware** is a separate package with subpath exports (`/hono`, `/express`), structurally typed for Express.

## Consequences

Relying parties get availability by default and can choose strictness via policies. A first-contact verifier
trusts the first valid feed it sees (bounded by expiry); `minSerial` mitigates across restarts.
