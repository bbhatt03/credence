# @agent-registry/signer — design (M8)

> **Status: design only.** Interfaces in `src/index.ts`; no implementation. This document proposes how request
> signing plugs into the registry. Nothing here is normative yet.

## Why

OAuth `client_id` verification (CIMD + this registry) tells an MCP server **which verified company's app** a user
authorized. It does not identify the agent on requests that carry no OAuth token (crawling, anonymous API calls),
and a stolen access token says nothing about who is using it. **Web Bot Auth** (HTTP Message Signatures, RFC 9421)
lets the agent sign every request with a key; if the registry vouches for that key, a server can attribute _each
request_ to a verified company.

References (checked 2026-09-24): RFC 9421 (HTTP Message Signatures);
draft-meunier-web-bot-auth-architecture-05; draft-meunier-webbotauth-httpsig-protocol-02 (`tag="web-bot-auth"`,
`Signature-Agent`); draft-meunier-http-message-signatures-directory-05 (JWKS at
`/.well-known/http-message-signatures-directory`); draft-meunier-webbotauth-registry-03;
draft-singh-webbotauth-hosted-directories-00 (third-party-hosted key directories).

## Flow

```mermaid
sequenceDiagram
  autonumber
  participant A as Agent (signer SDK)
  participant S as MCP server / API (verifier)
  participant F as Registry feed (CDN)
  participant D as Key directory
  Note over S,F: verifier already caches the feed (agents + key thumbprints, feed v2)
  A->>S: GET /resource<br/>Signature-Agent: "https://…/http-message-signatures-directory"<br/>Signature-Input: sig=("@authority" "signature-agent");created;expires;keyid;nonce;tag="web-bot-auth"<br/>Signature: sig=:…:
  S->>S: look up keyid in cached feed → agent + company + level
  alt keyid known from feed
    S->>S: verify signature with the key (cached directory)
  else unknown keyid
    S->>D: fetch directory (SSRF-safe, cached) — or reject
  end
  S->>S: policy(result): e.g. only L1 companies may call write endpoints
```

## Registry integration (proposed)

1. **Builders register signing keys.** Agents already accept an optional public `jwks` at registration. The registry
   additionally accepts a `signature_agent` directory URL on a verified domain, fetches it with the same SSRF-safe
   fetcher as CIMD documents, and re-checks it daily.
2. **Feed v2** adds, per agent, `signature_agent` and `key_thumbprints` (`FeedAgentSigningKeysV2`). Relying
   parties map `keyid → agent → company` from the cached feed, with no network call on the hot path.
3. **Registry-hosted directories** (per draft-singh-webbotauth-hosted-directories): for builders who don't want to
   host one, the registry serves `https://feed.<domain>/agents/<agent_id>/.well-known/http-message-signatures-directory`,
   signed like everything else. Revoking an agent removes its keys from the next feed.
4. **Transparency log** gains `key_added` / `key_removed` entry types for agent signing keys.

## SDK shape

- **Signer** (agent side): `createRequestSigner({ key, signatureAgent })` → `sign(request)` adds `Signature-Agent`,
  `Signature-Input` (`created`, `expires` ≤ 60 s, `keyid`, `nonce`, `tag="web-bot-auth"`) and `Signature`.
  Signing is delegated through `AgentSigningKey.sign()` so keys can stay non-extractable (Web Crypto), in a KMS or
  in an HSM.
- **Verifier** (server side): `RequestSignatureVerifier.verify(request)` → `SignatureCheckResult` with the
  registry's `CheckResult`. Fails open like the verifier (reasons `directory_unavailable`, `unsigned`); rejects
  `expired`, `replayed` (nonce cache bounded by `expires`) and `invalid_signature`.
- Middleware gets a `requireSignedBy(level)` policy.

## Agent-provider issuers (ID-JAG) — notes

draft-ietf-oauth-identity-assertion-authz-grant (ID-JAG, -04) lets an app get access tokens at a third-party
resource through the enterprise IdP both trust. For MCP, an **agent provider** can act as the issuer of such
assertions on behalf of its users. The registry already stores an optional `issuer_url` per agent (unique,
verified-domain-bound) and publishes it in the feed, and the verifier supports `check({ issuerUrl })`. An
authorization server receiving an ID-JAG can therefore check that its `iss` belongs to a verified company before
honouring it. Open questions:

1. Should an issuer be its own registry entity (one issuer, many agents) rather than an agent attribute?
2. Should the feed carry the issuer's JWKS URI (or thumbprints) so relying parties can pin issuer keys?
3. Level semantics for issuers (L1 plus operational requirements?).

## Open questions (for the founder)

- Priority versus other post-MVP work (automated KYB, payments).
- Whether registry-hosted directories are in scope (operational load; key custody stays with builders — only
  public keys are hosted).
- Feed size growth with key thumbprints (≈ 50 bytes per key) versus the CPU budget in ADR-0004.
