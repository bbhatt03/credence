# Runbook: revoke an agent or organization

**Use when:** a builder reports key compromise, abuse is confirmed, or policy is violated. Revocation is
**permanent** (a new agent registration is needed afterwards). For temporary action use suspension.

| Action                                               | Who                | How                                                                                                                   |
| ---------------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Suspend / reinstate an agent                         | admin              | `POST /v1/admin/agents/{agentId}/status {"status":"suspended"\|"active","reason_code":…}` (admin UI: agent → Suspend) |
| Suspend / reinstate an organization (all its agents) | admin              | `POST /v1/admin/orgs/{orgId}/status`                                                                                  |
| Revoke an agent                                      | org owner or admin | `POST /v1/revocations {"subject_type":"agent","subject_id":…,"reason_code":…}`                                        |
| Revoke an organization (revokes all agents)          | admin              | `POST /v1/revocations {"subject_type":"org",…}`                                                                       |

Reason codes: `key_compromise`, `builder_request`, `policy_violation`, `abuse`, `domain_lost`, `other`.

## Checks after acting

1. The feed is republished right after the request (`GET /feed/v1/status.json` serial increases within seconds;
   the 5-minute cron is the fallback).
2. `GET /feed/v1/agents.json` shows the entry with `"status": "revoked"` (kept for 30 days) or `"suspended"`.
3. `GET /v1/log/entries` has a `revocation` / `status_changed` entry; `GET /v1/admin/audit-events?target=<id>`
   shows who did it.
4. Verifiers pick it up on their next poll (default ≤ 60 s) — `reason: 'revoked'`, `verified: false`.

## Automatic suspensions

The registry suspends agents itself when their CIMD document fails re-checks for 3 days
(`cimd_unreachable`) or their domain proof fails for 7 days (`domain_lapsed`). These lift automatically when the
checks pass again. Admin suspensions never lift automatically.
