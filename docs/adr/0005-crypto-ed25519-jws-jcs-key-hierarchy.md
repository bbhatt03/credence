# 0005 — Crypto: Ed25519 + compact JWS + JCS, offline root certifying feed keys

- Status: Accepted (decision delegated by founder, 2026-09-23)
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
- **JCS (decided in M1):** a ~90-line in-house implementation in `packages/crypto/src/jcs.ts`, adding no dependency.
  It relies on ECMAScript's own string/number serialization, which RFC 8785 §3.2.2 defines as normative, and adds
  the RFC's MUST-fail checks (NaN/Infinity, lone surrogates) plus rejection of non-plain values. It passes every
  vector in RFC 8785 §3.2.2–3.2.4 and all 26 Appendix B number samples. JCS is serialization, not a primitive.
- **Header allowlist:** verifiers accept only `alg`, `kid`, `typ` in the protected header; `crit`, `b64`, `jwk`,
  `jku`, `x5u`, `x5c` are rejected outright, removing header-driven key/algorithm confusion.
- **`EdDSA` vs `Ed25519` alg name:** RFC 9864 (fully-specified JOSE algorithms) registers `Ed25519` and deprecates
  the polymorphic `EdDSA`. We keep `EdDSA` for MVP interoperability (per the brief; universally supported by JOSE
  libraries). Because verifiers pin exactly one algorithm and `crv` is fixed to Ed25519, the polymorphism risk RFC 9864
  addresses does not apply. Revisit before 1.0 (`feed version 2` could switch to `Ed25519`).
- **Key revocation (Q-TM-1, decided):** JWKS may carry a root-signed `key_revocations` JWS listing revoked feed kids.
  Verifiers remember revoked kids for the life of the process ("sticky") and refuse feeds signed by them.
- **Root key at rest:** JWE `PBES2-HS512+A256KW` / `A256GCM`, 600 000 iterations; files below 100 000 are refused.
  (A smoke test caught that `jose` silently ignores `p2c` in the header and uses 2048; we set it via
  `setKeyManagementParameters` and a unit test pins the header value.)
- **Key hierarchy:** offline root Ed25519 key → signs time-bounded _certifications_ (§5.5 of SPEC) of online feed keys →
  feed keys sign feeds and log checkpoints. Verifier pins the root public JWK. `kid` = RFC 7638 thumbprint.
- **Rotation:** active + next keys published simultaneously; certification lifetime 90 days (default).

## Consequences

Compromise of the online key is bounded by certification lifetime; root key never touches a network-connected server.

## Alternatives considered

ECDSA P-256 (ES256): wider legacy support, but nondeterministic signatures and more foot-guns; X.509 chains: heavy
and unnecessary; Sigstore/TUF: strong but heavy for MVP (TUF's ideas — rollback + freeze protection — are adopted).
