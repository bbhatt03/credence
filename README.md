# agent-registry

> Working name. A neutral registry that verifies the **company behind each AI agent (MCP client)**, so MCP server
> and API operators can see which verified company is calling them — and set access policy — without
> hand-maintained allowlists.

**Status:** Milestone 0 (foundations). Nothing is deployed or published yet.

## How it works

1. **Registry** — agent builders sign in with GitHub, prove control of their domain, register agents by their
   [Client ID Metadata Document](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration)
   URL, and request company verification.
2. **Signed trust feed** — a JWS-signed (Ed25519) list of agents with org, verification level (`L0` domain,
   `L1` company) and status, served from a CDN. Signing keys are certified by an offline root key.
3. **Verifier** — an open-source TypeScript library + Hono/Express middleware that checks a `client_id` against the
   cached feed locally. It never sends your traffic anywhere and fails open.

Read more: [Architecture](docs/ARCHITECTURE.md) · [Spec (draft)](docs/SPEC.md) · [Threat model](docs/THREAT_MODEL.md) ·
[Decisions](docs/adr/) · [Progress](docs/PROGRESS.md)

## Repository layout

| Path                  | What                                            |
| --------------------- | ----------------------------------------------- |
| `apps/registry-api`   | Hono API on Cloudflare Workers (D1, R2, Cron)   |
| `apps/web`            | Vite + React app on Cloudflare Pages            |
| `packages/spec`       | Schemas, types, test vectors                    |
| `packages/crypto`     | JCS, hashing, JWS, key certification (internal) |
| `packages/verifier`   | Public verifier library                         |
| `packages/middleware` | Hono + Express adapters                         |
| `packages/signer`     | Web Bot Auth signer interfaces (design only)    |
| `examples/`           | Sample MCP server, consent badge                |
| `tools/keys`          | Offline key ceremony scripts                    |

## Development

Requirements: Node ≥ 22.13 (24 LTS recommended), pnpm via Corepack, gitleaks. See
[docs/MANUAL_STEPS.md §1](docs/MANUAL_STEPS.md#1--local-toolchain-m0).

```sh
corepack enable pnpm
pnpm install
pnpm setup:hooks     # gitleaks + lint + typecheck on commit; Conventional Commits check

pnpm lint
pnpm typecheck
pnpm test
pnpm format:check
```

Contributions follow [Conventional Commits](https://www.conventionalcommits.org/). Project conventions for humans and
AI assistants are in [CLAUDE.md](CLAUDE.md).

## Security

Please do not open public issues for vulnerabilities. A `SECURITY.md` with a private reporting channel will be added
before the first release (M6).

## Licence

[Apache-2.0](LICENSE)
