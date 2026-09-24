# Registry API

Generated OpenAPI will be published at `/v1/openapi.json` and summarized here from M2 onward.

Conventions (from the brief, normative from M2):

- Versioned under `/v1`. JSON only.
- Errors: RFC 9457 `application/problem+json` with stable `type` URIs; no stack traces or internals.
- Pagination: opaque cursors (`?cursor=…&limit=…`, max 100).
- Idempotency: `Idempotency-Key` header on mutating endpoints with external effects.
- Authn: session cookie (builders), Cloudflare Access JWT + admin role (admin routes).
