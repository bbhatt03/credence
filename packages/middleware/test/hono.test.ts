import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';

import { agentVerification, type AgentVerificationVariables } from '../src/hono.ts';
import { requireLevel } from '../src/policies.ts';
import { L0_CLIENT, L1_CLIENT, RESULTS, REVOKED_CLIENT, StubVerifier } from './stub.ts';

interface AppEnv {
  Variables: AgentVerificationVariables & { clientId?: string };
}

function app(options: Partial<Parameters<typeof agentVerification<AppEnv>>[0]> = {}) {
  const verifier = new StubVerifier(RESULTS);
  const hono = new Hono<AppEnv>();
  hono.use('/mcp/*', agentVerification<AppEnv>({ verifier, ...options }));
  hono.get('/mcp/whoami', (c) => c.json(c.get('agentVerification')));
  return { hono, verifier };
}

describe('Hono adapter', () => {
  it('attaches the result from the client_id query parameter by default', async () => {
    const { hono, verifier } = app();

    const response = await hono.request(`/mcp/whoami?client_id=${encodeURIComponent(L1_CLIENT)}`);

    expect(await response.json()).toMatchObject({
      verified: true,
      level: 'L1',
      org: { displayName: 'Acme Inc' },
    });
    expect(verifier.calls).toEqual([{ clientIdUrl: L1_CLIENT }]);
    expect(verifier.refreshes).toBe(1);
  });

  it('uses a custom client id source and treats a missing id as not_found without calling the verifier', async () => {
    const { hono, verifier } = app({ clientId: (c) => c.req.header('x-client-id') });

    const withHeader = await hono.request('/mcp/whoami', { headers: { 'x-client-id': L0_CLIENT } });
    const without = await hono.request('/mcp/whoami');

    expect(await withHeader.json()).toMatchObject({ level: 'L0' });
    expect(await without.json()).toEqual({ verified: false, reason: 'not_found' });
    expect(verifier.calls).toHaveLength(1);
  });

  it('enforces the policy with a 403 problem response', async () => {
    const { hono } = app({ policy: requireLevel('L1') });

    const l1 = await hono.request(`/mcp/whoami?client_id=${encodeURIComponent(L1_CLIENT)}`);
    const l0 = await hono.request(`/mcp/whoami?client_id=${encodeURIComponent(L0_CLIENT)}`);
    const revoked = await hono.request(
      `/mcp/whoami?client_id=${encodeURIComponent(REVOKED_CLIENT)}`,
    );

    expect(l1.status).toBe(200);
    expect(l0.status).toBe(403);
    expect(l0.headers.get('content-type')).toBe('application/problem+json');
    expect(await revoked.json()).toMatchObject({ status: 403, reason: 'revoked' });
  });

  it('supports a custom denial response and async policies', async () => {
    const { hono } = app({
      policy: (result) => Promise.resolve(result.verified),
      onDenied: (c, result) => c.text(`denied: ${result.reason}`, 401),
    });

    const response = await hono.request('/mcp/whoami?client_id=https://unknown.example/c.json');

    expect(response.status).toBe(401);
    expect(await response.text()).toBe('denied: not_found');
  });

  it('uses waitUntil for background refresh when running on Workers', async () => {
    const { hono, verifier } = app();
    const waited: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (promise: Promise<unknown>) => waited.push(promise),
      passThroughOnException: () => undefined,
      props: {},
    };

    await hono.request(
      `/mcp/whoami?client_id=${encodeURIComponent(L1_CLIENT)}`,
      {},
      {},
      executionCtx,
    );

    expect(waited).toHaveLength(1);
    expect(verifier.refreshes).toBe(1);
  });
});
