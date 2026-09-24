# 0011 — Production topology: one origin for app + API, CDN origin for the feed

- Status: Accepted (decision delegated by founder, 2026-09-24)
- Date: 2026-09-24
- Docs checked 2026-09-24: R2 public buckets (custom domains are cached by Cloudflare; r2.dev is rate-limited and
  not for production), Pages Functions service bindings.

## Context

The web app needs first-party cookies and exact-origin CSRF checks against the API. Relying parties poll the feed
every ~60 s; if that traffic hit the Worker, the Free plan's 100 000 requests/day would be exhausted by roughly 70
verifier instances.

## Decision

| Host                    | Serves                                                          | How                                                                                                                                |
| ----------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `https://<domain>`      | SPA + `/v1/*`, `/feed/*`, `/log/v1/*`, `/.well-known/jwks.json` | Cloudflare Pages; `_routes.json` sends only those paths to a Pages Function that forwards to the Worker over a **service binding** |
| `https://feed.<domain>` | `/feed/v1/*`, `/.well-known/jwks.json`, `/log/v1/checkpoints/*` | **R2 custom domain** (CDN-cached; `Cache-Control` stored as object metadata; CORS GET/HEAD)                                        |
| Worker                  | API, feed signing, cron                                         | **No public route, no workers.dev URL** — reachable only via the service binding and cron                                          |
| `registry-backups`      | D1 exports                                                      | Private R2 bucket (no domain), 30-day lifecycle                                                                                    |

Staging mirrors this at `staging.<domain>` / `feed.staging.<domain>` with separate D1, R2, secrets, OAuth app and
Access application. Verifier docs use `https://feed.<domain>/feed/v1/agents.jws`.

## Consequences

- Feed polling costs no Worker requests; conditional GETs are served from the CDN.
- The API's attack surface is only what Pages forwards; `/login` etc. stay static (paths are anchored — a bare
  `/log` prefix would swallow `/login`, as the E2E suite demonstrated in development).
- Admin paths are behind Cloudflare Access at the edge and re-checked in the Worker (JWT + role).
