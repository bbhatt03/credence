# Deploy to Cloudflare — the fast path (free, no domain needed)

This puts Agent Registry on the internet at `https://<your-name>.pages.dev` in about 20 minutes. One command does
the technical work; you only do the parts that need **your** accounts. Everything runs on Cloudflare's free plans.

> Want the full production setup with your own domain, staging, CI deploys and backups? That is
> [MANUAL_STEPS.md](MANUAL_STEPS.md). You can start here and move there later without losing anything.

## 0. Try it first (optional, 1 minute)

```sh
pnpm prod:local                    # the production build, served exactly as Cloudflare will: http://localhost:8788
pnpm deploy:cloudflare --dry-run   # walks through every deploy step and prints it — changes nothing
```

## 1. Before you start (once, ~5 minutes)

1. **Create a free Cloudflare account** at <https://dash.cloudflare.com/sign-up> and verify your email.
2. **Turn on R2** (file storage for the signed list): in the dashboard, open **R2 Object Storage** and follow
   **Enable R2** (or **Purchase R2 Plan**, which starts free). Cloudflare asks for a card; the free tier costs
   nothing at this size.
3. **Log the project in to Cloudflare.** In a terminal, in this folder:
   ```sh
   pnpm install
   pnpm wrangler login        # a browser window opens — click Allow
   ```

## 2. Deploy (~15 minutes)

```sh
pnpm deploy:cloudflare
```

The wizard creates the website project, database, storage and signing keys, then asks for a few things. For each
one it tells you exactly where to click:

| It asks for                        | What it is                                                  | Where you get it                                                                                                 |
| ---------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Project name**                   | Becomes your address, `<name>.pages.dev`                    | You choose (default `agent-registry`)                                                                            |
| **Root key passphrase** (3×)       | Protects the master signing key on your computer            | You choose — 5+ random words; save it in your password manager (asked to create, confirm, then sign)             |
| **Your GitHub username**           | You become the registry's first admin                       | Your GitHub profile                                                                                              |
| **GitHub Client ID and secret**    | Lets people sign in with GitHub                             | The wizard prints the exact values to enter at <https://github.com/settings/applications/new>                    |
| **Access team domain and AUD tag** | Puts a second lock (email one-time code) on the admin pages | Cloudflare **Zero Trust → Access → Applications → Self-hosted**; the wizard prints the exact hostnames and paths |

Then it deploys the API and the website and checks the site answers. When it prints **Done**, open the address and
choose **Sign in → Continue with GitHub**.

If anything fails, fix what the message says and run `pnpm deploy:cloudflare` again — finished steps are skipped.

## 3. Right after it's live (10 minutes, important)

- **Move the root key offline.** The wizard stored it in `~/agent-registry-keys/<name>/`. Copy that folder to two
  USB drives kept in different places, then delete it from your computer (see [MANUAL_STEPS.md §6](MANUAL_STEPS.md)).
- **Set a reminder for 60 days from now** to rotate the signing key ([runbooks/key-rotation.md](runbooks/key-rotation.md)).
  The current key's certificate lasts 90 days.
- **Commit the two changed config files** (`apps/registry-api/wrangler.jsonc`, `apps/web/wrangler.jsonc`). They
  contain ids and public values only — no secrets — and let you or CI redeploy.

## 4. Updating the site later

Make your changes, then run the same command. It recognises the existing setup and only redeploys:

```sh
pnpm deploy:cloudflare
```

## Good to know

- **Why not Vercel?** Vercel can host the web pages, but the API, database, file storage and scheduled jobs are
  built on Cloudflare. Cloudflare hosts both for free, on one address, which keeps sign-in cookies simple and safe.
- **Limits of the free `pages.dev` setup.** Servers that use the verifier download the signed list through the
  API, which counts against the free plan's 100,000 requests a day — plenty for roughly 70 always-on servers. Before
  you outgrow that, add your own domain and serve the list from Cloudflare's CDN
  ([MANUAL_STEPS.md §3 and §7.3](MANUAL_STEPS.md)); verifiers then change one URL.
- **What is stored where.** Secrets (session keys, the GitHub client secret, the signing key) go straight into
  Cloudflare's encrypted secret store. Nothing secret is written to this repository.
