# 0007 — Licence, repository visibility, working name

- Status: Accepted (decision delegated by founder, 2026-09-23)
- Date: 2026-09-23
- Docs checked 2026-09-23: https://docs.github.com/en/get-started/learning-about-github/about-github-advanced-security

## Context

Security tooling (CodeQL code scanning, secret scanning + push protection) is free for **public** repositories and
requires paid GitHub Secret Protection / Code Security for private ones. The verifier must be open source.

## Decision

- **Public GitHub repository.** Trust products benefit from inspectable code; unlocks free CodeQL + secret scanning.
- **Licence: Apache-2.0** for the whole repo (explicit patent grant, standard for security infra). The founder may
  later choose a different licence for `apps/*` (hosted service) — that would be a new ADR.
- **Working name `agent-registry`**, npm scope `@agent-registry` (placeholder, not yet reserved), DNS challenge label
  `_agent-registry-challenge`. All names are centralized so a rename is mechanical; must be decided before the spec
  freezes in M1 (challenge label and JWS `typ` values become public contract).

## Consequences

Anyone can read the registry code, including attackers — acceptable; security must not rely on obscurity.
