# Privacy policy

> **DRAFT — needs legal review.** Not in force. Must be reviewed by counsel (GDPR/UK GDPR/CCPA roles, lawful bases,
> international transfers, DPA with Cloudflare and GitHub) before publication.

## What we collect

| Data                                                                                            | Source         | Purpose                                                             | Visibility    |
| ----------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------- | ------------- |
| GitHub user id, username, public email (if any)                                                 | GitHub sign-in | Account, access control                                             | Private       |
| Organization name, domain, country; legal name, registration number and abuse contact (L1 only) | Builders       | Verification; display name/domain/country appear in the public feed | Partly public |
| Agent metadata (name, description, CIMD URL, optional issuer and public keys)                   | Builders       | Registry listing                                                    | Public        |
| Verification results, status changes                                                            | Registry       | Public transparency log (ids and codes only, no personal data)      | Public        |
| Abuse reports (description, optional contact)                                                   | Anyone         | Investigation                                                       | Private       |
| Audit events (actor id, action, target)                                                         | Registry       | Accountability                                                      | Private       |
| Keyed hashes of IP addresses and user agents                                                    | Requests       | Rate limiting, abuse prevention, session security                   | Private       |

## What we never collect

MCP requests, prompts, tool calls, or any data about the end users of agents. Relying parties verify agents
locally against a downloaded feed; the registry does not see their traffic.

## Retention

Sessions: up to 7 days. Rate-limit and idempotency records: up to 24 hours. Backups: 30 days. Transparency-log
entries are permanent by design and contain no personal data. Account data: until deletion is requested
(deletion process: TBD with counsel; log entries remain).

## Processors

Cloudflare (hosting, storage, security), GitHub (sign-in).

## Contact

privacy@<domain> (TBD).
