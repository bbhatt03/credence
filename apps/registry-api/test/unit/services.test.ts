import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { decodeCursor, encodeCursor, pageSize, toPage } from '../../src/lib/pagination.ts';
import { ApiError } from '../../src/lib/problem.ts';
import { enforceRateLimit, sweepRateLimits } from '../../src/lib/rate-limit.ts';
import {
  isSimulatedHost,
  putSimulatedHttp,
  putSimulatedTxt,
  simulatedFetcher,
  simulatedResolver,
} from '../../src/net/simulated.ts';
import type { SafeFetcher } from '../../src/net/safe-fetch.ts';
import { validateCimdDocument } from '../../src/services/cimd.ts';
import { challengeInstructions } from '../../src/services/domain-verification.ts';

describe('pagination', () => {
  it('round-trips cursors and clamps sizes', () => {
    expect(decodeCursor(encodeCursor('agt_x'))).toBe('agt_x');
    expect(decodeCursor(encodeCursor(5))).toBe(5);
    expect(decodeCursor(undefined)).toBeNull();
    expect(() => decodeCursor('!!')).toThrow(ApiError);
    expect(() => decodeCursor(btoa('{"x":1}'))).toThrow(ApiError);
    expect(pageSize(undefined)).toBe(25);
    expect(pageSize(0)).toBe(1);
    expect(pageSize(1000)).toBe(100);
    expect(toPage([1, 2, 3], 2, String)).toEqual({ items: [1, 2], next_cursor: encodeCursor('2') });
    expect(toPage([1], 2, String)).toEqual({ items: [1], next_cursor: null });
  });
});

describe('rate limiting', () => {
  it('counts per window and resets in the next window', async () => {
    const rule = { name: 'unit', limit: 2, windowSeconds: 60 };
    const t0 = new Date('2026-01-01T00:00:10Z');

    await enforceRateLimit(env.DB, rule, 'subject', t0);
    await enforceRateLimit(env.DB, rule, 'subject', t0);
    const error: unknown = await enforceRateLimit(env.DB, rule, 'subject', t0).catch(
      (e: unknown) => e,
    );
    await enforceRateLimit(env.DB, rule, 'other', t0);
    await enforceRateLimit(env.DB, rule, 'subject', new Date('2026-01-01T00:01:05Z'));

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).headers['retry-after']).toBe('50');
    await sweepRateLimits(env.DB, new Date('2026-01-02T00:00:00Z'));
    const left = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM rate_limits WHERE bucket LIKE 'unit:%'",
    ).first<{ n: number }>();
    expect(left?.n).toBe(0);
  });
});

describe('simulated network (development only)', () => {
  const realFetcher: SafeFetcher = () => Promise.reject(new Error('real network used'));
  const realResolver = { resolve: () => Promise.resolve(['1.1.1.1']) };
  const options = {
    maxBytes: 64,
    timeoutMs: 1000,
    acceptContentTypes: ['application/json'],
    accept: 'application/json',
  };

  it('only owns reserved .example / .test names', () => {
    expect(isSimulatedHost('acme.example')).toBe(true);
    expect(isSimulatedHost('ai.acme.test.')).toBe(true);
    expect(isSimulatedHost('example.com')).toBe(false);
    expect(isSimulatedHost('acme.examples')).toBe(false);
  });

  it('serves stored TXT and HTTP resources and delegates everything else', async () => {
    await putSimulatedTxt(env.FEED_BUCKET, '_c.acme.example', ['v1']);
    await putSimulatedHttp(
      env.FEED_BUCKET,
      'https://acme.example/c.json',
      '{"a":1}',
      'application/json',
    );
    await putSimulatedHttp(env.FEED_BUCKET, 'https://acme.example/page', '<p>', 'text/html');
    await putSimulatedHttp(
      env.FEED_BUCKET,
      'https://acme.example/big.json',
      JSON.stringify({ x: 'y'.repeat(100) }),
      'application/json',
    );
    const resolver = simulatedResolver(env.FEED_BUCKET, realResolver);
    const fetcher = simulatedFetcher(env.FEED_BUCKET, realFetcher);

    expect(await resolver.resolve('_c.acme.example', 'TXT')).toEqual(['v1']);
    expect(await resolver.resolve('none.acme.example', 'TXT')).toEqual([]);
    expect(await resolver.resolve('acme.example', 'A')).toHaveLength(1);
    expect(await resolver.resolve('acme.example', 'AAAA')).toEqual([]);
    expect(await resolver.resolve('real.com', 'A')).toEqual(['1.1.1.1']);
    expect(
      new TextDecoder().decode((await fetcher('https://acme.example/c.json', options)).body),
    ).toBe('{"a":1}');
    await expect(fetcher('https://acme.example/missing', options)).rejects.toThrow(/404/);
    await expect(fetcher('https://acme.example/page', options)).rejects.toThrow(/content type/);
    await expect(fetcher('https://acme.example/big.json', options)).rejects.toThrow(/size limit/);
    await expect(fetcher('https://real.com/x', options)).rejects.toThrow('real network used');
  });
});

describe('CIMD document validation', () => {
  const url = 'https://ai.acme.example/client.json';

  it('hashes the canonical form, so key order does not matter', async () => {
    const a = await validateCimdDocument(url, {
      client_id: url,
      client_name: ' Acme ',
      redirect_uris: ['https://acme.example/cb'],
    });
    const b = await validateCimdDocument(url, {
      redirect_uris: ['https://acme.example/cb'],
      client_name: ' Acme ',
      client_id: url,
    });

    expect(a.documentSha256).toBe(b.documentSha256);
    expect(a.clientName).toBe('Acme');
  });

  it.each([
    [{ client_id: url, client_name: 'A', redirect_uris: ['https://acme.example/cb#frag'] }],
    [{ client_id: url, client_name: 'A', redirect_uris: ['http://[::1]:8080/cb', 'not a url'] }],
    [
      {
        client_id: url,
        client_name: 'A',
        redirect_uris: ['https://x.example/' + 'a'.repeat(3000)],
      },
    ],
    [{ client_id: url, client_name: 'A', redirect_uris: [42] }],
    [
      {
        client_id: url,
        client_name: 'A',
        redirect_uris: ['https://acme.example/cb'],
        client_secret_expires_at: 0,
      },
    ],
    [{ client_id: url, client_name: 'A'.repeat(201), redirect_uris: ['https://acme.example/cb'] }],
    [{ client_id: url, client_name: 'A', redirect_uris: ['https://acme.example/cb'], jwks_uri: 7 }],
    [
      {
        client_id: url,
        client_name: 'A',
        redirect_uris: ['https://acme.example/cb'],
        extra: 'lone \ud800',
      },
    ],
    [null],
  ])('rejects %j', async (document) => {
    await expect(validateCimdDocument(url, document)).rejects.toBeInstanceOf(ApiError);
  });

  it('accepts loopback http redirect URIs and public jwks', async () => {
    await expect(
      validateCimdDocument(url, {
        client_id: url,
        client_name: 'A',
        redirect_uris: ['http://localhost:3000/cb', 'http://127.0.0.1/cb', 'http://[::1]/cb'],
        jwks: { keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'abc' }] },
        jwks_uri: 'https://acme.example/jwks.json',
      }),
    ).resolves.toBeDefined();
  });
});

describe('challenge instructions', () => {
  it('describes both methods', () => {
    expect(challengeInstructions('acme.example', 'dns_txt', 'TOKEN')).toEqual({
      method: 'dns_txt',
      record_name: '_agent-registry-challenge.acme.example',
      record_type: 'TXT',
      value: 'agent-registry-verification=TOKEN',
    });
    expect(challengeInstructions('acme.example', 'well_known', 'TOKEN')).toEqual({
      method: 'well_known',
      url: 'https://acme.example/.well-known/agent-registry-challenge.txt',
      value: 'agent-registry-verification=TOKEN',
    });
  });
});
