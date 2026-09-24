/**
 * Edge cases of the verification pipeline, using statements crafted with the registry's crypto
 * package and the published RFC test keys (never real keys).
 */
import {
  base64urlEncode,
  certifyFeedKey,
  signCanonicalJson,
  signCompactJws,
  signKeyRevocations,
  toKeyedPublicJwk,
  utf8Encode,
} from '@agent-registry/crypto';
import { JWS_TYP, PURPOSE, type FeedPayload } from '@agent-registry/spec';
import { describe, expect, it } from 'vitest';

import { buildIndex } from '../src/lookup.ts';
import { createVerifier } from '../src/verifier.ts';
import { decodeHeader, InvalidFeed } from '../src/verify.ts';
import { Clock, FakeRegistry, FEED_URL, ROOT, vector } from './fixtures.ts';

interface TestJwk {
  kty: 'OKP';
  crv: 'Ed25519';
  x: string;
  d: string;
}
const KEYS = JSON.parse(vector('test-keys.json')) as {
  root: TestJwk;
  feed: TestJwk;
  attacker: TestJwk;
};
const ACME = 'https://ai.acme.example/oauth/client.json';
const VALID = JSON.parse(vector('feed-valid.payload.json')) as FeedPayload;

async function jwksWith(
  certification: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const feed = await toKeyedPublicJwk(KEYS.feed);
  return JSON.stringify({ keys: [feed], certifications: { [feed.kid]: certification }, ...extra });
}

async function run(feedJws: string, jwks: string, now = Date.parse('2026-06-01T00:10:00Z')) {
  const registry = new FakeRegistry();
  registry.feed = { body: feedJws };
  registry.jwks = { body: jwks };
  const verifier = createVerifier({
    feedUrl: FEED_URL,
    rootPublicJwk: ROOT,
    fetch: registry.fetch,
    now: new Clock(now).now,
  });
  const result = await verifier.check({ clientIdUrl: ACME });
  return { result, error: verifier.state().lastError };
}

async function rootSigned(payload: unknown, typ: string): Promise<string> {
  const root = await toKeyedPublicJwk(KEYS.root);
  return signCanonicalJson(payload, { privateJwk: KEYS.root, kid: root.kid, typ });
}

describe('decodeHeader', () => {
  it.each([
    ['non-JSON header', `${base64urlEncode(utf8Encode('nope'))}.e30.c2ln`],
    ['array header', `${base64urlEncode(utf8Encode('["EdDSA"]'))}.e30.c2ln`],
    [
      'extra header member',
      `${base64urlEncode(utf8Encode('{"alg":"EdDSA","kid":"k","typ":"agent-feed+jws","jku":"https://x"}'))}.e30.c2ln`,
    ],
    [
      'empty kid',
      `${base64urlEncode(utf8Encode('{"alg":"EdDSA","kid":"","typ":"agent-feed+jws"}'))}.e30.c2ln`,
    ],
    ['two segments', 'a.b'],
  ])('rejects %s', (_label, jws) => {
    expect(() => decodeHeader(jws, JWS_TYP.feed)).toThrow(InvalidFeed);
  });
});

describe('certification and revocation statements', () => {
  it('rejects a feed whose payload is not JSON', async () => {
    const feed = await toKeyedPublicJwk(KEYS.feed);
    const jws = await signCompactJws(utf8Encode('not json'), {
      privateJwk: KEYS.feed,
      kid: feed.kid,
      typ: JWS_TYP.feed,
    });

    const { result, error } = await run(jws, await jwksWith(vector('feed-key.cert.jws')));

    expect(result.reason).toBe('feed_invalid');
    expect(error).toMatch(/not UTF-8 JSON/);
  });

  it('rejects a root-signed certification with an invalid payload', async () => {
    const cert = await rootSigned({ purpose: 'feed-signing' }, JWS_TYP.keyCertification);

    const { error } = await run(vector('feed-valid.jws'), await jwksWith(cert));

    expect(error).toMatch(/certification payload invalid/);
  });

  it('rejects a certification whose kid is not the thumbprint of its key', async () => {
    const feed = await toKeyedPublicJwk(KEYS.feed);
    const attacker = await toKeyedPublicJwk(KEYS.attacker);
    const cert = await rootSigned(
      {
        purpose: PURPOSE.feedSigning,
        kid: feed.kid,
        jwk: { kty: 'OKP', crv: 'Ed25519', x: attacker.x },
        not_before: '2026-01-01T00:00:00Z',
        not_after: '2026-12-01T00:00:00Z',
      },
      JWS_TYP.keyCertification,
    );

    const { error } = await run(vector('feed-valid.jws'), await jwksWith(cert));

    expect(error).toMatch(/not the thumbprint/);
  });

  it('rejects a JWKS entry whose certification is for a different key', async () => {
    const attacker = await toKeyedPublicJwk(KEYS.attacker);
    const cert = await certifyFeedKey({
      rootPrivateJwk: KEYS.root,
      feedPublicJwk: attacker,
      notBefore: new Date('2026-01-01T00:00:00Z'),
      notAfter: new Date('2026-12-01T00:00:00Z'),
    });

    const { error } = await run(vector('feed-valid.jws'), await jwksWith(cert));

    expect(error).toMatch(/different key/);
  });

  it('rejects a feed issued before its key was certified', async () => {
    const feed = await toKeyedPublicJwk(KEYS.feed);
    const cert = await certifyFeedKey({
      rootPrivateJwk: KEYS.root,
      feedPublicJwk: feed,
      notBefore: new Date('2026-05-20T00:00:00Z'),
      notAfter: new Date('2026-12-01T00:00:00Z'),
    });
    const early = await signCanonicalJson(
      { ...VALID, issued_at: '2026-05-01T00:00:00Z', expires_at: '2026-06-30T00:00:00Z' },
      { privateJwk: KEYS.feed, kid: feed.kid, typ: JWS_TYP.feed },
    );

    const { error } = await run(early, await jwksWith(cert));

    expect(error).toMatch(/outside its key certification window/);
  });

  it('rejects a revocation list signed by another key or with a bad payload', async () => {
    const attackerRoot = await toKeyedPublicJwk(KEYS.attacker);
    const foreign = await signKeyRevocations({
      rootPrivateJwk: KEYS.attacker,
      revokedKids: [attackerRoot.kid],
      issuedAt: new Date('2026-06-01T00:00:00Z'),
    });
    const malformed = await rootSigned(
      { purpose: 'feed-key-revocation', revoked_kids: 'all' },
      JWS_TYP.keyRevocation,
    );

    const first = await run(
      vector('feed-valid.jws'),
      await jwksWith(vector('feed-key.cert.jws'), { key_revocations: foreign }),
    );
    const second = await run(
      vector('feed-valid.jws'),
      await jwksWith(vector('feed-key.cert.jws'), { key_revocations: malformed }),
    );

    expect(first.error).toMatch(/not signed by the pinned root/);
    expect(second.error).toMatch(/revocation list payload invalid/);
  });

  it('accepts a revocation list that revokes some other key', async () => {
    const attacker = await toKeyedPublicJwk(KEYS.attacker);
    const list = await signKeyRevocations({
      rootPrivateJwk: KEYS.root,
      revokedKids: [attacker.kid],
      issuedAt: new Date('2026-06-01T00:00:00Z'),
    });

    const { result } = await run(
      vector('feed-valid.jws'),
      await jwksWith(vector('feed-key.cert.jws'), { key_revocations: list }),
    );

    expect(result.verified).toBe(true);
  });
});

describe('transport edge cases', () => {
  it('treats non-UTF-8 bodies and empty bodies as unavailable/invalid', async () => {
    const registry = new FakeRegistry();
    const verifier = createVerifier({
      feedUrl: FEED_URL,
      rootPublicJwk: ROOT,
      now: new Clock().now,
      fetch: () => Promise.resolve(new Response(new Uint8Array([0xff, 0xfe, 0xfd]))),
    });
    const empty = createVerifier({
      feedUrl: FEED_URL,
      rootPublicJwk: ROOT,
      now: new Clock().now,
      fetch: () => Promise.resolve(new Response(null)),
    });

    expect((await verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_unavailable');
    expect((await empty.check({ clientIdUrl: ACME })).reason).toBe('feed_invalid');
    expect(registry.requests).toHaveLength(0);
  });

  it('uses the global fetch and Date.now by default', async () => {
    const verifier = createVerifier({
      feedUrl: 'https://feed.registry.invalid/feed/v1/agents.jws',
      rootPublicJwk: ROOT,
      requestTimeoutMs: 200,
      initialLoadTimeoutMs: 1000,
    });

    expect((await verifier.check({ clientIdUrl: ACME })).reason).toBe('feed_unavailable');
  });

  it('revalidates JWKS with a conditional request after its TTL', async () => {
    const registry = new FakeRegistry();
    const clock = new Clock();
    const verifier = createVerifier({
      feedUrl: FEED_URL,
      rootPublicJwk: ROOT,
      fetch: registry.fetch,
      now: clock.now,
    });
    await verifier.refresh();
    registry.feed = { body: vector('feed-serial-43.jws'), etag: '"feed-43"' };
    // Past the JWKS TTL and past serial 43's issued_at (01:00).
    clock.advance(2 * 60 * 60 * 1000);

    await verifier.refresh();

    const jwksRequests = registry.requests.filter((request) => request.url.endsWith('jwks.json'));
    expect(jwksRequests.map((request) => request.ifNoneMatch)).toEqual([null, '"jwks-1"']);
    expect(verifier.state().serial).toBe(43);
  });
});

describe('index', () => {
  it('skips unparsable URLs and keeps the most restrictive duplicate', () => {
    const agent = VALID.agents[0];
    if (agent === undefined) throw new Error('fixture');
    const index = buildIndex({
      ...VALID,
      agents: [
        { ...agent, cimd_url: 'https://bad host/x' },
        { ...agent, status: 'active' },
        { ...agent, status: 'revoked' },
        { ...agent, status: 'suspended' },
      ],
    });

    expect(index.byClientId.size).toBe(1);
    expect(index.byClientId.get(agent.cimd_url)?.status).toBe('revoked');
  });
});
