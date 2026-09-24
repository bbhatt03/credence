# Runbook: restore D1 from backup

**Backups:** a scheduled GitHub Actions workflow (`.github/workflows/backup.yml`, daily 02:41 UTC) exports the
production D1 database with `wrangler d1 export`, gzips it, and uploads it with a SHA-256 checksum to the private R2
bucket `registry-backups` under `d1/`. An R2 lifecycle rule deletes objects after 30 days (MANUAL_STEPS). D1 Time
Travel (7 days on the Free plan) is the first line of defence for recent mistakes.

**Drill:** `node tools/ops/restore-drill.ts` exports the local database, restores it into a fresh state, compares
every table's row count and re-verifies the transparency-log chain from the restored copy. **Last run: 2026-09-24 —
passed (14/14 tables, log chain verified).** Re-run it after schema changes.

## Choose the method

| Situation                                                     | Use                                    |
| ------------------------------------------------------------- | -------------------------------------- |
| Bad change within the last 7 days, database otherwise healthy | **D1 Time Travel** (point-in-time)     |
| Database lost/corrupted, or need older than 7 days            | **Backup restore** into a new database |

## A. Time Travel (minutes)

```sh
cd apps/registry-api
wrangler d1 time-travel info registry-prod --env production                        # current bookmark
wrangler d1 time-travel restore registry-prod --env production --timestamp=2026-09-24T10:00:00Z
```

Then continue with "After restoring".

## B. Restore a backup into a new database

1. Put the site in maintenance: in the Cloudflare dashboard disable the Worker route for `/v1/*` writes, or deploy
   with `DEV`-free config and a temporary `503` (keep `/feed/*` serving — verifiers keep working from R2).
2. Download and check the backup:
   ```sh
   wrangler r2 object get registry-backups/d1/backup-<stamp>.sql.gz --file backup.sql.gz --remote
   wrangler r2 object get registry-backups/d1/backup-<stamp>.sql.gz.sha256 --file backup.sha256 --remote
   sha256sum -c backup.sha256 && gunzip backup.sql.gz
   ```
3. Create a new database and load it:
   ```sh
   wrangler d1 create registry-prod-restored
   wrangler d1 execute registry-prod-restored --remote --file backup.sql
   ```
4. Point `env.production.d1_databases[0].database_id` in `wrangler.jsonc` at the new database and deploy.

## After restoring (both methods)

1. **Transparency log:** `node tools/keys/src/cli.ts log:fetch --api https://<api> --out audit/` then `log:verify`
   against the latest published checkpoint. Entries after the restore point are gone from D1 but may exist in
   published checkpoints — **the log must not silently fork**. If the restored head is behind the latest signed
   checkpoint, publish an incident note and append explicit re-entries for the lost changes; never re-sign a
   checkpoint with a lower seq.
2. **Feed serial:** the restored `feed_state.serial` may be lower than what verifiers have seen, and they would reject
   new feeds as rollbacks. Set it above the last published serial before the next publish:
   ```sh
   wrangler d1 execute registry-prod --remote --env production --command "UPDATE feed_state SET serial = <last published serial + 1000>, dirty = 1 WHERE id = 1"
   ```
   (Read the last published serial from `/feed/v1/status.json` before restoring.)
3. Trigger a publish (any admin change or wait ≤ 5 min) and run `keys feed:verify`.
4. Ask affected builders to repeat changes made after the restore point.
