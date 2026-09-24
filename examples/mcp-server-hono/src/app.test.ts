import { readFileSync } from 'node:fs';

import { createVerifier, type RootPublicJwk } from '@agent-registry/verifier';
import { describe, expect, it } from 'vitest';

import { createMcpApp } from './app.ts';

const read = (name: string) =>
  readFileSync(
    new URL(`../../../packages/spec/test-vectors/signed/${name}`, import.meta.url),
    'utf8',
  ).trim();

function demo() {
  const verifier = createVerifier({
    feedUrl: 'https://feed.registry.example/feed/v1/agents.jws',
    rootPublicJwk: JSON.parse(read('root.public.json')) as RootPublicJwk,
    now: () => Date.parse('2026-06-01T00:10:00Z'),
    fetch: (input) => {
      const url = input instanceof Request ? input.url : input.toString();
      return Promise.resolve(
        new Response(url.endsWith('jwks.json') ? read('jwks.json') : read('feed-valid.jws')),
      );
    },
  });
  const app = createMcpApp(verifier);
  return (clientId: string | null, method: string, params?: Record<string, unknown>) =>
    app.request('/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(clientId === null ? {} : { 'x-demo-client-id': clientId }),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        ...(params === undefined ? {} : { params }),
      }),
    });
}

const ACME_L1 = 'https://ai.acme.example/oauth/client.json';
const BETA_L0 = 'https://agent.beta.example/cimd.json';
const GAMMA_SUSPENDED = 'https://bot.gamma.example/client.json';

async function toolNames(response: Response): Promise<string[]> {
  const body = (await response.json()) as { result: { tools: { name: string }[] } };
  return body.result.tools.map((tool) => tool.name);
}

describe('demo MCP server', () => {
  it('shows more tools to more verified callers', async () => {
    const call = demo();

    expect(await toolNames(await call(ACME_L1, 'tools/list'))).toEqual([
      'echo',
      'search_docs',
      'export_customer_data',
    ]);
    expect(await toolNames(await call(BETA_L0, 'tools/list'))).toEqual(['echo', 'search_docs']);
    expect(await toolNames(await call('https://unknown.example/c.json', 'tools/list'))).toEqual([
      'echo',
    ]);
    expect(await toolNames(await call(null, 'tools/list'))).toEqual(['echo']);
  });

  it('enforces the level on tools/call with a JSON-RPC error', async () => {
    const call = demo();

    const allowed = (await (
      await call(ACME_L1, 'tools/call', { name: 'export_customer_data', arguments: {} })
    ).json()) as { result: { content: { text: string }[] } };
    const denied = (await (
      await call(BETA_L0, 'tools/call', { name: 'export_customer_data' })
    ).json()) as { error: { code: number; message: string } };

    expect(JSON.parse(allowed.result.content[0]?.text ?? '{}')).toEqual({
      exported: 3,
      to: 'Acme Inc',
    });
    expect(denied.error).toMatchObject({
      code: -32001,
      message: 'Tool "export_customer_data" requires a verified company (L1)',
    });
  });

  it('blocks suspended agents entirely', async () => {
    const call = demo();

    const response = await call(GAMMA_SUSPENDED, 'tools/list');

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ reason: 'suspended' });
  });

  it('handles initialize, echo, unknown methods/tools and bad requests', async () => {
    const call = demo();

    const init = (await (await call(BETA_L0, 'initialize')).json()) as {
      result: { _meta: { agentVerification: { level: string } } };
    };
    const echo = (await (
      await call(null, 'tools/call', { name: 'echo', arguments: { message: 'hi' } })
    ).json()) as { result: { content: { text: string }[] } };
    const unknownMethod = (await (await call(null, 'resources/list')).json()) as {
      error: { code: number };
    };
    const unknownTool = (await (await call(null, 'tools/call', { name: 'rm_rf' })).json()) as {
      error: { code: number };
    };

    expect(init.result._meta.agentVerification.level).toBe('L0');
    expect(echo.result.content[0]?.text).toBe('{"echoed":"hi"}');
    expect(unknownMethod.error.code).toBe(-32601);
    expect(unknownTool.error.code).toBe(-32602);
  });
});
