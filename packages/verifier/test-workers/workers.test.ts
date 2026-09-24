/// <reference types="@cloudflare/vitest-plugin/types" />
import { describe, expect, it } from 'vitest';

import cert from '../../spec/test-vectors/signed/feed-key.cert.jws?raw';
import tampered from '../../spec/test-vectors/signed/feed-tampered.jws?raw';
import feed from '../../spec/test-vectors/signed/feed-valid.jws?raw';
import jwks from '../../spec/test-vectors/signed/jwks.json?raw';
import root from '../../spec/test-vectors/signed/root.public.json?raw';
import { createVerifier, type RootPublicJwk } from '../src/index.ts';

const FEED_URL = 'https://feed.registry.example/feed/v1/agents.jws';

function fakeFetch(feedBody: string): typeof fetch {
  return (input) => {
    const url = input instanceof Request ? input.url : input.toString();
    const body = url === FEED_URL ? feedBody : url.endsWith('/.well-known/jwks.json') ? jwks : null;
    return Promise.resolve(
      body === null ? new Response('nope', { status: 404 }) : new Response(body),
    );
  };
}

describe('verifier in the Workers runtime', () => {
  it('verifies the signed feed with Web Crypto Ed25519 inside workerd', async () => {
    expect(cert.length).toBeGreaterThan(0);
    const verifier = createVerifier({
      feedUrl: FEED_URL,
      rootPublicJwk: JSON.parse(root) as RootPublicJwk,
      fetch: fakeFetch(feed.trim()),
      now: () => Date.parse('2026-06-01T00:10:00Z'),
    });

    const result = await verifier.check({
      clientIdUrl: 'https://ai.acme.example/oauth/client.json',
    });

    expect(result).toMatchObject({ verified: true, level: 'L1', org: { displayName: 'Acme Inc' } });
  });

  it('rejects a tampered feed and fails open', async () => {
    const verifier = createVerifier({
      feedUrl: FEED_URL,
      rootPublicJwk: JSON.parse(root) as RootPublicJwk,
      fetch: fakeFetch(tampered.trim()),
      now: () => Date.parse('2026-06-01T00:10:00Z'),
    });

    expect(await verifier.check({ clientIdUrl: 'https://delta.example/client.json' })).toEqual({
      verified: false,
      reason: 'feed_invalid',
    });
  });
});
