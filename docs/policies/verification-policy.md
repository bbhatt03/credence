# Verification policy

> **DRAFT — needs legal review.** Not in force. Wording, liability and jurisdiction must be reviewed by counsel
> before publication.

## What the registry asserts

| Level             | Assertion                                                                                                                             | How it is checked                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **L0 · Domain**   | The organization controlled the primary domain when it was verified and still does (re-checked daily).                                | DNS TXT record or HTTPS well-known file containing a registry-issued token. |
| **L1 · Company**  | L0, plus a registry reviewer checked that the legal entity named exists and is linked to the domain, and an abuse contact is on file. | Manual review of submitted information and public registers.                |
| **L2 · Hardened** | Reserved.                                                                                                                             | Not issued.                                                                 |

The registry does **not** assert that an agent is safe, that its behaviour is lawful, or that the company is
solvent or reputable. Levels describe identity, not quality.

## Agent registration

An agent is listed when its Client ID Metadata Document is served from a verified domain (or subdomain), its
`client_id` equals its URL, and it contains no shared secrets or private keys. Documents are re-checked daily; an
agent whose document fails for 3 days, or whose domain proof fails for 7 days, is suspended automatically until
checks pass again.

## Suspension and revocation

The registry may suspend an agent or organization while investigating abuse reports, policy violations or failed
checks, and may revoke permanently for confirmed abuse, fraud, impersonation or key compromise. Builders may revoke
their own agents at any time. Every change is recorded in the public transparency log.

## Appeals

Organizations may contest a decision by contacting the registry; decisions are reviewed by a person not involved in
the original decision where possible. (Process details: TBD with counsel.)
