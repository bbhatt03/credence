# @agent-registry/verifier

Know **which verified company is behind an AI agent** calling your MCP server, authorization server or API —
locally, in microseconds, without sending your traffic anywhere.

MCP clients identify themselves with a [Client ID Metadata Document](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration)
URL as their `client_id`. That proves domain control, not who the company is. This library checks the
`client_id` against the registry's **signed trust feed** (Ed25519 JWS, certified by a pinned offline root key)
and tells you the organization, its verification level and its status.

- **Fails open**: never throws, never blocks your traffic. If the feed is unreachable you get
  `{ verified: false, reason: 'feed_unavailable' }` (or the last good answer, within limits you set).
- **Tamper-proof**: root-pinned key certifications, strict JWS header allowlist, expiry, rollback and
  equivocation protection, sticky feed-key revocation.
- **Tiny**: dependencies are `jose` and the zero-dependency `@agent-registry/spec`. Web-standard APIs only —
  tested on Node ≥ 22 and inside Cloudflare's `workerd`; built to run on Deno and Bun.

## 5-minute quickstart

```sh
npm install @agent-registry/verifier
```

```ts
import { createVerifier } from '@agent-registry/verifier';

const verifier = createVerifier({
  feedUrl: 'https://<registry>/feed/v1/agents.jws',
  // Copy the registry's root public key from its documentation. Pinning it is the whole point:
  // nothing else — not DNS, not the CDN, not the registry's servers — can make you trust a feed.
  rootPublicJwk: { kty: 'OKP', crv: 'Ed25519', x: '<root public key>' },
});

// In your authorization endpoint / MCP request handler:
const result = await verifier.check({ clientIdUrl: clientId }); // the OAuth client_id (CIMD URL)

if (result.verified && result.level === 'L1') {
  // A company the registry has verified: show "Verified: Acme Inc (L1)" on the consent screen, allow
  // sensitive tools, raise rate limits, …
}
if (result.reason === 'revoked' || result.reason === 'suspended') {
  // The registry withdrew this client. Deny or degrade.
}
```

Running against a **local registry** (`pnpm dev` in this repo): `feedUrl: 'http://127.0.0.1:8787/feed/v1/agents.jws'`
and the root key from `apps/registry-api/.dev.vars` (`ROOT_PUBLIC_JWK`). Plain `http` is accepted only for
localhost.

### Results

| `reason`           | `verified` | Meaning                                                                |
| ------------------ | ---------- | ---------------------------------------------------------------------- |
| `ok`               | `true`     | Listed and active. `level`, `org`, `agentId` are set.                  |
| `suspended`        | `false`    | Temporarily not vouched for (investigation, failing re-checks).        |
| `revoked`          | `false`    | Permanently withdrawn by the builder or the registry.                  |
| `not_found`        | `false`    | Not in the registry (or the input is not a valid https client_id URL). |
| `feed_unavailable` | `false`    | Could not load a feed, or the last good one is too old.                |
| `feed_invalid`     | `false`    | The feed failed verification (or the verifier is misconfigured).       |

Levels: **L0** domain verified · **L1** company verified by the registry (legal entity + abuse contact) ·
**L2** reserved.

### Options

| Option                                      | Default                               |                                                                                                           |
| ------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `feedUrl`                                   | —                                     | `https` URL of `agents.jws`                                                                               |
| `rootPublicJwk`                             | —                                     | Pinned root key                                                                                           |
| `jwksUrl`                                   | `<feed origin>/.well-known/jwks.json` |                                                                                                           |
| `cacheTtlMs`                                | 60 s                                  | After this, answers trigger a background revalidation (conditional GET)                                   |
| `maxStaleMs`                                | 24 h                                  | If no refresh succeeded for this long → `feed_unavailable`                                                |
| `expiryGraceMs`                             | 1 h                                   | Accept a feed this long past `expires_at`                                                                 |
| `clockSkewMs`                               | 5 min                                 |                                                                                                           |
| `minSerial`                                 | 0                                     | Persist `verifier.state().serial` and pass it back after restarts for rollback protection across restarts |
| `maxFeedBytes`                              | 16 MiB                                |                                                                                                           |
| `requestTimeoutMs` / `initialLoadTimeoutMs` | 5 s / 5 s                             |                                                                                                           |
| `fetch`, `now`                              | globals                               | Injection for tests, proxies, Workers service bindings                                                    |
| `onEvent`                                   | —                                     | `feed_updated`, `feed_unchanged`, `refresh_failed`, `key_revoked`                                         |

`verifier.refreshIfStale()` returns a promise you can hand to `ctx.waitUntil()` on Cloudflare Workers.

### Middleware

Hono and Express adapters with ready-made policies (`requireLevel('L1')`, `requireVerified`,
`denyRevokedOrSuspended`) live in [`@agent-registry/middleware`](../middleware/README.md).

## Security notes

- What is verified, in order: strict protected header (`alg: EdDSA`, `typ: agent-feed+jws`, `kid` — nothing else)
  → `kid` not revoked by the root → key present in JWKS with a root-signed certification (thumbprint-bound, ≤ 400
  days, valid now) → signature → payload schema → `issued_at` inside the certification window and not in the future
  → not expired → serial not lower than any accepted before, and no second feed with the same serial.
- The unsigned `status.json` is not used; revalidation is a conditional GET on the signed feed itself.
- First contact (no prior serial) is trust-on-first-use bounded by feed expiry; use `minSerial` to carry state
  across restarts.
- Report vulnerabilities privately (see the repository's SECURITY.md).
