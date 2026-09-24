# Runbook: feed signing key compromise (SEV-1)

**Trigger:** the feed private key may be known to someone else (leaked secret, compromised Cloudflare account or
CI token, suspicious feeds with our kid). **Goal:** stop verifiers trusting the key as fast as possible.

What an attacker can do with only the feed key: sign convincing feeds and checkpoints **until the key's
certification expires**, _if_ they can get verifiers to fetch them (they also need to control what verifiers
download, e.g. our R2/CDN or a verifier's network). What they cannot do: certify new keys (that needs the offline root).

## Immediately (first hour)

1. **Contain access:** rotate the Cloudflare API token used by CI, review Cloudflare audit logs, remove unknown members.
2. **Offline machine — revoke the key with the root:**
   ```sh
   node tools/keys/src/cli.ts revoke --root /Volumes/ROOTKEY/root.private.jwe --kid <COMPROMISED_KID> --out key-revocations.jws
   ```
3. **Offline machine — issue a replacement key** (runbook: key-rotation.md steps 1–2).
4. **Online — switch in one go:**
   ```sh
   wrangler secret put FEED_SIGNING_KEY --env production < feed-NEWKID.private.json
   wrangler secret put FEED_KEY_CERTIFICATION --env production < feed-NEWKID.cert.jws
   wrangler secret put KEY_REVOCATIONS --env production < key-revocations.jws
   ```
   The Worker refuses to sign with a revoked key, publishes the revocation list inside JWKS
   (`key_revocations`), and signs the next feed with the new key. Verifiers that refresh JWKS remember the revoked
   kid for their process lifetime and reject any feed signed by it.
5. Force a publish: trigger the feed cron, or make any admin change (e.g. no-op org rename).
6. Verify with `feed:verify` (new kid) and inspect JWKS for `key_revocations`.

## Within 24 hours

7. Publish an incident notice (what, when, which kid, what relying parties should do: upgrade to a verifier that
   honours `key_revocations`, restart processes if they cached the old JWKS).
8. Review the transparency log for entries during the exposure window; compare against the audit log.
9. Post-incident review; shorten certification lifetimes if exposure time was the limiting factor.

## Residual risk (THREAT_MODEL R-02)

Verifiers that never refresh JWKS cannot learn about the revocation; the certification's `not_after` bounds the
damage. Keep certification lifetimes short (90 days default).
