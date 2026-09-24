# Manual steps for the founder

Everything here needs your accounts, a browser, money, or a key ceremony. Claude never performs these.
Each step: **why**, **exact actions**, **how to confirm**. Tick the box when done and tell Claude.

Legend: 🟢 needed now (M0) · 🟡 needed later (milestone noted)

---

## 1. 🟢 Local toolchain (M0)

**Why:** run the repo locally and enable the secret-scanning pre-commit hook. (Node ≥ 22.18 is needed to run the
TypeScript key tools directly; Node 24 LTS is recommended.)

```sh
# Node 24 LTS (skip if `node -v` prints v24.x)
brew install node@24

# pnpm via Corepack (ships with Node 24; version is pinned by package.json "packageManager")
corepack enable pnpm
pnpm -v            # expect 11.27.1

# gitleaks (secret scanner used by the pre-commit hook)
brew install gitleaks
gitleaks version   # expect 8.30.x or newer

# In the repo root:
pnpm install
pnpm setup:hooks   # sets git core.hooksPath=.githooks
```

**Confirm:** `pnpm lint && pnpm typecheck && pnpm test` all pass.

- [ ] Done

## 2. 🟢 GitHub repository (M0)

**Why:** CI, Dependabot, CodeQL, secret scanning. Public repo = these security features are free (ADR-0007).

1. Enable 2FA on your GitHub account if not already (Settings → Password and authentication). Prefer a passkey /
   hardware security key.
2. Go to https://github.com/new
   - Owner: your account (or a new org — note: `gitleaks-action` would need a paid licence for orgs; we avoid it by
     running the gitleaks binary directly, so either works).
   - Repository name: `agent-registry` (or the final product name).
   - Visibility: **Public**. Do **not** initialize with README/licence/.gitignore.
   - Click **Create repository**.
3. In the repo root locally:
   ```sh
   git remote add origin git@github.com:<you>/agent-registry.git
   git push -u origin main
   ```
4. Repo **Settings → Code security** (called "Advanced Security" on some accounts):
   - Dependency graph: **Enable**
   - Dependabot alerts: **Enable**; Dependabot security updates: **Enable**
   - Secret scanning: **Enable**; Push protection: **Enable**
   - Code scanning → CodeQL: leave "Default setup" **off** (we ship an advanced workflow in `.github/workflows/codeql.yml`).
5. **Settings → Branches → Add branch ruleset** (or classic protection) for `main`:
   - Require a pull request before merging (you may allow yourself to bypass while solo)
   - Require status checks to pass: `ci / verify (22)`, `ci / verify (24)`, `ci / secrets`, `CodeQL / analyze`
     (they appear after the first CI run)
   - Block force pushes; restrict deletions
6. **Settings → Actions → General:** Workflow permissions = **Read repository contents** (default read-only).

**Confirm:** the Actions tab shows green `ci` and `CodeQL` runs on `main`.

- [ ] Done

## 3. 🟡 Product name + domain (before M1 spec freeze)

**Why:** DNS challenge label, JWS `typ` values and npm scope become public contract (ADR-0007).

1. Choose the name; check npm scope availability: `npm view @<scope>/verifier` should 404.
2. Buy the domain (Cloudflare Registrar sells at cost and puts DNS on Cloudflare immediately:
   Cloudflare dashboard → Domain Registration → Register Domains).
3. Tell Claude the name/domain so it can do the rename in one commit.

- [ ] Done

## 4. 🟡 Cloudflare account (M2)

Detailed steps are added in M2 (account, D1, Workers secrets), M3 (R2 — **note: enabling R2 requires adding a
payment method even for free-tier use; you will not be charged within free limits**), M6 (Access, WAF, DNSSEC,
HSTS), M7 (API token for CI with least privilege, custom domains).

## 5. 🟡 GitHub OAuth app (optional locally; required for staging/production)

**Why:** builders sign in with GitHub. Locally you can skip this entirely — the dev login
(`POST /v1/dev/login`, and the "Dev sign-in" button in the web app) works without it.

To try real GitHub login locally:

1. GitHub → avatar → **Settings → Developer settings → OAuth Apps → New OAuth App**
   (https://github.com/settings/applications/new).
2. Fill in:
   - Application name: `agent-registry (local)`
   - Homepage URL: `http://localhost:5173`
   - Authorization callback URL: `http://localhost:5173/v1/auth/github/callback` (must match exactly)
   - Leave "Enable Device Flow" unchecked.
3. **Register application** → copy the **Client ID** → **Generate a new client secret** → copy it (shown once).
4. Add to `apps/registry-api/.dev.vars` (git-ignored):
   ```
   GITHUB_CLIENT_ID='Iv1....'
   GITHUB_CLIENT_SECRET='....'
   ```
5. Restart `pnpm dev`. To make yourself admin, find your **numeric** GitHub user id
   (`curl -s https://api.github.com/users/<your-login> | grep '"id"'`) and set `ADMIN_GITHUB_IDS` in
   `apps/registry-api/wrangler.jsonc` `vars` (comma-separated). Ids are used instead of usernames because a
   username can be re-registered by someone else after a rename.

For staging/production (M7) create **separate** OAuth apps whose callback URLs are the real origins, and store the
secret with `wrangler secret put GITHUB_CLIENT_SECRET --env <env>`.

- [ ] Done (optional)

## 6. 🟡 Root key ceremony (before the first staging/production deploy)

**Why:** the root key certifies feed signing keys. Whoever holds it can make verifiers trust any feed. It must be
created and used only offline. **Local development does not need this** — `pnpm keys dev:setup` makes throwaway keys.

Prepare: a laptop you can take offline, this repo checked out with `pnpm install` done, two USB drives (primary +
backup), a password manager entry for a new passphrase of ≥ 5 random words (≥ 16 characters).

1. Disconnect the machine from the network (Wi-Fi off, cable out).
2. Generate the root key onto the primary USB drive:
   ```sh
   node tools/keys/src/cli.ts root:generate --out /Volumes/ROOTKEY
   ```
   Type the passphrase twice (it is not echoed). Note the printed `kid`.
3. Generate the first feed key and certify it for 90 days:
   ```sh
   node tools/keys/src/cli.ts feed:generate --out /Volumes/ROOTKEY
   node tools/keys/src/cli.ts feed:certify --root /Volumes/ROOTKEY/root.private.jwe \
     --feed-public /Volumes/ROOTKEY/feed-XXXXXXXX.public.json --out /Volumes/ROOTKEY/feed-XXXXXXXX.cert.jws --days 90
   node tools/keys/src/cli.ts cert:verify --root-public /Volumes/ROOTKEY/root.public.json \
     --cert /Volumes/ROOTKEY/feed-XXXXXXXX.cert.jws
   ```
4. Copy `root.private.jwe` to the backup USB drive. Store the drives in two different physical places.
5. Copy **only** these to the online machine: `root.public.json`, `feed-XXXXXXXX.private.json`,
   `feed-XXXXXXXX.public.json`, `feed-XXXXXXXX.cert.jws`. Never copy `root.private.jwe`.
6. On the online machine (after M7 sets up environments):
   ```sh
   wrangler secret put FEED_SIGNING_KEY --env production < feed-XXXXXXXX.private.json
   wrangler secret put FEED_KEY_CERTIFICATION --env production < feed-XXXXXXXX.cert.jws
   ```
   and set `ROOT_PUBLIC_JWK` (public, not secret) in `wrangler.jsonc` → `env.production.vars`.
7. Securely delete `feed-XXXXXXXX.private.json` from the online machine.
8. Put a calendar reminder 30 days before the certification expires (rotation runbook: `docs/runbooks/key-rotation.md`).

- [ ] Done

## 7. 🟡 npm account (M7)

Steps added in M7 (2FA, scope reservation, trusted publishing / provenance).
