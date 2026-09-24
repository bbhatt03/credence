# Runbook: planned feed-key rotation

**When:** at least 30 days before the active feed key's certification `not_after` (default lifetime 90 days), or
whenever you want to rotate. Zero downtime: verifiers accept any root-certified key in the JWKS.

**Who:** founder (root key holder). **Time:** ~20 minutes. **Needs:** the offline machine + root key USB.

## Steps

1. **Offline machine:** generate and certify the next key, starting now:
   ```sh
   node tools/keys/src/cli.ts feed:generate --out /Volumes/ROOTKEY
   node tools/keys/src/cli.ts feed:certify --root /Volumes/ROOTKEY/root.private.jwe \
     --feed-public /Volumes/ROOTKEY/feed-NEWKID.public.json --out /Volumes/ROOTKEY/feed-NEWKID.cert.jws --days 90
   ```
2. Move `feed-NEWKID.private.json` and `feed-NEWKID.cert.jws` to the online machine.
3. **Stage it as `next`** (verifiers learn the key before any feed is signed with it):
   ```sh
   wrangler secret put FEED_SIGNING_KEY_NEXT --env production < feed-NEWKID.private.json
   wrangler secret put FEED_KEY_CERTIFICATION_NEXT --env production < feed-NEWKID.cert.jws
   ```
   Wait for the next publish (≤ 5 min), then confirm `GET /.well-known/jwks.json` lists the new kid with
   `"status": {"NEWKID": "next"}`.
4. **Wait at least one JWKS cache lifetime** (`max-age=300`) — in practice 1 hour.
5. **Promote:** make the new key active and clear `next`:
   ```sh
   wrangler secret put FEED_SIGNING_KEY --env production < feed-NEWKID.private.json
   wrangler secret put FEED_KEY_CERTIFICATION --env production < feed-NEWKID.cert.jws
   wrangler secret delete FEED_SIGNING_KEY_NEXT --env production
   wrangler secret delete FEED_KEY_CERTIFICATION_NEXT --env production
   ```
6. **Verify:** within 5 minutes:
   - `node tools/keys/src/cli.ts feed:verify --api https://<api-origin> --root-public root.public.json` reports the new kid;
   - JWKS shows the new key `active` and the old key `retired` (kept until its certification expires, so older
     checkpoints still verify);
   - `GET /v1/log/entries` has a `key_rotation` entry with `previous_kid` = old kid.
7. Securely delete `feed-NEWKID.private.json` from the online machine.
8. Record the rotation date in `docs/PROGRESS.md` and set the next reminder.

## Rollback

If step 6 fails, put the old key back as `FEED_SIGNING_KEY` (its certification is still valid) and investigate.
Never reuse a key that has been exposed.
