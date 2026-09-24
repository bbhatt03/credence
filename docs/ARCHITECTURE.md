# Architecture

Status: **M0 draft** · Last updated: 2026-09-23

## 1. Goals and non-goals

**Goals:** let MCP servers / authorization servers (AS) / gateways decide, locally and cheaply, whether the client
calling them belongs to a verified company in good standing — without us ever seeing their traffic.

**Non-goals (MVP):** being in the request path, storing MCP traffic, payments, automated KYB, HSMs, the request
signing SDK (interfaces only).

## 2. Components

```mermaid
flowchart LR
  subgraph Builders["Agent builders"]
    B[Builder browser]
  end
  subgraph Founder["Founder / admin"]
    A[Admin browser]
    K[(Offline root key<br/>tools/keys)]
  end
  subgraph CF["Cloudflare (free tier)"]
    WEB[web app<br/>Vite+React on Pages]
    ACC{{Cloudflare Access}}
    API[registry-api<br/>Hono Worker]
    D1[(D1<br/>registry DB)]
    R2[(R2 bucket<br/>feed · JWKS · checkpoints · backups)]
    CRON([Cron Triggers])
  end
  GH[GitHub OAuth]
  DOH[DNS-over-HTTPS resolver]
  CIMD[Builder's CIMD URL<br/>+ domain challenge]
  subgraph Operators["MCP server / AS / gateway operators"]
    V[verifier library<br/>+ middleware]
  end

  B --> WEB --> API
  A --> ACC --> WEB
  ACC --> API
  API <--> D1
  API --> R2
  CRON --> API
  API --> GH
  API --> DOH
  API -->|SSRF-guarded fetch| CIMD
  K -. certification JWS<br/>(manual upload) .-> API
  V -->|GET feed/JWKS/status<br/>via CDN| R2
```

| Component                     | Responsibility                                                                                                                     | Trust notes                                                                        |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `apps/registry-api`           | REST API `/v1`, auth, domain + CIMD verification, admin review, revocation, feed generation + signing, transparency log, cron jobs | Holds the **feed signing key** (Workers secret). Only component that writes D1/R2. |
| `apps/web`                    | Builder dashboard, admin queue (behind Access), public directory, log viewer, spec page                                            | Static; talks only to the API. No secrets.                                         |
| D1                            | Registry state (see §6 of the brief / M2 migrations)                                                                               | Never holds private keys, raw session ids, raw tokens, raw IPs.                    |
| R2 (public via custom domain) | `feed/v1/agents.jws`, `feed/v1/agents.json`, `feed/v1/status.json`, `.well-known/jwks.json`, `log/checkpoints/*`                   | Public, integrity comes from signatures, not from R2.                              |
| R2 (private prefix / bucket)  | D1 backups                                                                                                                         | Not publicly routed.                                                               |
| `packages/verifier`           | Fetch + verify + cache feed, `check()` lookup, fail-open                                                                           | Pins the **root public key**. Runs in operators' infra.                            |
| `tools/keys`                  | Offline root key generation, feed-key certification                                                                                | Runs on founder's machine only; root private key never uploaded.                   |

## 3. Key flows

### 3.1 Builder onboarding → agent in feed

```mermaid
sequenceDiagram
  autonumber
  actor B as Builder
  participant API as registry-api
  participant GH as GitHub OAuth
  participant DNS as DoH resolver
  participant Site as builder domain
  participant D1
  participant R2

  B->>API: GET /v1/auth/github/start
  API->>GH: authorize (state + PKCE)
  GH-->>API: callback code
  API->>D1: upsert user, create session (store SHA-256(session id))
  B->>API: POST /v1/organizations
  B->>API: POST /v1/organizations/{id}/domain-verifications (dns_txt | well_known)
  API-->>B: challenge token (shown once; only hash stored)
  B->>Site: publish TXT / .well-known file
  B->>API: POST .../domain-verifications/{id}/check
  API->>DNS: TXT _agent-registry-challenge.<domain>
  API->>Site: or GET /.well-known/agent-registry-challenge.txt
  API->>D1: domain verified → org L0
  B->>API: POST /v1/agents { cimd_url, ... }
  API->>DNS: resolve host, reject special-use IPs
  API->>Site: GET cimd_url (no redirects, 5 s, size cap, JSON only)
  API->>D1: store agent + document hash, append log entry
  API->>R2: regenerate + sign feed (serial+1)
```

### 3.2 Company verification (L1) and revocation

```mermaid
sequenceDiagram
  autonumber
  actor B as Builder
  actor A as Admin
  participant ACC as Cloudflare Access
  participant API as registry-api
  participant D1
  participant R2
  B->>API: POST /v1/organizations/{id}/company-verifications (minimal data)
  A->>ACC: login (SSO/OTP)
  ACC->>API: request + Access JWT
  API->>API: verify Access JWT AND users.role = admin
  A->>API: POST /v1/admin/company-verifications/{id}/approve
  API->>D1: org → L1, audit_event, log_entry (level changed)
  API->>R2: new signed feed
  A->>API: POST /v1/revocations {subject: agent|org, reason_code}
  API->>D1: status → revoked, audit_event, log_entry
  API->>R2: new signed feed (revoked entry kept ≥ 1 expiry window)
```

### 3.3 Operator verification (no traffic reaches us)

```mermaid
sequenceDiagram
  autonumber
  participant C as MCP client
  participant S as MCP server / AS<br/>(with verifier)
  participant CDN as Feed CDN (R2)
  Note over S: startup: createVerifier({ feedUrl, rootPublicJwk })
  S->>CDN: GET agents.jws + jwks.json (background, cached)
  S->>S: verify root→feed-key cert, JWS sig, expiry, serial ≥ last seen
  loop every ~60 s
    S->>CDN: GET status.json (If-None-Match)
    CDN-->>S: 304 or new serial → refetch feed
  end
  C->>S: OAuth/MCP request with client_id = CIMD URL
  S->>S: verifier.check({ clientIdUrl }) — in-memory lookup
  S->>S: policy(result) → allow / deny / degrade
  Note over S: feed unreachable → { verified:false, reason:'feed_unavailable' } (fail open)
```

## 4. Key hierarchy

```mermaid
flowchart TB
  ROOT["Root key (Ed25519)<br/>offline, founder-held<br/>public JWK pinned in verifier"]
  F1["Feed key A (active)<br/>Workers secret"]
  F2["Feed key B (next)<br/>Workers secret"]
  CERT1["certification JWS<br/>(root signs feed key A's public JWK + validity)"]
  CERT2["certification JWS<br/>(root signs feed key B)"]
  FEED["agents.jws<br/>kid = A"]
  CKPT["log checkpoint JWS<br/>kid = A"]
  ROOT --> CERT1 --> F1
  ROOT --> CERT2 --> F2
  F1 --> FEED
  F1 --> CKPT
```

- JWKS at `/.well-known/jwks.json` lists feed public keys, each accompanied by its root certification.
- The verifier accepts a feed only if: `kid` is in JWKS → its certification verifies under the pinned root → current
  time is within the certification's validity → the feed JWS verifies under that key.
- Rotation: publish B as `next` (certified) → switch signing to B → retire A after max feed lifetime. See
  `docs/runbooks/key-rotation.md` (M3).

## 5. Transparency log

- `log_entries` form a hash chain: `entry_hash = SHA-256(prev_hash || JCS(entry))`, genesis `prev_hash` = 32 zero bytes.
- Entries: agent registered, level changed, status changed, revocation, key rotation.
- Daily cron signs a checkpoint `{seq, root_hash, issued_at}` (JWS, feed key) → R2 `log/checkpoints/`.
- The feed embeds the latest checkpoint so verifiers can bind feed state to log state.
- Public API speaks in `seq` + `root_hash` so a Merkle tree (RFC 9162-style) can replace the chain later (ADR-0006).

## 6. Deployment topology (ADR-0011)

| Env        | App + API origin                                                                 | Feed origin (CDN)                                  | Worker                                      | D1                 | R2                                                          |
| ---------- | -------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------- | ------------------ | ----------------------------------------------------------- |
| local      | `http://localhost:5173` (Vite proxies `/v1`, `/feed`, `/log/v1`, `/.well-known`) | same (Worker serves R2 objects)                    | `wrangler dev` :8787                        | local              | local                                                       |
| staging    | `https://staging.<domain>` (Pages → service binding)                             | `https://feed.staging.<domain>` (R2 custom domain) | `registry-api-staging` (no public route)    | `registry-staging` | `registry-feed-staging`                                     |
| production | `https://<domain>`                                                               | `https://feed.<domain>`                            | `registry-api-production` (no public route) | `registry-prod`    | `registry-feed-prod`; backups in private `registry-backups` |

## 7. Free-tier budget (verified 2026-09-23, see ADR-0004)

| Resource        | Free limit                                                      | Our expected use                                              | Risk                                                                                        |
| --------------- | --------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Worker CPU      | **10 ms / invocation** (network wait excluded)                  | Feed JCS + sign per regeneration                              | **High at scale** — feed of ~thousands of agents may exceed 10 ms. Mitigations in ADR-0004. |
| Worker requests | 100k / day                                                      | Builders + admin + cron; operators hit R2/CDN, not the Worker | Low                                                                                         |
| Subrequests     | 50 / invocation                                                 | DoH + CIMD fetch + R2 puts                                    | Low                                                                                         |
| D1 queries      | 50 / invocation; 5M rows read / 100k written per day; 500 MB/DB | Low volume                                                    | Low; per-invocation query cap shapes feed generation                                        |
| Cron Triggers   | 5 / **account** (shared by staging + prod)                      | 2 per env                                                     | Medium — budget carefully                                                                   |
| R2              | 10 GB, 1M Class A, 10M Class B / month, free egress             | Feed writes on change; reads cached at edge                   | Low; **R2 requires a payment method on file**                                               |

## 8. Scheduled jobs (per environment, 2 cron triggers)

1. `*/5 * * * *` — feed safety net: regenerate if dirty or within 25% of expiry.
2. `17 3 * * *` — daily: log checkpoint, CIMD re-checks, domain re-verification, expiry sweeps (dispatch inside one handler).

D1 backup runs from **GitHub Actions** (scheduled workflow running `wrangler d1 export` → R2), because a Worker cannot
export D1. See ADR-0004.
