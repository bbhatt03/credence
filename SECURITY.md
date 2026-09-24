# Security policy

This project verifies the identity of companies behind AI agents. Its value depends on being trustworthy, so we
take reports seriously and credit reporters (with permission).

## Reporting a vulnerability

- **Do not open a public issue.** Use GitHub's private vulnerability reporting ("Security" tab → "Report a
  vulnerability") on this repository.
- Include the affected component (registry API, web app, verifier, feed format, key tooling), a description, and
  steps to reproduce. Proof-of-concept code is welcome; please do not access other users' data or disrupt the service.
- We aim to acknowledge within 3 business days and to give a remediation timeline within 10 business days.

## In scope

Feed or checkpoint forgery, verifier bypasses (anything that makes `verified: true` wrong), key-certification or
revocation flaws, authentication/authorization bypasses, SSRF via CIMD or domain checks, XSS/CSRF in the web app,
secret leakage, supply-chain risks in published packages.

## Out of scope

Denial of service through volume, reports from automated scanners without a demonstrated impact, missing
best-practice headers without an exploit, social engineering of staff.

## Handling

Confirmed issues are fixed under embargo, released, and then disclosed with credit. Key compromise follows
`docs/runbooks/key-compromise.md`.
