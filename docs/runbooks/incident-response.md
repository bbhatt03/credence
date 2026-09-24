# Runbook: incident response

**Severity**

- **SEV-1:** trust assertions may be false (feed/key compromise, admin account takeover, authz bypass that changes
  levels/status), or personal data exposed.
- **SEV-2:** registry unavailable > 1 h, feed not refreshing (verifiers approaching `expires_at`), abuse wave.
- **SEV-3:** degraded features, single-builder problems.

## First 30 minutes

1. Open an incident note (time-stamped, UTC): what was observed, by whom, current hypothesis.
2. **Contain** (pick what applies):
   - Feed key suspected → `key-compromise.md`.
   - Admin account suspected → remove the GitHub id from `ADMIN_GITHUB_IDS`, run
     `wrangler d1 execute registry-prod --remote --env production --command "UPDATE users SET role='builder' WHERE github_id=<id>; DELETE FROM sessions WHERE user_id=(SELECT id FROM users WHERE github_id=<id>)"`,
     revoke the person's Cloudflare Access session (Zero Trust → My Team → Users → Revoke), rotate their GitHub
     credentials. Review `GET /v1/admin/audit-events` for their actions.
   - Malicious agent → suspend/revoke (`revocation.md`).
   - Cloudflare API token leaked → roll it in the dashboard (My Profile → API Tokens → Roll), update GitHub secret.
   - Session secret leaked → rotate `SESSION_SECRET` (all CSRF tokens change) and
     `DELETE FROM sessions` to sign everyone out.
3. **Preserve evidence:** export audit events and log entries (`keys log:fetch`), Workers logs (dashboard → Workers
   → registry-api → Logs), relevant R2 objects.

## Next

4. Eradicate the cause; deploy the fix via CI (never hot-edit production).
5. Verify: `keys feed:verify`, `keys log:verify`, authorization tests green, spot-check the directory.
6. Communicate: builders affected (dashboard notice / email), relying parties if trust assertions were wrong
   (security advisory: what, when, which agents/kids, what to do).
7. Post-incident review within 5 business days: timeline, root cause, what detected it, action items with owners.
   Update THREAT_MODEL.md.

## Availability incidents (SEV-2)

Verifiers fail open and keep the last good feed until `expires_at` + grace (default 24 h + 1 h). Priority: get a
fresh signed feed published before that window closes (cron `*/5` or any admin change triggers a publish). Check
`/feed/v1/status.json` `expires_at`.
