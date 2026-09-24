import { describe, expect, it } from 'vitest';

import { createVerifier, type VerifierEvent, type VerifierOptions } from '../src/index.ts';
import {
  ATTACKER_ROOT,
  Clock,
  FakeRegistry,
  FEED_URL,
  JWKS_URL,
  ROOT,
  vector,
} from './fixtures.ts';

const ACME = 'https://ai.acme.example/oauth/client.json';
const BETA = 'https://agent.beta.example/cimd.json';
const GAMMA = 'https://bot.gamma.example/client.json';
const DELTA = 'https://delta.example/client.json';

function setup(overrides: Partial<VerifierOptions> = {}) {
  const registry = new FakeRegistry();
  const clock = new Clock();
  const events: VerifierEvent[] = [];
  const verifier = createVerifier({
    feedUrl: FEED_URL,
    rootPublicJwk: ROOT,
    fetch: registry.fetch,
    now: clock.now,
    onEvent: (event) => events.push(event),
    ...overrides,
  });
  return { registry, clock, events, verifier };
}

describe('lookups against a valid feed', () => {
  it('verifies active agents and reports level and organization', async () => {
    const { verifier } = setup();

    const result = await verifier.check({ clientIdUrl: ACME });

    expect(result).toEqual({
      verified: true,
      reason: 'ok',
      level: 'L1',
      status: 'active',
      org: { displayName: 'Acme Inc', domain: 'acme.example', country: 'US' },
      agentId: 'agt_01J0000000000000000000ACME',
      feedSerial: 42,
    });
  });

  it('distinguishes suspended, revoked and unknown clients', async () => {
    const { verifier } = setup();

    expect(await verifier.check({ clientIdUrl: GAMMA })).toMatchObject({
      verified: false,
      reason: 'suspended',
      level: 'L1',
    });
    expect(await verifier.check({ clientIdUrl: DELTA })).toMatchObject({
      verified: false,
      reason: 'revoked',
    });
    expect(await verifier.check({ clientIdUrl: 'https://unknown.example/c.json' })).toEqual({
      verified: false,
      reason: 'not_found',
      feedSerial: 42,
    });
  });

  it('normalizes the lookup URL (case, default port, trailing dot) but not the path', async () => {
    const { verifier } = setup();

    expect(
      (await verifier.check({ clientIdUrl: 'HTTPS://AI.Acme.Example:443/oauth/client.json' }))
        .verified,
    ).toBe(true);
    expect(
      (await verifier.check({ clientIdUrl: 'https://ai.acme.example./oauth/client.json' }))
        .verified,
    ).toBe(true);
    expect(
      (await verifier.check({ clientIdUrl: 'https://ai.acme.example/OAuth/client.json' })).reason,
    ).toBe('not_found');
  });

  it('looks up issuers separately from client ids', async () => {
    const { verifier } = setup();

    expect(await verifier.check({ issuerUrl: 'https://issuer.beta.example' })).toMatchObject({
      verified: true,
      level: 'L0',
    });
    expect((await verifier.check({ issuerUrl: BETA })).reason).toBe('not_found');
    expect((await verifier.check({ clientIdUrl: 'https://issuer.beta.example' })).reason).toBe(
      'not_found',
    );
  });

  it.each([
    'not a url',
    'http://ai.acme.example/oauth/client.json',
    'https://ai.acme.example/oauth/client.json#x',
    '',
    'https://u:p@ai.acme.example/oauth/client.json',
  ])('answers not_found for malformed input %j without throwing', async (input) => {
    const { verifier } = setup();

    expect((await verifier.check({ clientIdUrl: input })).reason).toBe('not_found');
  });

  it('never throws for inputs of the wrong type', async () => {
    const { verifier } = setup();

    expect((await verifier.check({ clientIdUrl: 42 as unknown as string })).reason).toBe(
      'not_found',
    );
    expect((await verifier.check(null as unknown as { clientIdUrl: string })).verified).toBe(false);
  });
});

describe('rejecting bad feeds (feed_invalid, never verified)', () => {
  it.each([
    ['a tampered payload', 'feed-tampered.jws'],
    ['a key not in the JWKS', 'feed-uncertified-key.jws'],
    ['an attacker key claiming the feed kid', 'feed-kid-spoof.jws'],
    ['the wrong typ', 'feed-wrong-typ.jws'],
    ['HS256 algorithm confusion', 'feed-hs256.jws'],
    ['an invalid schema', 'feed-invalid-schema.jws'],
    ['an expired feed', 'feed-expired.jws'],
    ['a certification instead of a feed', 'feed-key.cert.jws'],
  ])('rejects %s', async (_label, file) => {
    const { verifier, registry } = setup();
    registry.feed = { body: vector(file) };

    const result = await verifier.check({ clientIdUrl: ACME });

    expect(result).toEqual({ verified: false, reason: 'feed_invalid' });
  });

  it('rejects alg=none (not even a well-formed signed JWS)', async () => {
    const { verifier, registry } = setup();
    registry.feed = { body: vector('feed-alg-none.jws') };

    expect(await verifier.check({ clientIdUrl: ACME })).toEqual({
      verified: false,
      reason: 'feed_invalid',
    });
  });

  it('rejects everything when a different root is pinned', async () => {
    const { verifier } = setup({ rootPublicJwk: ATTACKER_ROOT });

    expect((await verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_invalid');
  });

  it('rejects JWKS whose certification is signed by someone else, or is missing, or is not JSON', async () => {
    const jwks = JSON.parse(vector('jwks.json')) as {
      keys: { kid: string }[];
      certifications: Record<string, string>;
    };
    const kid = jwks.keys[0]?.kid ?? '';
    const cases = [
      JSON.stringify({ ...jwks, certifications: { [kid]: vector('cert-by-attacker.jws') } }),
      JSON.stringify({ ...jwks, certifications: { [kid]: vector('cert-over-lifetime.jws') } }),
      JSON.stringify({ ...jwks, certifications: { [kid]: vector('cert-expired.jws') } }),
      JSON.stringify({ keys: [] }),
      '{not json',
    ];
    for (const body of cases) {
      const { verifier, registry } = setup();
      registry.jwks = { body };
      expect((await verifier.check({ clientIdUrl: ACME })).reason, body.slice(0, 40)).toBe(
        'feed_invalid',
      );
    }
  });

  it('rejects a feed once the certification has expired (clock past not_after)', async () => {
    const { verifier, clock } = setup();
    clock.value = Date.parse('2027-01-02T00:00:00Z');

    expect((await verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_invalid');
  });

  it('rejects a feed issued in the future beyond clock skew', async () => {
    const { verifier, clock } = setup();
    clock.value = Date.parse('2026-05-31T23:50:00Z');

    expect((await verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_invalid');
  });

  it('tolerates small clock skew', async () => {
    const { verifier, clock } = setup();
    clock.value = Date.parse('2026-05-31T23:57:00Z');

    expect((await verifier.check({ clientIdUrl: ACME })).verified).toBe(true);
  });

  it('refuses to be configured with a private key or a bad feed URL, without throwing', async () => {
    const withPrivate = setup({ rootPublicJwk: { ...ROOT, d: 'secret' } });
    const badUrl = setup({ feedUrl: 'not a url' });
    const wrongCurve = setup({
      rootPublicJwk: { kty: 'OKP', crv: 'Ed448' as 'Ed25519', x: ROOT.x },
    });

    expect((await withPrivate.verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_invalid');
    expect((await badUrl.verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_invalid');
    expect((await wrongCurve.verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_invalid');
  });
});

describe('rollback, equivocation and updates', () => {
  it('accepts a newer serial and drops removed agents', async () => {
    const { verifier, registry, clock } = setup({ cacheTtlMs: 1000 });
    await verifier.check({ clientIdUrl: DELTA });
    registry.feed = { body: vector('feed-serial-43.jws'), etag: '"feed-43"' };
    clock.advance(2 * 60 * 60 * 1000);

    await verifier.refresh();

    expect(verifier.state().serial).toBe(43);
    expect((await verifier.check({ clientIdUrl: DELTA })).reason).toBe('not_found');
  });

  it('rejects a lower serial and keeps answering from the newer cached feed', async () => {
    const { verifier, registry, clock, events } = setup();
    await verifier.check({ clientIdUrl: ACME });
    registry.feed = { body: vector('feed-serial-41.jws'), etag: '"feed-41"' };
    clock.advance(60_000);

    await verifier.refresh();

    expect(verifier.state()).toMatchObject({
      serial: 42,
      lastError: expect.stringContaining('rollback') as unknown,
    });
    expect(events.at(-1)).toMatchObject({ type: 'refresh_failed', reason: 'feed_invalid' });
    expect((await verifier.check({ clientIdUrl: ACME })).verified).toBe(true);
  });

  it('honours minSerial across restarts', async () => {
    const { verifier } = setup({ minSerial: 43 });

    expect((await verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_invalid');
    expect(verifier.state().lastError).toMatch(/rollback/);
  });

  it('detects equivocation: two different feeds with the same serial', async () => {
    const { verifier, registry, clock } = setup();
    await verifier.check({ clientIdUrl: ACME });
    registry.feed = { body: vector('feed-non-canonical.jws'), etag: '"other-42"' };
    clock.advance(60_000);

    await verifier.refresh();

    expect(verifier.state().lastError).toMatch(/equivocation/);
  });
});

describe('caching and refresh', () => {
  it('answers from cache and revalidates in the background with conditional GETs', async () => {
    const { verifier, registry, clock, events } = setup({ cacheTtlMs: 60_000 });
    await verifier.check({ clientIdUrl: ACME });
    await verifier.check({ clientIdUrl: ACME });
    expect(registry.count(FEED_URL)).toBe(1);

    clock.advance(61_000);
    await verifier.check({ clientIdUrl: ACME });
    await verifier.refreshIfStale();

    expect(registry.count(FEED_URL)).toBe(2);
    expect(registry.requests.filter((r) => r.url === FEED_URL).at(-1)?.ifNoneMatch).toBe(
      '"feed-42"',
    );
    expect(events.map((event) => event.type)).toEqual(['feed_updated', 'feed_unchanged']);
    expect(registry.count(JWKS_URL)).toBe(1);
  });

  it('coalesces concurrent loads into one fetch (single flight)', async () => {
    const { verifier, registry } = setup();

    const results = await Promise.all(
      Array.from({ length: 20 }, () => verifier.check({ clientIdUrl: ACME })),
    );

    expect(results.every((result) => result.verified)).toBe(true);
    expect(registry.count(FEED_URL)).toBe(1);
  });

  it('treats an identical body without ETag as unchanged', async () => {
    const { verifier, registry, clock, events } = setup();
    registry.feed = { body: vector('feed-valid.jws') };
    await verifier.refresh();
    clock.advance(61_000);

    await verifier.refresh();

    expect(events.map((event) => event.type)).toEqual(['feed_updated', 'feed_unchanged']);
  });

  it('backs off after failures instead of hammering the registry', async () => {
    const { verifier, registry, clock } = setup();
    registry.down = true;
    await verifier.check({ clientIdUrl: ACME });
    await verifier.check({ clientIdUrl: ACME });
    expect(registry.count(FEED_URL)).toBe(1);

    clock.advance(2_500);
    await verifier.check({ clientIdUrl: ACME });
    expect(registry.count(FEED_URL)).toBe(2);
  });

  it('exposes a state snapshot', async () => {
    const { verifier, clock } = setup();
    expect(verifier.state()).toEqual({
      serial: null,
      issuedAt: null,
      expiresAt: null,
      lastSuccessAt: null,
      lastError: null,
      agents: 0,
    });

    await verifier.refresh();

    expect(verifier.state()).toEqual({
      serial: 42,
      issuedAt: '2026-06-01T00:00:00Z',
      expiresAt: '2026-06-02T00:00:00Z',
      lastSuccessAt: clock.value,
      lastError: null,
      agents: 4,
    });
  });
});

describe('fail open', () => {
  it('answers feed_unavailable (not an exception) when the registry is unreachable', async () => {
    const { verifier, registry } = setup();
    registry.down = true;

    expect(await verifier.check({ clientIdUrl: ACME })).toEqual({
      verified: false,
      reason: 'feed_unavailable',
    });
  });

  it.each([
    ['HTTP 500', { status: 500, body: 'oops' }],
    [
      'a redirect',
      { status: 302, body: '', headers: { location: 'https://evil.example/feed.jws' } },
    ],
  ])('treats %s as unavailable', async (_label, served) => {
    const { verifier, registry } = setup();
    registry.feed = served;

    expect((await verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_unavailable');
  });

  it('bounds the feed size', async () => {
    const small = setup({ maxFeedBytes: 1000 });
    const declared = setup({ maxFeedBytes: 1000 });
    declared.registry.feed = {
      body: vector('feed-valid.jws'),
      headers: { 'content-length': '999999' },
    };

    expect((await small.verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_unavailable');
    expect((await declared.verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_unavailable');
  });

  it('gives up waiting for the first load after initialLoadTimeoutMs', async () => {
    const { verifier, registry } = setup({ initialLoadTimeoutMs: 20, requestTimeoutMs: 10_000 });
    registry.hang = true;
    const started = Date.now();

    const result = await verifier.check({ clientIdUrl: ACME });

    expect(result.reason).toBe('feed_unavailable');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('keeps answering from the last good feed during an outage, until maxStale', async () => {
    const { verifier, registry, clock } = setup({ maxStaleMs: 60 * 60 * 1000 });
    await verifier.check({ clientIdUrl: ACME });
    registry.down = true;

    clock.advance(30 * 60 * 1000);
    expect((await verifier.check({ clientIdUrl: ACME })).verified).toBe(true);
    clock.advance(31 * 60 * 1000);
    expect(await verifier.check({ clientIdUrl: ACME })).toEqual({
      verified: false,
      reason: 'feed_unavailable',
      feedSerial: 42,
    });
  });

  it('stops trusting a cached feed after expiry plus grace', async () => {
    const { verifier, registry, clock } = setup({
      expiryGraceMs: 0,
      maxStaleMs: 7 * 24 * 60 * 60 * 1000,
    });
    await verifier.check({ clientIdUrl: ACME });
    registry.down = true;
    clock.value = Date.parse('2026-06-02T00:00:01Z');

    expect((await verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_unavailable');
  });

  it('keeps working when the event handler throws', async () => {
    const { verifier } = setup({
      onEvent: () => {
        throw new Error('logger broke');
      },
    });

    expect((await verifier.check({ clientIdUrl: ACME })).verified).toBe(true);
  });
});

describe('feed-key revocation', () => {
  it('refuses a feed signed by a key the root has revoked, and remembers it', async () => {
    const jwks = JSON.parse(vector('jwks.json')) as Record<string, unknown>;
    const { verifier, registry, clock, events } = setup();
    await verifier.check({ clientIdUrl: ACME });

    // The registry publishes a new feed and a JWKS carrying the root-signed revocation of the key.
    registry.jwks = {
      body: JSON.stringify({ ...jwks, key_revocations: vector('key-revocations-feed.jws') }),
      etag: '"jwks-2"',
    };
    registry.feed = { body: vector('feed-serial-43.jws'), etag: '"feed-43"' };
    clock.advance(6 * 60 * 1000);
    await verifier.refresh();

    expect(events.some((event) => event.type === 'key_revoked')).toBe(true);
    expect((await verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_invalid');

    // Even if the revocation list disappears again, the key stays revoked.
    registry.jwks = { body: JSON.stringify(jwks), etag: '"jwks-3"' };
    clock.advance(6 * 60 * 1000);
    await verifier.refresh();
    expect((await verifier.check({ clientIdUrl: ACME })).verified).toBe(false);
  });

  it('rejects a revocation list not signed by the pinned root', async () => {
    const jwks = JSON.parse(vector('jwks.json')) as Record<string, unknown>;
    const { verifier, registry } = setup();
    registry.jwks = {
      body: JSON.stringify({ ...jwks, key_revocations: vector('feed-key.cert.jws') }),
    };

    expect((await verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_invalid');
  });
});

describe('local development', () => {
  it('allows plain http only for loopback hosts', async () => {
    const registry = new FakeRegistry();
    const local = 'http://127.0.0.1:8787/feed/v1/agents.jws';
    const localFetch: typeof fetch = (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      return registry.fetch(
        url.replace('http://127.0.0.1:8787', 'https://feed.registry.example'),
        init,
      );
    };
    const verifier = createVerifier({
      feedUrl: local,
      rootPublicJwk: ROOT,
      fetch: localFetch,
      now: new Clock().now,
    });

    expect((await verifier.check({ clientIdUrl: ACME })).verified).toBe(true);
    expect(registry.count(JWKS_URL)).toBe(1);
  });
});

describe('transport security', () => {
  it.each([
    ['plain http feed URL', { feedUrl: 'http://feed.registry.example/feed/v1/agents.jws' }],
    ['plain http JWKS URL', { jwksUrl: 'http://feed.registry.example/.well-known/jwks.json' }],
    ['non-http scheme', { feedUrl: 'ftp://feed.registry.example/agents.jws' }],
  ])('refuses a %s before any request', async (_label, overrides) => {
    const { verifier, registry } = setup(overrides);

    expect((await verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_invalid');
    expect(registry.requests).toHaveLength(0);
  });
});
