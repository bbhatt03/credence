# 0005 — Crypto: Ed25519 + compact JWS + JCS, offline root certifying feed keys

- Status: Proposed
- Date: 2026-09-23

## Context

Verifiers must be able to trust the feed without trusting our CDN, and survive feed-key rotation or compromise.

## Decision

- **Algorithms:** Ed25519 only (`alg: EdDSA`, `kty: OKP`, RFC 8037). No algorithm negotiation; verifiers reject any
  other `alg`. Hashing: SHA-256 via Web Crypto.
- **Serialization:** compact JWS (RFC 7515). Signed JSON payloads are canonicalized with RFC 8785 JCS before signing
  and before hashing so bytes are reproducible across implementations.
- **Libraries:** `jose` for JWS/JWK/thumbprints; Web Crypto for Ed25519 key generation and SHA-256 (supported in
  Workers, Node ≥ 22, Deno, Bun). No hand-written crypto primitives.
- **JCS:** decision in M1 between the `canonicalize` package (tiny, by an RFC 8785 author) or a minimal in-house
  implementation; either way tested against the RFC 8785 official vectors. JCS is serialization, not a primitive.
- **Key hierarchy:** offline root Ed25519 key → signs time-bounded _certifications_ (§5.5 of SPEC) of online feed keys →
  feed keys sign feeds and log checkpoints. Verifier pins the root public JWK. `kid` = RFC 7638 thumbprint.
- **Rotation:** active + next keys published simultaneously; certification lifetime 90 days (default).

## Consequences

Compromise of the online key is bounded by certification lifetime; root key never touches a network-connected server.

## Alternatives considered

ECDSA P-256 (ES256): wider legacy support, but nondeterministic signatures and more foot-guns; X.509 chains: heavy
and unnecessary; Sigstore/TUF: strong but heavy for MVP (TUF's ideas — rollback + freeze protection — are adopted).
