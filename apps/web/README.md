# @agent-registry/web

Vite + React + TypeScript single-page app, deployed to Cloudflare Pages. Talks to the registry API on the same
origin (`/v1/*`), so session cookies stay first-party and CSRF checks are exact-origin.

| Area     | Pages                                                                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public   | Home, Directory (search/filter), Agent detail, Transparency log (with **in-browser chain verification**), How it works, Report abuse              |
| Builders | Sign in (GitHub; dev sign-in locally), Dashboard, Organization (domains, agents, company verification, members), Agent (re-check, rename, revoke) |
| Admin    | Review queue, Organizations (suspend / reinstate / revoke), Abuse reports, Audit log                                                              |

No UI kit and no router dependency; runtime deps are React plus the registry's own `spec` and `crypto` packages
(for in-browser verification).

## Run locally

```sh
pnpm setup:local   # once: dev keys + local D1 migrations
pnpm dev           # API on :8787 and this app on http://localhost:5173 (proxying /v1, /feed, /log/v1, /.well-known)
```

Open http://localhost:5173, use **Development sign-in**, create an organization on a domain ending in `.example`,
and use the "(dev)" buttons to simulate publishing the DNS record and hosting the CIMD document.

## Tests

- `pnpm --filter @agent-registry/web test` — unit tests (router, API client).
- `pnpm --filter @agent-registry/web e2e` — Playwright against the **production build** under `vite preview` with
  the production CSP, and a fresh `wrangler dev` registry (own D1/R2 state under `.wrangler/e2e`). Covers login,
  domain proof, agent registration, admin approval (L1), revocation, in-browser log verification, CSP violations
  and axe WCAG 2.2 A/AA checks on key pages. Needs `pnpm exec playwright install chromium` once.

## Security notes

- Strict CSP (`public/_headers`): `script-src 'self'`, no inline scripts or styles, `frame-ancestors 'none'`.
  The E2E suite fails on any CSP violation in the console.
- All text renders through React; `dangerouslySetInnerHTML` and `innerHTML` are banned by lint.
- External links from registry data use `rel="noopener noreferrer nofollow"`.
- Admin pages only mirror what the API allows; the API enforces admin role + Cloudflare Access.
- Production routing must forward only `/v1/*`, `/feed/*`, `/log/v1/*` and `/.well-known/*` to the Worker (a bare
  `/log` prefix would swallow the app's `/login` page — caught by E2E).
