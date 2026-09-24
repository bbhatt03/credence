import type { AddressInfo } from 'node:net';

import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';

import { agentVerification, type RequestLike } from '../src/express.ts';
import { requireVerified } from '../src/policies.ts';
import { L1_CLIENT, RESULTS, REVOKED_CLIENT, StubVerifier } from './stub.ts';

const servers: { close: () => void }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

async function serve(configure: (app: express.Express) => void): Promise<string> {
  const app = express();
  configure(app);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      resolve(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}`);
    });
    servers.push(server);
  });
}

type Req = express.Request & RequestLike;

describe('Express adapter', () => {
  it('attaches req.agentVerification and continues', async () => {
    const verifier = new StubVerifier(RESULTS);
    const base = await serve((app) => {
      app.use(agentVerification<Req>({ verifier }));
      app.get('/mcp', (req: Req, res) => res.json(req.agentVerification));
    });

    const response = await fetch(`${base}/mcp?client_id=${encodeURIComponent(L1_CLIENT)}`);

    expect(await response.json()).toMatchObject({ verified: true, level: 'L1' });
    expect(verifier.refreshes).toBe(1);
  });

  it('denies with a 403 problem when the policy fails', async () => {
    const verifier = new StubVerifier(RESULTS);
    const base = await serve((app) => {
      app.use(agentVerification<Req>({ verifier, policy: requireVerified }));
      app.get('/mcp', (_req, res) => res.send('ok'));
    });

    const response = await fetch(`${base}/mcp?client_id=${encodeURIComponent(REVOKED_CLIENT)}`);
    const missing = await fetch(`${base}/mcp`);

    expect(response.status).toBe(403);
    expect(response.headers.get('content-type')).toBe('application/problem+json');
    expect(await response.json()).toMatchObject({ reason: 'revoked' });
    expect(missing.status).toBe(403);
    expect(verifier.calls).toHaveLength(1);
  });

  it('supports a custom client id source and denial handler', async () => {
    const verifier = new StubVerifier(RESULTS);
    const base = await serve((app) => {
      app.use(
        agentVerification<Req>({
          verifier,
          clientId: (req) => req.get('x-client-id'),
          policy: requireVerified,
          onDenied: (_req, res, result) => {
            res.status(401).end(`nope: ${result.reason}`);
          },
        }),
      );
      app.get('/mcp', (_req, res) => res.send('ok'));
    });

    const ok = await fetch(`${base}/mcp`, { headers: { 'x-client-id': L1_CLIENT } });
    const denied = await fetch(`${base}/mcp`, {
      headers: { 'x-client-id': 'https://x.example/c.json' },
    });

    expect(await ok.text()).toBe('ok');
    expect(denied.status).toBe(401);
    expect(await denied.text()).toBe('nope: not_found');
  });

  it('passes errors from caller callbacks to Express error handling', async () => {
    const verifier = new StubVerifier(RESULTS);
    const base = await serve((app) => {
      app.use(
        agentVerification<Req>({
          verifier,
          policy: () => {
            throw new Error('policy bug');
          },
        }),
      );
      app.get('/mcp', (_req, res) => res.send('ok'));
      app.use(
        (
          error: Error,
          _req: express.Request,
          res: express.Response,
          _next: express.NextFunction,
        ) => {
          res.status(500).send(`handled: ${error.message}`);
        },
      );
    });

    const response = await fetch(`${base}/mcp?client_id=${encodeURIComponent(L1_CLIENT)}`);

    expect(await response.text()).toBe('handled: policy bug');
  });

  it('ignores non-string client_id query values', async () => {
    const verifier = new StubVerifier(RESULTS);
    const base = await serve((app) => {
      app.use(agentVerification<Req>({ verifier }));
      app.get('/mcp', (req: Req, res) => res.json(req.agentVerification));
    });

    const response = await fetch(`${base}/mcp?client_id=a&client_id=b`);

    expect(await response.json()).toEqual({ verified: false, reason: 'not_found' });
    expect(verifier.calls).toHaveLength(0);
  });
});
