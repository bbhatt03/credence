import { describe, expect, it } from 'vitest';

import { createHarness } from './harness.ts';

describe('smoke', () => {
  it('serves health and OpenAPI', async () => {
    const h = createHarness();

    const health = await h.request('/v1/health');
    const openapi = await h.request('/v1/openapi.json');

    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, environment: 'test' });
    expect(openapi.status).toBe(200);
    const doc = await openapi.json<{ openapi: string; paths: Record<string, unknown> }>();
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths).length).toBeGreaterThan(20);

    const info = await (
      await h.request('/v1/registry-info')
    ).json<{ root_public_jwk: { x: string } | null; feed: { jws: string } }>();
    expect(info.root_public_jwk?.x).toBe('11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo');
    expect(info.feed.jws).toBe('/feed/v1/agents.jws');
  });
});
