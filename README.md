# agent-registry

> Working name. **A neutral registry that verifies the company behind each AI agent (MCP client)**, so MCP server
> and API operators can see which verified company is calling them — and set access policy — without
> hand-maintained allowlists.

**Status:** MVP complete (M0–M6), production-ready locally and deployable in one command to Cloudflare's free
plan with no domain — see **[docs/DEPLOY.md](docs/DEPLOY.md)**. Full production setup with a custom domain:
[docs/MANUAL_STEPS.md](docs/MANUAL_STEPS.md). Progress: [docs/PROGRESS.md](docs/PROGRESS.md).

## How it works

1. **Registry** — builders sign in with GitHub, prove control of their domain (DNS TXT or well-known file), and
   register agents by their [Client ID Metadata Document](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration)
   URL. A registry reviewer verifies the legal company for **L1**.
2. **Signed trust feed** — a compact JWS (Ed25519) listing every agent with its organization, level and status,
   served from a CDN. Feed keys are certified by an **offline root key**; every change is recorded in an
   append-only, hash-chained **transparency log** with signed checkpoints.
3. **Verifier** — an open-source TypeScript library + Hono/Express middleware that checks a `client_id` against
   the cached feed **locally**. It never sends your traffic anywhere and **fails open**.

```ts
import { createVerifier } from '@agent-registry/verifier';

const verifier = createVerifier({
  feedUrl: 'https://feed.<registry>/feed/v1/agents.jws',
  rootPublicJwk,
});
const result = await verifier.check({ clientIdUrl: clientId });
if (result.verified && result.level === 'L1') {
  // a company the registry has verified
}
```

## Try it locally (5 minutes)

```sh
corepack enable pnpm && brew install gitleaks   # once
pnpm install && pnpm setup:hooks && pnpm setup:local
pnpm dev                                        # API :8787 + web http://localhost:5173 (hot reload)
pnpm prod:local                                 # the production build, served as Cloudflare will: http://localhost:8788
```

In the browser: **Sign in → Try it as a company that builds an AI agent**, type a company name, click **Verify my
domain**, name your agent, and submit the prefilled company form. Then **Sign out → Try it as the registry reviewer**
to approve it (L1). The **Directory** and **Transparency log** ("Verify in this browser") show the result.
To see a relying party enforce policy: [examples/mcp-server-hono](examples/mcp-server-hono/README.md).

## Deploy (free, no domain)

```sh
pnpm wrangler login          # once
pnpm deploy:cloudflare       # guided: creates everything, deploys, checks it is live
```

Step-by-step, in plain language: [docs/DEPLOY.md](docs/DEPLOY.md).

## Quality gates

`pnpm check` (format, lint, types, 740+ unit tests) · `pnpm --filter @agent-registry/web e2e` (21 browser tests on
the production topology: every page, link, form, help popover and admin action; accessibility in light and dark;
phones; and the open-source verifier following each trust change on the live signed feed).

## Repository

| Path                                                   | What                                                                          |
| ------------------------------------------------------ | ----------------------------------------------------------------------------- |
| [`apps/registry-api`](apps/registry-api)               | Hono API on Cloudflare Workers (D1, R2, Cron) — OpenAPI at `/v1/openapi.json` |
| [`apps/web`](apps/web/README.md)                       | Vite + React app on Cloudflare Pages                                          |
| [`packages/verifier`](packages/verifier/README.md)     | Public verifier library (fail-open, root-pinned)                              |
| [`packages/middleware`](packages/middleware/README.md) | Hono + Express adapters and policies                                          |
| [`packages/spec`](packages/spec/README.md)             | Wire formats, validators, JSON Schemas, test vectors                          |
| [`packages/crypto`](packages/crypto/README.md)         | JCS, EdDSA JWS, key certification, hash chain (internal)                      |
| [`packages/signer`](packages/signer)                   | Web Bot Auth signer — design only                                             |
| [`tools/keys`](tools/keys/README.md)                   | Offline key ceremony + audit CLI (`feed:verify`, `log:verify`)                |
| [`tools/ops`](tools/ops)                               | Restore drill, deploy-config check, smoke test                                |
| [`examples`](examples)                                 | Level-gated MCP server, consent-screen badge                                  |

## Documentation

[Architecture](docs/ARCHITECTURE.md) · [Spec](docs/SPEC.md) · [API](docs/API.md) · [Threat model](docs/THREAT_MODEL.md) ·
[Security checklist](docs/SECURITY_CHECKLIST.md) · [Decisions (ADRs)](docs/adr/) · [Runbooks](docs/runbooks/) ·
[Policies (drafts)](docs/policies/) · [Manual steps](docs/MANUAL_STEPS.md)

## Development

`pnpm check` (format, lint, typecheck, tests) · `pnpm test:coverage` · `pnpm --filter @agent-registry/web e2e`.
Commits follow [Conventional Commits](https://www.conventionalcommits.org/); conventions for humans and AI
assistants are in [CLAUDE.md](CLAUDE.md).

## Security

Please report vulnerabilities privately — see [SECURITY.md](SECURITY.md).

## Licence

[Apache-2.0](LICENSE)
