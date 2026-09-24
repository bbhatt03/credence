# Registry API

The machine-readable contract is generated from the zod route definitions and served at
**`GET /v1/openapi.json`** (OpenAPI 3.1). This page gives the human overview.

Local: `http://127.0.0.1:8787` via `pnpm --filter @agent-registry/registry-api dev` (the web app proxies `/v1`).

## Conventions

| Topic           | Rule                                                                                                                                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Versioning      | Everything under `/v1`. Breaking changes → `/v2`.                                                                                                                                                                                   |
| Bodies          | `application/json` only (else 415); max 64 KiB (else 413).                                                                                                                                                                          |
| Errors          | RFC 9457 `application/problem+json`: `{type: "urn:agent-registry:problem:<code>", title, status, code, detail?, errors?[]}`. Never contains stack traces or internals.                                                              |
| Validation      | 422 `validation_failed` with `errors[].path` as JSON pointers. Free text rejects control and bidi-override characters.                                                                                                              |
| Pagination      | `?cursor=<opaque>&limit=1..100`; responses carry `next_cursor` (null at the end).                                                                                                                                                   |
| Idempotency     | `Idempotency-Key: <8-128 chars>` on POSTs with external effects (agent registration, CIMD re-check, domain check, company submission, abuse reports). Replays return the stored response with `Idempotent-Replayed: true` for 24 h. |
| Auth (builders) | GitHub OAuth (state + PKCE S256) → `__Host-ar_session` cookie (HttpOnly, Secure, SameSite=Lax; `ar_session` on http://localhost). Absolute lifetime 7 days, idle timeout 24 h.                                                      |
| CSRF            | Cookie-authenticated mutations need `Origin` = the app origin **and** `X-CSRF-Token` (from `GET /v1/me`).                                                                                                                           |
| Auth (admins)   | `users.role = admin` **and**, outside development/test, a valid Cloudflare Access JWT (`Cf-Access-Jwt-Assertion`).                                                                                                                  |
| Enumeration     | Non-members get **404** for organization-scoped resources; ids are prefixed ULIDs.                                                                                                                                                  |

## Endpoints

| Area          | Endpoints                                                                                                                                                                                                                                     | Who                                   |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Auth          | `GET /v1/auth/github/start`, `GET /v1/auth/github/callback`, `POST /v1/auth/logout`, `GET /v1/me`                                                                                                                                             | anyone / signed in                    |
| Organizations | `POST /v1/orgs`, `GET\|PATCH /v1/orgs/{orgId}`, `GET\|POST /v1/orgs/{orgId}/members`, `DELETE /v1/orgs/{orgId}/members/{userId}`                                                                                                              | signed in; member reads; owner writes |
| Domains       | `POST\|GET /v1/orgs/{orgId}/domain-verifications`, `POST …/{id}/check`                                                                                                                                                                        | member                                |
| Agents        | `POST\|GET /v1/orgs/{orgId}/agents`, `GET\|PATCH /v1/agents/{agentId}`, `POST /v1/agents/{agentId}/recheck`                                                                                                                                   | member                                |
| Company (L1)  | `POST\|GET /v1/orgs/{orgId}/company-verifications`                                                                                                                                                                                            | owner submits, member reads           |
| Revocation    | `POST /v1/revocations` (agent: owner or admin; org: admin)                                                                                                                                                                                    |                                       |
| Admin         | `GET /v1/admin/company-verifications`, `POST …/{id}/decision`, `POST /v1/admin/agents/{id}/status`, `POST /v1/admin/orgs/{id}/status`, `GET /v1/admin/orgs[/{id}]`, `GET\|PATCH /v1/admin/abuse-reports[/{id}]`, `GET /v1/admin/audit-events` | admin                                 |
| Public        | `GET /v1/health`, `GET /v1/directory`, `GET /v1/directory/agents/{id}`, `POST /v1/abuse-reports`, `GET /v1/log/entries`, `GET /v1/openapi.json`                                                                                               | anyone                                |
| Dev only      | `POST /v1/dev/login`, `POST /v1/dev/simulated-network/{txt,http}` — **404 unless ENVIRONMENT=development/test and the flag is on** (ADR-0009)                                                                                                 |                                       |

Every protected route above is exercised for anonymous / outsider / member / owner / admin in
`apps/registry-api/test/authz.test.ts`; a test fails if a new protected route is added without matrix coverage.

## Rate limits

Fixed-window counters in D1 (`apps/registry-api/src/lib/rate-limit.ts`). Exceeding one returns 429 with `Retry-After`.

| Name                             | Limit | Window | Keyed by |
| -------------------------------- | ----- | ------ | -------- |
| auth-start / auth-callback       | 20    | 10 min | IP hash  |
| dev-login (dev only)             | 60    | 10 min | IP hash  |
| org-create                       | 10    | 1 h    | user     |
| domain-create                    | 20    | 1 h    | user     |
| domain-check                     | 30    | 1 h    | user     |
| agent-write (register, re-check) | 30    | 1 h    | user     |
| company-submit                   | 5     | 24 h   | user     |
| abuse report                     | 5     | 1 h    | IP hash  |
| abuse report (global)            | 500   | 24 h   | —        |
| public reads (directory, log)    | 600   | 1 min  | IP hash  |

## Status semantics

An agent's **level** is its organization's level. Its **effective status** is the worse of the agent's and the
organization's status (`revoked` > `suspended` > `active`). Revocation is permanent; revoking an organization
revokes all its agents.
