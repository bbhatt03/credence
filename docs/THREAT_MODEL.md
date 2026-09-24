# Threat model

Status: **M0 draft** — to be revisited at the end of every milestone. Last updated: 2026-09-23.
Method: STRIDE per component, then a named-threat register. Mitigation IDs (M-xx) are referenced from code/tests
as they land; "Milestone" says where the mitigation is built.

## 1. Assets

| Asset                                                                     | Why it matters                                                                                  |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| A1 Root private key                                                       | Compromise = attacker can certify their own feed keys → forge any trust decision. Crown jewel.  |
| A2 Feed signing private key                                               | Compromise = forged feeds until rotated and certification expires.                              |
| A3 Integrity of registry data (levels, statuses)                          | The product _is_ these assertions.                                                              |
| A4 Admin capability                                                       | Can promote to L1 / revoke.                                                                     |
| A5 Builder sessions                                                       | Can register/modify agents for an org.                                                          |
| A6 Availability of feed                                                   | Low impact by design (fail open), but prolonged outage degrades value and revocation freshness. |
| A7 Personal data (GitHub login, email, abuse contacts, reporter contacts) | Privacy/legal.                                                                                  |
| A8 Verifier package supply chain                                          | Runs inside operators' auth path.                                                               |

## 2. Trust boundaries

1. Internet ↔ Cloudflare edge (Worker, Pages, R2 custom domain).
2. Worker ↔ third-party fetches (builder CIMD URLs, builder `.well-known`, DoH, GitHub).
3. Admin ↔ Cloudflare Access ↔ Worker admin routes.
4. Founder's offline machine ↔ everything (root key).
5. Operators' infrastructure ↔ our CDN (feed consumption).
6. Developer machines / CI ↔ npm registry / GitHub (supply chain).

## 3. STRIDE per component

### 3.1 registry-api (Worker)

| STRIDE | Threat                                                         | Mitigation                                                                                                                       | Milestone |
| ------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | --------- |
| S      | Session theft / fixation                                       | 256-bit random session ids, only SHA-256 stored; HttpOnly+Secure+SameSite=Lax; rotate on login; idle + absolute expiry (M-01)    | M2        |
| S      | GitHub OAuth login CSRF / code injection                       | `state` + PKCE S256, exact redirect URI (M-02)                                                                                   | M2        |
| S      | Forged admin requests                                          | Cloudflare Access JWT verified in-app (aud + iss + sig) **and** `users.role = admin` (M-03)                                      | M2/M6     |
| T      | CSRF on cookie-authenticated mutations                         | SameSite=Lax + `Origin` allowlist check + double-submit/synchronizer token (M-04)                                                | M2/M6     |
| T      | Mass assignment (builder sets own level/status)                | zod schemas with explicit allowlisted fields per route; level/status never builder-writable (M-05)                               | M2        |
| R      | Admin denies an action                                         | Append-only `audit_events` for every admin action and level/status change; transparency log (M-06)                               | M2/M3     |
| I      | Enumeration of orgs/users/draft agents                         | Public ids are ULIDs; authz checks return 404 for non-members; directory lists only public fields of feed-eligible agents (M-07) | M2        |
| I      | Secrets/PII in logs                                            | Structured logger with redaction; hash IPs with secret salt; truncate emails (M-08)                                              | M2        |
| D      | Abuse of auth/registration/verification/abuse-report endpoints | Rate limits per IP + per user (binding or D1 sliding window) (M-09)                                                              | M6        |
| D      | Free-tier exhaustion (CPU 10 ms, D1 daily rows) as DoS         | Rate limits, cheap paths, cap page sizes, alerting via dashboard; fail open protects operators (M-10)                            | M2/M6     |
| E      | Broken object-level authorization                              | Central `requireOrgRole()` guard; test per protected route that non-members/members/owners/admins get the right result (M-11)    | M2        |

### 3.2 Outbound fetchers (CIMD fetch, domain challenge, DoH)

| STRIDE | Threat                                                    | Mitigation                                                                                                                                                                                                                                                                               | Milestone |
| ------ | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| S      | **CIMD impersonation** (register someone else's CIMD URL) | CIMD host must equal or be a subdomain of an org domain verified by that org; `client_id` must equal URL exactly; one agent per `cimd_url` (unique) (M-12)                                                                                                                               | M2        |
| T      | **SSRF via CIMD URL**                                     | https only, no userinfo/fragment/dot-segments, default port only, reject IP-literal hosts; DoH-resolve and reject special-use ranges (RFC 6890 registries, incl. IPv4-mapped IPv6); `redirect: 'manual'` and treat 3xx as failure; 5 s timeout; body cap; `application/json` only (M-13) | M2        |
| T      | DNS rebinding between DoH check and fetch                 | Residual risk, reduced because Workers egress cannot reach private networks; documented (R-01)                                                                                                                                                                                           | —         |
| I      | Challenge token leakage                                   | Tokens 256-bit, shown once, stored hashed, 7-day expiry, single use (M-14)                                                                                                                                                                                                               | M2        |
| D      | Slowloris / huge responses                                | Timeout + streaming byte cap (M-13)                                                                                                                                                                                                                                                      | M2        |

### 3.3 Feed, JWKS, log publication (R2 + CDN)

| STRIDE | Threat                                              | Mitigation                                                                                                                                                                             | Milestone |
| ------ | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| S/T    | **Feed forgery**                                    | Compact JWS EdDSA over JCS payload; verifier pins root; accepts only root-certified feed keys; `typ` checked; `alg` allowlist = EdDSA only (no `none`, no alg confusion) (M-15)        | M1/M4     |
| T      | **Rollback / freeze attack** (serve old valid feed) | Strictly increasing `serial`; verifier stores highest serial seen and rejects lower; `expires_at` short (24 h) + configurable grace; revoked entries retained ≥ 1 expiry window (M-16) | M3/M4     |
| T      | R2 bucket overwrite by compromised CI token         | CI token least-privilege; feed integrity is from signatures so tampering is detected; only the Worker writes feed objects (M-17)                                                       | M7        |
| R      | Registry silently rewrites history                  | Hash-chained transparency log + daily signed checkpoints embedded in the feed; public chain-verification script (M-18)                                                                 | M3        |
| D      | CDN/R2 outage                                       | Verifier fails open with last valid cached feed within `maxStaleMs` (M-19)                                                                                                             | M4        |

### 3.4 Key management (tools/keys, Workers secrets)

| STRIDE | Threat                                   | Mitigation                                                                                                                                                                                                   | Milestone |
| ------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| S      | **Root key theft**                       | Generated and kept offline (encrypted at rest, ideally on removable media); never uploaded; used only to sign certifications; key ceremony in MANUAL_STEPS (M-20)                                            | M1        |
| S      | **Feed key theft** (Workers secret leak) | Only in Workers secret; certifications are time-bounded (e.g. 90 days) so a stolen key expires; active+next rotation; compromise runbook (revoke by publishing JWKS without it + short cert validity) (M-21) | M1/M3     |
| T      | Certification replay for a different key | Certification payload binds the key's JWK thumbprint (RFC 7638), `kid`, `nbf`, `exp`, purpose `feed-signing` (M-22)                                                                                          | M1        |

Residual risk R-02: until certifications expire, a stolen feed key can sign convincing feeds; verifiers that have not
refreshed JWKS cannot learn of the compromise faster than the cert lifetime. Mitigated by short cert validity; an
explicit root-signed key-revocation list is a candidate for later (open question Q-TM-1).

### 3.5 web app (Pages)

| STRIDE | Threat                                                                   | Mitigation                                                                                                                                                        | Milestone |
| ------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| T/I    | **XSS in directory listings** (malicious `client_name`, org names, URLs) | React output encoding only; ban `dangerouslySetInnerHTML` via lint; strict CSP (no inline script); only render `https:` links, `rel="noopener noreferrer"` (M-23) | M5/M6     |
| T      | Clickjacking                                                             | `frame-ancestors 'none'` (M-24)                                                                                                                                   | M6        |
| I      | Mixed content / downgrade                                                | HSTS (+ preload guidance), HTTPS-only (M-25)                                                                                                                      | M6/M7     |

### 3.6 Admin plane

| STRIDE | Threat                                              | Mitigation                                                                                                                                                                                                                                                              | Milestone |
| ------ | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| S/E    | **Admin account takeover** (GitHub account phished) | Two independent factors: Cloudflare Access policy (founder email + MFA/OTP) **and** GitHub-authenticated admin role; admin actions audit-logged and published to transparency log; recommend hardware-key MFA on GitHub + Cloudflare + Access IdP (MANUAL_STEPS) (M-26) | M2/M6     |
| R      | Unreviewed L1 grants                                | Every approval requires reviewer id + notes; audit + log entries (M-06)                                                                                                                                                                                                 | M2        |

### 3.7 Public abuse-report endpoint

| STRIDE | Threat                                            | Mitigation                                                                                                                            | Milestone |
| ------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| D      | **Abuse-report spam**                             | Per-IP and global rate limits, length caps, category enum, honeypot field, optional proof-of-work later; no captcha dependency (M-27) | M6        |
| I      | Reporters submit personal data / request payloads | Description length cap; explicit UI copy "do not include request data"; optional contact only (M-28)                                  | M6        |

### 3.8 Verifier package and supply chain

| STRIDE | Threat                                             | Mitigation                                                                                                                                                                       | Milestone |
| ------ | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| T      | **Supply-chain attack on verifier package**        | Minimal dependencies (target: `jose` only); lockfile; pinned versions; npm provenance; 2FA on npm; Changesets release from CI only; CodeQL; Dependabot; `pnpm audit` gate (M-29) | M4/M7     |
| T      | Malformed/oversized feed crashes host              | Size cap before parse; zod-style validation; all errors caught → fail open (M-30)                                                                                                | M4        |
| D      | Memory blowup                                      | Bounded caches; index built once per feed (M-31)                                                                                                                                 | M4        |
| I      | Lookup confusion via URL normalization differences | Single normalization function shared by registry and verifier, heavily tested (lowercase host, strip default port, strip trailing dot) (M-32)                                    | M1/M4     |

## 4. Named threat register (from brief)

| #   | Threat                                      | Primary mitigations                                                                                                                        | Residual                                                                                                                                                        |
| --- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Feed forgery                                | M-15, M-20, M-21                                                                                                                           | Low                                                                                                                                                             |
| 2   | Key theft                                   | M-20, M-21, M-22                                                                                                                           | R-02 (cert-lifetime window)                                                                                                                                     |
| 3   | Rollback                                    | M-16                                                                                                                                       | First-contact verifier (no prior serial) can be fed an old-but-unexpired feed; bounded by `expires_at`                                                          |
| 4   | Domain takeover of a registered domain      | Periodic domain + CIMD re-verification, document-hash change detection, grace-period downgrade, abuse reports, admin suspend (M-33, M2/M3) | An attacker who fully controls a domain _is_ the domain owner per CIMD; L1 limits damage because company changes need admin review. Window = re-check interval. |
| 5   | CIMD impersonation                          | M-12                                                                                                                                       | Low                                                                                                                                                             |
| 6   | Admin account takeover                      | M-26, M-03                                                                                                                                 | Medium until hardware keys are used                                                                                                                             |
| 7   | SSRF via CIMD fetch                         | M-13                                                                                                                                       | R-01 (DNS rebinding) low on Workers                                                                                                                             |
| 8   | Session theft                               | M-01, M-25, M-23                                                                                                                           | Low                                                                                                                                                             |
| 9   | CSRF                                        | M-04                                                                                                                                       | Low                                                                                                                                                             |
| 10  | XSS in directory                            | M-23                                                                                                                                       | Low                                                                                                                                                             |
| 11  | Abuse-report spam                           | M-27                                                                                                                                       | Medium (captcha-free by requirement)                                                                                                                            |
| 12  | Enumeration                                 | M-07, M-09                                                                                                                                 | Directory is public by design                                                                                                                                   |
| 13  | Supply chain attack on verifier             | M-29                                                                                                                                       | Medium (ecosystem-level)                                                                                                                                        |
| 14  | Free-tier CPU limit forces unsafe shortcuts | ADR-0004 budget; never drop verification steps to save CPU                                                                                 | Tracked                                                                                                                                                         |
| 15  | Developer machine / CI secret leak          | gitleaks pre-commit + CI, GitHub push protection, scoped tokens (M-34)                                                                     | Low                                                                                                                                                             |

## 5. Open questions

- **Q-TM-1:** Do we want an explicit root-signed feed-key revocation list in JWKS (faster than waiting for cert expiry)?
  Recommendation: yes, small addition in M1 spec; decide at M1 planning.
- **Q-TM-2:** Feed `expires_at` window: 24 h proposed. Shorter = fresher revocations but less outage tolerance.

## 6. Review log

| Date       | Milestone | Reviewer           | Notes          |
| ---------- | --------- | ------------------ | -------------- |
| 2026-09-23 | M0        | Claude (lead eng.) | Initial draft. |
