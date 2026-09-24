/** End to end: real verifier + committed signed vectors + Hono adapter. */
import { readFileSync } from 'node:fs';

import { createVerifier, type RootPublicJwk } from '@agent-registry/verifier';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';

import { agentVerification, type AgentVerificationVariables } from '../src/hono.ts';
import { requireLevel } from '../src/policies.ts';

const read = (name: string) =>
  readFileSync(new URL(`../../spec/test-vectors/signed/${name}`, import.meta.url), 'utf8').trim();

describe('real verifier behind the Hono adapter', () => {
  it('lets an L1 company through, blocks others, and fails open-to-policy on outages', async () => {
    let online = true;
    const verifier = createVerifier({
      feedUrl: 'https://feed.registry.example/feed/v1/agents.jws',
      rootPublicJwk: JSON.parse(read('root.public.json')) as RootPublicJwk,
      now: () => Date.parse('2026-06-01T00:10:00Z'),
      fetch: (input) => {
        if (!online) return Promise.reject(new TypeError('offline'));
        const url = input instanceof Request ? input.url : input.toString();
        return Promise.resolve(
          new Response(url.endsWith('jwks.json') ? read('jwks.json') : read('feed-valid.jws')),
        );
      },
    });
    const app = new Hono<{ Variables: AgentVerificationVariables }>();
    app.use('*', agentVerification({ verifier, policy: requireLevel('L1') }));
    app.get('/tool', (c) => c.text(`hello ${c.get('agentVerification').org?.displayName ?? ''}`));
    const call = (client: string) => app.request(`/tool?client_id=${encodeURIComponent(client)}`);

    expect(await (await call('https://ai.acme.example/oauth/client.json')).text()).toBe(
      'hello Acme Inc',
    );
    expect((await call('https://agent.beta.example/cimd.json')).status).toBe(403);
    online = false;
    // Cached feed keeps answering during the outage.
    expect((await call('https://ai.acme.example/oauth/client.json')).status).toBe(200);
  });
});
