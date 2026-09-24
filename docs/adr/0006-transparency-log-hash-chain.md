# 0006 — Transparency log: hash chain now, Merkle-compatible API

- Status: Accepted (decision delegated by founder, 2026-09-23)
- Date: 2026-09-23

## Context

Brief asks for an append-only hash chain with daily signed checkpoints, replaceable later by a Merkle log without
changing the public API.

## Decision

- `entry_hash = SHA-256(prev_hash || JCS(entry))`, genesis `prev_hash` = 32 zero bytes. Entries are immutable.
- Public API/objects speak only in `{ seq, root_hash, issued_at }` checkpoints and entries addressed by `seq`.
  Consumers never depend on `prev_hash` being in the checkpoint.
- A future RFC 9162-style Merkle log would keep `seq` and `root_hash` (tree head) and add inclusion/consistency proof
  endpoints under new paths; `log_checkpoint` in the feed stays shape-compatible (a `version` field disambiguates).
- A standalone script verifies the full chain from an export and checks it against the latest checkpoint.

## Consequences

Verifying one entry requires the chain from the last trusted checkpoint (O(n)); fine at MVP scale. Merkle proofs
become worth it when third-party monitors appear.
