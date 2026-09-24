# @agent-registry/spec

Protocol constants, wire-format types, URL/domain rules, dependency-free validators, zod schemas,
JSON Schemas and test vectors for the agent registry. Normative prose lives in
[`docs/SPEC.md`](../../docs/SPEC.md); this package is its executable form.

## Install

Workspace-internal for now (`"@agent-registry/spec": "workspace:*"`). Planned to publish alongside the verifier.

## Usage

```ts
import { normalizeLookupUrl, parseFeedPayload, validateCimdUrl } from '@agent-registry/spec';

validateCimdUrl('https://ai.acme.com/oauth/client.json');
// → { ok: true, value: { url: 'https://ai.acme.com/oauth/client.json', host: 'ai.acme.com' } }

normalizeLookupUrl('https://AI.Acme.com:443/oauth/client.json');
// → { ok: true, value: 'https://ai.acme.com/oauth/client.json' }

const feed = parseFeedPayload(JSON.parse(payloadText)); // Result<FeedPayload, GuardError>
```

zod schemas (for the registry) are in a separate entry point so the main entry stays dependency-free:

```ts
import { FeedPayloadSchema } from '@agent-registry/spec/zod';
```

| Entry point                | Contents                                                                                                                     | Runtime deps |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `@agent-registry/spec`     | constants, types, `validateCimdUrl`, `validateIssuerUrl`, `normalizeLookupUrl`, `normalizeDomain`, `parse*` guards, ULID ids | none         |
| `@agent-registry/spec/zod` | zod schemas + `toJsonSchemas()`                                                                                              | `zod`        |
| `schemas/*.schema.json`    | JSON Schema (2020-12), generated: `pnpm --filter @agent-registry/spec schemas:generate`                                      | —            |
| `test-vectors/*.json`      | URL rules, normalization, JCS (RFC 8785), Ed25519 JWS (RFC 8037), signed feed/cert vectors                                   | —            |

## Security notes

- Every `parse*` guard returns a **fresh object with only known fields**; unknown members and inherited
  properties never reach callers. Hard size limits (`GUARD_LIMITS`) bound memory on hostile input.
- `validateCimdUrl` requires the URL to already be in canonical WHATWG form, so the exact `client_id`
  comparison mandated by CIMD is unambiguous, and homograph hosts are forced to their punycode form.
- The guards and the zod schemas are kept in agreement by shared invalid-input fixtures in the tests.
