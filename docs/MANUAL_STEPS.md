# Manual steps for the founder

Everything here needs your accounts, a browser, money, or a key ceremony. Claude never performs these.
Each step: **why**, **exact actions**, **how to confirm**. Tick the box when done and tell Claude.

Legend: 🟢 needed now (M0) · 🟡 needed later (milestone noted)

---

## 1. 🟢 Local toolchain (M0)

**Why:** run the repo locally and enable the secret-scanning pre-commit hook.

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

## 5. 🟡 GitHub OAuth app (M2)

Steps added in M2.

## 6. 🟡 Root key ceremony (M1)

Steps added in M1 when `tools/keys` exists. Preparation: an offline-capable machine, and two encrypted USB drives
(primary + backup) stored in separate physical locations.

## 7. 🟡 npm account (M7)

Steps added in M7 (2FA, scope reservation, trusted publishing / provenance).
