# Agent Registry Specification (DRAFT v0)

Status: **Draft v0 — executable in `packages/spec` + `packages/crypto` with test vectors (M1). Not frozen** until the
product name is chosen (the DNS label and JWS `typ` values embed the working name).
Key words MUST, SHOULD, MAY are per RFC 2119/8174.

References checked 2026-09-23:

- MCP Authorization, spec version 2026-07-28 (`basic/authorization`, `client-registration`, `security-considerations`).
- draft-ietf-oauth-client-id-metadata-document-02 (2026-07-06). MCP normatively cites `-00`; we track the latest draft
  and note differences.
- RFC 7515 (JWS), 7517 (JWK), 7638 (JWK thumbprint), 8037 (EdDSA/OKP in JOSE), 8785 (JCS), 9457 (problem+json).

## 1. Identifiers

- `agent_id`: `agt_` + ULID (26 chars, Crockford base32, uppercase). `org_id`: `org_` + ULID.
- `client_id` / `cimd_url`: the agent's CIMD URL, stored **exactly as registered** and also as a **lookup key**
  (normalized, §6).
- `issuer_url` (optional): an agent-provider issuer URL (for ID-JAG style flows later). Same normalization.

## 2. Verification levels and statuses

| Level | Requirements                                                                                          |
| ----- | ----------------------------------------------------------------------------------------------------- |
| `L0`  | Org proved control of the domain hosting the CIMD document (§4) and the CIMD document validated (§3). |
| `L1`  | L0 + legal company verified by registry admin + abuse contact on file.                                |
| `L2`  | Reserved (key-management attestation). Present in schemas; never issued in MVP.                       |

An agent's feed `level` is the org's level, capped by agent-specific conditions (e.g. an agent whose CIMD host lost
domain verification drops out of L0 → removed or marked, see §5.4).

| Status      | Meaning for verifiers                                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------------- |
| `active`    | Assertion holds.                                                                                              |
| `suspended` | Temporarily not vouched for (investigation, failed re-check). `verified: false, reason: 'suspended'`.         |
| `revoked`   | Permanently withdrawn. `verified: false, reason: 'revoked'`. Kept in feed ≥ 1 expiry window after revocation. |

## 3. CIMD validation (at registration and on periodic re-check)

### 3.1 URL rules

A `cimd_url` MUST:

1. parse as an absolute URL with scheme `https`;
2. have a non-empty path other than `/`;
3. contain no userinfo, no fragment, no `.`/`..` path segments (CIMD draft);
4. use the default port (443) — **stricter than CIMD**, which permits ports; reduces SSRF surface;
5. have a DNS hostname (no IPv4/IPv6 literals), which after normalization equals, or is a subdomain of, a domain the
   org has verified (§4).

Query strings are allowed by CIMD; we accept them but discourage them (open question Q-SPEC-3).

### 3.2 Fetch rules (SSRF-safe)

1. Resolve A and AAAA via DNS-over-HTTPS; reject if **any** answer is in a special-use range (IANA IPv4/IPv6
   special-purpose registries: private, loopback, link-local, CGNAT, multicast, reserved, documentation, IPv4-mapped/
   -translated IPv6, etc.).
2. `GET` with `redirect: 'manual'`; **any 3xx is a failure** (CIMD draft: MUST NOT follow redirects). The brief allowed
   one re-validated redirect; we follow the draft (Q-SPEC-1).
3. 5 s total timeout; read at most **5 KiB** (CIMD draft recommendation; brief said 16 KB — Q-SPEC-2); status MUST be 200;
   `Content-Type` MUST be `application/json` (parameters allowed).
4. Never send cookies or credentials; fixed `User-Agent` identifying the registry.

### 3.3 Document rules

- Valid JSON object with `client_id` (string, **exactly equal** to the URL as registered), `client_name` (non-empty
  string), `redirect_uris` (non-empty array of URLs; each `https:` or loopback `http:`).
- MUST NOT contain `client_secret` or `client_secret_expires_at`; MUST NOT contain private key material (e.g. a JWK
  with `d`).
- We store `document_sha256 = SHA-256(JCS(document))` and re-check daily; a changed hash is recorded and flagged, a
  failed fetch/validation starts a grace period (default 72 h) after which the agent is `suspended`.

## 4. Domain verification

- Token: 32 random bytes, base64url (43 chars), shown to the builder once. Stored as `SHA-256(token)`. Expires in 7 days.
  Single use: consumed on successful check.
- `dns_txt`: TXT record at `_agent-registry-challenge.<domain>` with value `agent-registry-verification=<token>`.
- `well_known`: `https://<domain>/.well-known/agent-registry-challenge.txt` whose body (trimmed) equals the same string.
  Fetched under §3.2 rules.
- Re-verification: daily. After failures exceeding a grace period (default 7 days) the domain becomes unverified,
  dependent agents drop out of L0 (suspended), and the dashboard shows a notice.
- Re-verification uses a persistent (non-expiring) record the builder leaves in place; its hash is stored.
  (Detail to finalize in M2 — Q-SPEC-4.)

## 5. Trust feed

### 5.1 Locations (on the feed custom domain)

| Path                                                              | Content                                                                                   | Cache-Control (proposal)                            |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `/feed/v1/agents.jws`                                             | compact JWS (§5.2)                                                                        | `public, max-age=60, stale-if-error=86400` + `ETag` |
| `/feed/v1/agents.json`                                            | the same payload, unsigned, pretty-printed — **for humans only**                          | `public, max-age=60`                                |
| `/feed/v1/status.json`                                            | `{ "serial", "issued_at", "expires_at", "jws_sha256" }` — unsigned hint for cheap polling | `public, max-age=30` + `ETag`                       |
| `/.well-known/jwks.json`                                          | feed public keys + root certifications (§5.5)                                             | `public, max-age=300`                               |
| `/log/v1/checkpoints/latest.jws`, `/log/v1/checkpoints/<seq>.jws` | signed checkpoints (§7)                                                                   | latest: `max-age=60`; numbered: `immutable`         |

### 5.2 Feed JWS

- Protected header: `{"alg":"EdDSA","kid":"<feed kid>","typ":"agent-feed+jws"}`. No other algorithms are valid.
- Payload: UTF-8 bytes of `JCS(payload)`.

```json
{
  "version": 1,
  "serial": 42,
  "issued_at": "2026-01-01T00:00:00Z",
  "expires_at": "2026-01-02T00:00:00Z",
  "log_checkpoint": { "seq": 1234, "root_hash": "<hex sha-256>" },
  "agents": [
    {
      "agent_id": "agt_01J...",
      "cimd_url": "https://ai.acme.com/oauth/client.json",
      "issuer_url": null,
      "org": { "display_name": "Acme Inc", "domain": "acme.com", "country": "US" },
      "level": "L1",
      "status": "active",
      "updated_at": "2026-01-01T00:00:00Z"
    }
  ]
}
```

- `serial`: positive integer, strictly increasing across all feeds ever issued in an environment.
- `log_checkpoint`: the transparency-log head (`seq`, `entry_hash` of that entry) at issuance — the signed feed
  itself attests the head. Separately signed daily checkpoints live under `/log/v1/checkpoints/`.
- Entries: every agent of an organization with a level; `status` is the worse of agent and organization status;
  `level` is the organization's level; revoked entries are kept for 30 days after revocation.
- Times: RFC 3339 UTC with `Z`, second precision.
- `agents` sorted by `agent_id` for deterministic output. `country`: ISO 3166-1 alpha-2 or `null`.
- Contains `active` and `suspended` entries, and `revoked` entries until `revoked_at + feed_lifetime` has passed.

### 5.3 Freshness

- Default feed lifetime 24 h (Q-TM-2). Regenerated on every relevant change and by cron safety net.

### 5.4 Revalidation

Verifiers SHOULD revalidate with a conditional GET (`If-None-Match`) on `agents.jws` (the reference verifier does
this every 60 s by default). `status.json` is an unsigned hint for monitors and dashboards; it MUST NOT be trusted
for anything but deciding when to fetch.

### 5.5 JWKS and key certification

```json
{
  "keys": [
    {
      "kty": "OKP",
      "crv": "Ed25519",
      "x": "...",
      "kid": "<RFC 7638 thumbprint>",
      "use": "sig",
      "alg": "EdDSA"
    }
  ],
  "certifications": { "<kid>": "<compact JWS signed by root>" },
  "status": { "<kid>": "active" }
}
```

Extra top-level members are permitted by RFC 7517 §5. Certification JWS:

- Header: `{"alg":"EdDSA","kid":"<root kid>","typ":"feed-key-cert+jws"}`
- Payload (JCS): `{"purpose":"feed-signing","kid":"<feed kid>","jwk":{public OKP JWK},"not_before":"...","not_after":"..."}`
- `kid` values are RFC 7638 JWK thumbprints (SHA-256, base64url). The verifier recomputes and compares.
- Default certification lifetime: 90 days; verifiers reject certifications longer than 400 days.
- `key_revocations` (optional): compact JWS, header `typ: feed-key-revocation+jws`, signed by the root, payload
  `{"purpose":"feed-key-revocation","revoked_kids":[…],"issued_at":"…"}`. Verifiers remember revoked kids for their
  process lifetime and never accept feeds signed by them, even if a later JWKS omits the list.

## 6. URL normalization (lookup key)

Applied identically by registry and verifier (single implementation in `packages/spec`):

1. Parse with WHATWG URL. Reject non-`https`.
2. Lowercase scheme and host; convert IDN to ASCII (WHATWG does this).
3. Remove a single trailing `.` from the host.
4. Remove the port if it is 443.
5. Keep path, query exactly (case-sensitive). Reject if fragment or userinfo present.

The exact registered string is also retained; `client_id` equality in §3.3 is exact (per CIMD), while verifier
lookup is by normalized key so harmless variations still match.

## 7. Transparency log

- Entry (JCS-canonicalized): `{"seq":n,"type":"agent_registered|level_changed|status_changed|revocation|key_rotation","subject_id":"...","data":{...},"created_at":"..."}`
- `entry_hash = SHA-256(prev_hash || JCS(entry))` (raw 32-byte hash concatenation, hex in JSON). Genesis
  `prev_hash` = 32 zero bytes.
- Checkpoint (JWS, feed key, `typ: "log-checkpoint+jws"`): `{"seq":n,"root_hash":"<entry_hash of seq n>","issued_at":"..."}`.
  `root_hash` names the log head; a future Merkle log reuses the same field for the tree root (ADR-0006).

## 8. Verifier behaviour

```ts
const verifier = createVerifier({ feedUrl, rootPublicJwk, cacheTtlMs, maxStaleMs, fetch });
const r = await verifier.check({ clientIdUrl }); // or { issuerUrl }
// r: { verified, level?, status?, org?, agentId?, reason, feedSerial? }
```

Acceptance order for a fetched feed — every step failing yields `feed_invalid` and the previous good feed is kept:

1. Size cap; parse compact JWS; header `alg == EdDSA`, `typ == agent-feed+jws`, `kid` present.
2. Fetch/cached JWKS; `kid` not revoked; certification for `kid` verifies under pinned root; `purpose`, thumbprint,
   lifetime ≤ 400 days, and the feed's `issued_at` and the current time fall inside the certification window.
3. JWS signature verifies under the certified feed key.
4. Payload validates against schema; `version == 1`.
5. `now <= expires_at + graceMs`.
6. `serial >= highestSerialSeen` (equal = same feed; lower = rollback → reject).

Lookup: normalize the input URL (§6); invalid URL → `verified:false, reason:'not_found'`. Result reasons:
`ok | not_found | revoked | suspended | feed_unavailable | feed_invalid`. `verified` is true only for `status == active`.
No valid feed ever loaded, or last good feed older than `maxStaleMs` → `feed_unavailable`. **Never throws.**

## 9. Open questions

- **Q-SPEC-1** Redirects: follow CIMD draft (none) vs brief (≤1 re-validated). Recommend: none.
- **Q-SPEC-2** Body cap: 5 KiB (draft) vs 16 KB (brief). Recommend 5 KiB — a larger doc would be rejected by
  conforming authorization servers anyway.
- **Q-SPEC-3** Allow query strings in `cimd_url`? Recommend allow (draft permits) but normalize nothing in the query.
- **Q-SPEC-4** Persistent re-verification record vs single-use token semantics — finalize in M2 plan.
