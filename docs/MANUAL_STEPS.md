# Manual steps — from zero accounts to production

> **In a hurry, or no domain yet?** Use the fast path: [DEPLOY.md](DEPLOY.md) — one guided command
> (`pnpm deploy:cloudflare`) deploys to a free `*.pages.dev` address in about 20 minutes. Come back here for a
> custom domain, staging, CI deploys, backups and the fully offline key ceremony.

Everything here needs your accounts, a browser, money, or a key ceremony, so Claude never does it. Follow the
sections in order. Each has **why**, **exact actions**, and **how to confirm**. Tick the boxes as you go.

- **Time:** about half a day for §1–§12, plus DNS propagation.
- **Cost:** the domain (~$10–15/year at cost via Cloudflare Registrar). Everything else is on free tiers.
  R2 requires a payment method on file even for free-tier use; you won't be charged within the free limits.
- **Placeholders:** `<domain>` is your domain (e.g. `example.com`); `<you>` is your GitHub username.
- **Dashboard labels** were accurate on 2026-09-24. Cloudflare occasionally renames menus; if a label differs,
  use the dashboard search box with the quoted name.

| §   | What                                           | Needed for                |
| --- | ---------------------------------------------- | ------------------------- |
| 1   | Local toolchain                                | local development (now)   |
| 2   | GitHub repository                              | CI (now)                  |
| 3   | Product name + domain                          | spec freeze, deploy       |
| 4   | Cloudflare account                             | deploy                    |
| 5   | GitHub OAuth apps                              | deploy (optional locally) |
| 6   | Root key ceremony                              | deploy                    |
| 7   | Cloudflare resources (D1, R2, Pages)           | deploy                    |
| 8   | Edge security (TLS, HSTS, DNSSEC, WAF, Access) | deploy                    |
| 9   | CI deploy token + GitHub environments          | deploy                    |
| 10  | Backups                                        | production                |
| 11  | npm publishing                                 | verifier release          |
| 12  | First deploy (staging → production)            | go live                   |
| 13  | After go-live                                  | operations                |

---

## 1. Local toolchain

**Why:** to run the repo locally, with the secret-scanning pre-commit hook enabled. Node ≥ 22.18 is required to
run the TypeScript tools directly; Node 24 LTS is recommended.

```sh
brew install node@24            # skip if `node -v` prints v24.x
corepack enable pnpm            # pnpm version is pinned by package.json
brew install gitleaks
cd <repo>
pnpm install
pnpm setup:hooks                # git hooks: gitleaks + lint + typecheck + Conventional Commits
pnpm setup:local                # throwaway dev keys (.dev.vars) + local database
pnpm --filter @agent-registry/web exec playwright install chromium   # for E2E tests
```

**Confirm:** `pnpm check` passes, then `pnpm dev` starts. Open http://localhost:5173 and use **Development sign-in**.

- [ ] Done

## 2. GitHub repository

**Why:** CI, Dependabot, CodeQL and secret scanning (all free for public repositories, ADR-0007).

1. Turn on 2FA for your GitHub account, preferably with a passkey or hardware key: Settings → Password and authentication.
2. https://github.com/new → Owner: your account → Name: `agent-registry` (or the final name) → **Public** →
   do **not** add a README, licence or .gitignore → **Create repository**.
3. In the repo:
   ```sh
   git remote add origin git@github.com:<you>/agent-registry.git
   git push -u origin main
   ```
4. Repo **Settings → Code security** (on some accounts: "Advanced Security"):
   - Dependency graph: Enable. Dependabot alerts: Enable. Dependabot security updates: Enable.
   - Secret scanning: Enable. Push protection: Enable.
   - Private vulnerability reporting: Enable (SECURITY.md points reporters here).
   - Code scanning / CodeQL "Default setup": leave **off**. The repo ships `.github/workflows/codeql.yml`.
5. **Settings → Actions → General → Workflow permissions:** Read repository contents.
6. **Settings → Rules → Rulesets → New branch ruleset** for `main`:
   - Require a pull request before merging (allow yourself to bypass while solo).
   - Require status checks: `verify (22)`, `verify (24)`, `e2e`, `secrets`, `analyze` (they appear after the first CI run).
   - Block force pushes. Restrict deletions.

**Confirm:** the Actions tab shows green `ci` and `CodeQL` runs on `main`. The `deploy`, `backup` and
`release` workflows run and **skip themselves**; that's expected until §9–§11.

- [ ] Done

## 3. Product name and domain

**Why:** the DNS challenge label (`_agent-registry-challenge`), the JWS `typ` values and the npm scope become
public contract once the spec freezes (ADR-0007).

1. Choose the name. Check the npm scope is free: `npm view @<scope>/verifier` should return a 404.
2. Buy the domain in the Cloudflare dashboard: **Domain Registration → Register Domains**. This also creates the
   Cloudflare zone. It requires the Cloudflare account from §4, so do §4.1–4.3 first.
3. Tell Claude the name, domain and scope. It does the rename in one commit.

- [ ] Done

## 4. Cloudflare account

1. Sign up at https://dash.cloudflare.com/sign-up. Verify the email.
2. **My Profile → Authentication:** turn on two-factor authentication, preferably with a security key.
3. **Manage Account → Billing → Payment info:** add a payment method (required to enable R2).
4. **R2 Object Storage → Overview:** click "Add R2 subscription" / "Purchase R2" on the free plan. You won't be
   charged within free limits.
5. **Zero Trust:** choose a team name (e.g. `agentregistry`), which gives `agentregistry.cloudflareaccess.com`,
   and pick the **Free** plan (up to 50 users). Card entry may be requested; the Free plan is $0.
6. Log in from the repo: `pnpm --filter @agent-registry/registry-api exec wrangler login`. Then run
   `… wrangler whoami` and note your **Account ID**.

**Confirm:** `wrangler whoami` shows your account.

- [ ] Done

## 5. GitHub OAuth apps

**Why:** builders sign in with GitHub. Create one app per environment. Locally you don't need one, because
dev sign-in works.

For each environment, go to GitHub → **Settings → Developer settings → OAuth Apps → New OAuth App**:

| Field                      | staging                                            | production                                 |
| -------------------------- | -------------------------------------------------- | ------------------------------------------ |
| Application name           | `agent-registry (staging)`                         | `agent-registry`                           |
| Homepage URL               | `https://staging.<domain>`                         | `https://<domain>`                         |
| Authorization callback URL | `https://staging.<domain>/v1/auth/github/callback` | `https://<domain>/v1/auth/github/callback` |

Leave **Enable Device Flow** unchecked. **Register application** → copy the **Client ID** → **Generate a new
client secret** → copy it (it's shown once, so store it in your password manager).

The client IDs go into `wrangler.jsonc` in §7.6; the secrets go into Workers secrets in §7.7.

To try real GitHub login locally (optional), create a third app with homepage `http://localhost:5173` and
callback `http://localhost:5173/v1/auth/github/callback`. Put
`GITHUB_CLIENT_ID='…'` and `GITHUB_CLIENT_SECRET='…'` in `apps/registry-api/.dev.vars`.

**Your numeric GitHub id** (admin access is granted by id, not username, because usernames can be re-registered):
`curl -s https://api.github.com/users/<you> | grep '"id"'`.

- [ ] Done

## 6. Root key ceremony

**Why:** the root key certifies feed signing keys. Whoever holds it can make verifiers trust any feed, so it must be
created and used offline. Local development doesn't need it (`pnpm setup:local` makes throwaway keys).

Prepare: a laptop you can take offline with this repo installed (`pnpm install`), two USB drives (primary and
backup), and a new passphrase of at least 5 random words in your password manager.

1. Disconnect the machine from the network.
2. Generate the root key onto the primary drive:
   ```sh
   node tools/keys/src/cli.ts root:generate --out /Volumes/ROOTKEY
   ```
   Type the passphrase twice (it isn't echoed). Note the printed `kid`.
3. Create one feed key per environment and certify each for 90 days:
   ```sh
   for ENV in staging production; do
     node tools/keys/src/cli.ts feed:generate --out /Volumes/ROOTKEY/$ENV
     # use the file name printed above, feed-XXXXXXXX.public.json:
     node tools/keys/src/cli.ts feed:certify --root /Volumes/ROOTKEY/root.private.jwe \
       --feed-public /Volumes/ROOTKEY/$ENV/feed-XXXXXXXX.public.json --out /Volumes/ROOTKEY/$ENV/feed.cert.jws --days 90
   done
   ```
   (Create the `staging` and `production` folders first. `feed:generate` refuses to overwrite files.)
4. Copy `root.private.jwe` to the backup drive. Store the two drives in different places.
5. Copy **only** these to the online machine: `root.public.json` and, per environment,
   `feed-XXXXXXXX.private.json` and `feed.cert.jws`. **Never** copy `root.private.jwe`.
6. Add a calendar reminder 60 days from now for key rotation (`docs/runbooks/key-rotation.md`).

- [ ] Done

## 7. Cloudflare resources

Run these from `apps/registry-api` (commands use `wrangler` as `pnpm exec wrangler`).

### 7.1 D1 databases

```sh
pnpm exec wrangler d1 create registry-staging
pnpm exec wrangler d1 create registry-prod
```

Copy each printed `database_id` into `wrangler.jsonc` (`REPLACE_ME_STAGING_D1_ID`, `REPLACE_ME_PRODUCTION_D1_ID`).

### 7.2 R2 buckets

```sh
pnpm exec wrangler r2 bucket create registry-feed-staging
pnpm exec wrangler r2 bucket create registry-feed-prod
pnpm exec wrangler r2 bucket create registry-backups          # private: never connect a domain to it
pnpm exec wrangler r2 bucket lifecycle add registry-backups expire-backups --expire-days 30
```

### 7.3 Public feed domains (CDN)

Relying parties download the feed from R2 through Cloudflare's CDN, so their polling never uses Worker requests.
Find your zone ID under **Websites → <domain> → Overview → API → Zone ID**.

```sh
pnpm exec wrangler r2 bucket domain add registry-feed-prod --domain feed.<domain> --zone-id <zone-id> --min-tls 1.2
pnpm exec wrangler r2 bucket domain add registry-feed-staging --domain feed.staging.<domain> --zone-id <zone-id> --min-tls 1.2
printf '%s' '{"rules":[{"allowed":{"origins":["*"],"methods":["GET","HEAD"],"headers":["If-None-Match"]},"exposeHeaders":["ETag"],"maxAgeSeconds":3600}]}' > /tmp/feed-cors.json
pnpm exec wrangler r2 bucket cors set registry-feed-prod --file /tmp/feed-cors.json --force
pnpm exec wrangler r2 bucket cors set registry-feed-staging --file /tmp/feed-cors.json --force
```

Then create a Cache Rule so the CDN caches `.jws` and `.json` files (by default it caches only some file types):
**Websites → <domain> → Caching → Cache Rules → Create rule** → name `feed` → when _Hostname_ is in
`feed.<domain> feed.staging.<domain>` → **Eligible for cache** → Edge TTL: **Use cache-control header if present**
→ Deploy.

### 7.4 Pages project (web app + same-origin API)

```sh
pnpm exec wrangler pages project create agent-registry-web --production-branch main
```

Custom domains: **Workers & Pages → agent-registry-web → Custom domains → Set up a custom domain**:

- `<domain>` for production.
- `staging.<domain>` for staging. Add it, then in **DNS** make sure `staging` is a CNAME to
  `staging.agent-registry-web.pages.dev` (the branch alias for deployments of branch `staging`).

The service bindings to the Workers are declared in `apps/web/wrangler.jsonc` and applied on deploy.

### 7.5 Cloudflare Access (admin protection)

**Zero Trust → Access → Applications → Add an application → Self-hosted**, once per environment:

- Name: `registry admin (production)`. Session duration: 12 hours.
- Public hostnames: `<domain>` with paths `admin` and `v1/admin`. Add both paths as separate destinations.
- Policy: name `founder`, action **Allow**, include **Emails** = your email. Add a **Require** rule for
  "Authentication method: mfa" if your identity provider supports it (One-time PIN works by default).
- Save, then open the application and copy the **Application Audience (AUD) Tag**.

Repeat for `staging.<domain>`. You need the AUD tags and your team domain (`<team>.cloudflareaccess.com`) in §7.6.

### 7.6 Fill in `apps/registry-api/wrangler.jsonc`

Replace every `REPLACE_ME_…` in `env.staging` and `env.production`:

| Placeholder                     | Value                                                                        |
| ------------------------------- | ---------------------------------------------------------------------------- |
| `REPLACE_ME_DOMAIN`             | your domain                                                                  |
| `REPLACE_ME_GITHUB_ID`          | your numeric GitHub id (§5)                                                  |
| `REPLACE_ME_*_GITHUB_CLIENT_ID` | OAuth client IDs (§5)                                                        |
| `REPLACE_ME_TEAM`               | Zero Trust team name (§4.5)                                                  |
| `REPLACE_ME_*_ACCESS_AUD`       | AUD tags (§7.5)                                                              |
| `REPLACE_ME_ROOT_PUBLIC_JWK`    | contents of `root.public.json` as one line, escaped: `"{\"kty\":\"OKP\",…}"` |
| `REPLACE_ME_*_D1_ID`            | §7.1                                                                         |

**Confirm:** `node tools/ops/check-deploy-config.ts staging` and `… production` both print "has no placeholders".
Commit and push.

### 7.7 Worker secrets

For each environment (`--env staging`, then `--env production`), from `apps/registry-api`:

```sh
openssl rand -base64 48 | tr -d '\n' | pnpm exec wrangler secret put SESSION_SECRET --env production
openssl rand -base64 48 | tr -d '\n' | pnpm exec wrangler secret put IP_HASH_SECRET --env production
pnpm exec wrangler secret put GITHUB_CLIENT_SECRET --env production                 # paste from §5
pnpm exec wrangler secret put FEED_SIGNING_KEY --env production < feed-XXXXXXXX.private.json
pnpm exec wrangler secret put FEED_KEY_CERTIFICATION --env production < feed.cert.jws
```

Worker names are `registry-api-staging` and `registry-api-production`. The first `secret put` may offer to create
the Worker; answer **yes**. Then delete the `feed-XXXXXXXX.private.json` files from the online machine.

- [ ] Done

## 8. Edge security

For zone `<domain>` in the Cloudflare dashboard:

1. **SSL/TLS → Overview:** Full (strict). **SSL/TLS → Edge Certificates:** Always Use HTTPS **On**; Minimum TLS
   Version **1.2**; Automatic HTTPS Rewrites **On**.
2. **DNS → Settings → DNSSEC → Enable.** If the domain was bought at Cloudflare Registrar this completes
   automatically; otherwise add the DS record at your registrar.
3. **Security → WAF → Managed rules:** make sure the **Cloudflare Free Managed Ruleset** is enabled.
   **Security → Bots:** Bot Fight Mode **On**. If it ever blocks legitimate verifier traffic to `feed.<domain>`,
   add a skip rule for that hostname.
4. **HSTS preload** (only after production has run on HTTPS for a week with no problems): the app and API already
   send `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`. Submit `<domain>` at
   https://hstspreload.org. Preloading is hard to undo; every subdomain must serve HTTPS.

- [ ] Done

## 9. CI deploy token and GitHub environments

1. **My Profile → API Tokens → Create Token → Create Custom Token** named `agent-registry deploy`:
   - Account → **Workers Scripts: Edit**
   - Account → **D1: Edit** (migrations)
   - Account → **Cloudflare Pages: Edit**
   - Account → **Workers R2 Storage: Read** (bindings)
   - Account → **Account Settings: Read**
   - Account Resources: include only your account. No zone permissions are needed (no Worker routes).
   - Client IP filtering: none (GitHub runners vary). TTL: 1 year (calendar reminder to roll it).
2. GitHub repo → **Settings → Environments → New environment** `staging`, then `production`. For each:
   - Secrets: `CLOUDFLARE_API_TOKEN` (the token) and `CLOUDFLARE_ACCOUNT_ID`.
   - Variables: `APP_URL` = `https://staging.<domain>` / `https://<domain>`; `FEED_URL` =
     `https://feed.staging.<domain>` / `https://feed.<domain>`; `ROOT_PUBLIC_JWK` = contents of `root.public.json`.
   - For `production` only: **Required reviewers** = you, and **Deployment branches and tags** = tags `v*`.

- [ ] Done

## 10. Backups

1. Create a second token, `agent-registry backup`, with Account → **D1: Edit** and Account →
   **Workers R2 Storage: Edit**. (Export needs D1 Edit; upload needs R2 Edit.)
2. In the GitHub `production` environment add secret `CLOUDFLARE_BACKUP_TOKEN` (the account ID secret already exists).
3. Run it once: **Actions → backup → Run workflow**. Confirm `registry-backups/d1/backup-….sql.gz` exists:
   `pnpm exec wrangler r2 object list registry-backups --prefix d1/` (from `apps/registry-api`).
4. Run a restore drill against production data once a quarter: follow `docs/runbooks/restore-from-backup.md`
   §B into a scratch database, then delete that database.

- [ ] Done

## 11. npm publishing

1. Create an account at https://www.npmjs.com/signup. Turn on 2FA (**Account → Two-Factor Authentication**,
   "Authorization and writes").
2. Create the organization / scope (§3 name): **Add Organization** → free plan for public packages.
3. **Access Tokens → Generate New Token → Granular Access Token**: packages and scopes = your scope, **Read and
   write**; expiry 1 year. Add it as secret `NPM_TOKEN` in a new GitHub environment named `npm`.
4. When ready to publish, ask Claude to remove `"private": true` from `packages/spec`, `packages/verifier` and
   `packages/middleware` and add the first changeset. Then dry-run locally:
   ```sh
   pnpm --filter @agent-registry/spec --filter @agent-registry/verifier --filter @agent-registry/middleware run build
   pnpm --filter @agent-registry/verifier publish --dry-run --no-git-checks
   ```
5. Merge to `main`. The `release` workflow opens a "Version packages" PR; merging it publishes all three packages
   with npm provenance.

- [ ] Done

## 12. First deploy

1. **Staging:** push to `main` (or run **Actions → deploy → Run workflow → staging**). The `deploy` workflow runs lint,
   typecheck and tests, applies D1 migrations, deploys `registry-api-staging` and the Pages site (branch
   `staging`), and runs the smoke test (`tools/ops/smoke.ts`).
2. Check by hand:
   - Open `https://staging.<domain>` → **Sign in** with GitHub → create an organization on a domain you control
     → publish the TXT record → **Check now** → register an agent whose CIMD document you host.
   - `https://staging.<domain>/admin` asks for Cloudflare Access, then shows the review queue.
   - `node tools/keys/src/cli.ts feed:verify --api https://feed.staging.<domain> --root-public root.public.json` prints OK.
3. **Production:** `git tag v0.1.0 && git push origin v0.1.0`. Approve the deployment in GitHub (required
   reviewer). The workflow deploys `registry-api-production` and the Pages production branch, then runs the smoke
   test against `https://<domain>` and `https://feed.<domain>`.
4. Publish your root public key on the site and in the verifier docs (for example in `docs/SPEC.md` and the
   README). Relying parties pin it from there.

**Confirm:** the smoke test passes (every line `PASS`) and `https://<domain>` loads.

- [ ] Done

## 13. After go-live

- Calendar: feed-key rotation 30 days before certification expiry; API-token rolls; quarterly restore drill.
- Watch **Workers & Pages → registry-api-production → Metrics / Logs**. Search logs for `feed.near_cpu_budget`,
  `feed.no_usable_key` and `cron.step_failed`.
- Update `docs/PROGRESS.md` with the go-live date.
