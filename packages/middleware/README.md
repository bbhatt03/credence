# @agent-registry/middleware

Framework adapters for [`@agent-registry/verifier`](../verifier/README.md): verify the calling agent, attach the
result to the request, and optionally enforce a policy.

## Hono (Node, Workers, Deno, Bun)

```ts
import {
  agentVerification,
  type AgentVerificationVariables,
} from '@agent-registry/middleware/hono';
import { requireLevel } from '@agent-registry/middleware';

const app = new Hono<{ Variables: AgentVerificationVariables }>();
app.use(
  '/mcp/*',
  agentVerification({
    verifier,
    clientId: (c) => c.get('oauthClientId'), // from your validated access token — not a raw header
    policy: requireLevel('L1'),
  }),
);
app.post('/mcp/tools/call', (c) => c.json({ caller: c.get('agentVerification') }));
```

On Workers the adapter hands the background refresh to `c.executionCtx.waitUntil`.

## Express

```ts
import { agentVerification } from '@agent-registry/middleware/express';
import { denyRevokedOrSuspended } from '@agent-registry/middleware';

app.use(
  agentVerification({
    verifier,
    clientId: (req) => req.auth?.clientId,
    policy: denyRevokedOrSuspended,
  }),
);
app.post('/mcp', (req, res) => res.json({ caller: req.agentVerification }));
```

Typed structurally — no dependency on `@types/express`.

## Policies

| Policy                                         | Allows                                                                                         |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `allowAll` (default)                           | everything — observe mode, result is still attached                                            |
| `denyRevokedOrSuspended`                       | everything except clients the registry revoked or suspended (unknown clients and outages pass) |
| `requireVerified`                              | listed, active clients                                                                         |
| `requireLevel('L1')`                           | verified companies (L1 or higher)                                                              |
| `(result, req) => boolean \| Promise<boolean>` | anything you write                                                                             |

Denials return `403 application/problem+json` (`type: urn:agent-registry:problem:agent_not_allowed`) unless you
pass `onDenied`. Requests without a client id get `{ verified: false, reason: 'not_found' }` without a lookup.

## Security notes

- **Where the client id comes from matters.** Use the `client_id` your authorization server bound to the
  access token (or the authorization request for AS-side use). The default (`?client_id=`) suits authorization
  endpoints only.
- The verifier fails open; your policy decides what "open" means for your server. Errors thrown by your own
  `clientId`/`policy` callbacks propagate to the framework's error handling.
