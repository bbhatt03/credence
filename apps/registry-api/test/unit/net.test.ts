import { describe, expect, it } from 'vitest';

import { createDohResolver, DnsError, parseTxtData } from '../../src/net/dns.ts';
import {
  createSafeFetcher,
  SafeFetchError,
  type SafeFetchOptions,
} from '../../src/net/safe-fetch.ts';
import { FakeNet } from '../harness.ts';

const JSON_OPTIONS: SafeFetchOptions = {
  maxBytes: 100,
  timeoutMs: 1000,
  acceptContentTypes: ['application/json'],
  accept: 'application/json',
};

function dohFetch(body: unknown, status = 200): typeof fetch {
  return () =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/dns-json' },
      }),
    );
}

describe('DoH resolver', () => {
  it('returns A answers and ignores other record types (e.g. CNAME)', async () => {
    let url = '';
    const resolver = createDohResolver({
      url: 'https://doh.test/dns-query',
      fetch: (input) => {
        url = input instanceof Request ? input.url : input.toString();
        return dohFetch({
          Status: 0,
          Answer: [
            { type: 5, data: 'alias.example.' },
            { type: 1, data: '93.184.215.14' },
          ],
        })(input);
      },
    });

    expect(await resolver.resolve('ai.acme.example', 'A')).toEqual(['93.184.215.14']);
    expect(url).toBe('https://doh.test/dns-query?name=ai.acme.example&type=A');
  });

  it('joins multi-string TXT data and unescapes quotes', async () => {
    const resolver = createDohResolver({
      url: 'https://doh.test',
      fetch: dohFetch({
        Status: 0,
        Answer: [{ type: 16, data: '"agent-registry-verification=" "abc\\"def"' }],
      }),
    });

    expect(await resolver.resolve('_x.acme.example', 'TXT')).toEqual([
      'agent-registry-verification=abc"def',
    ]);
    expect(parseTxtData('unquoted')).toBe('unquoted');
  });

  it('treats NXDOMAIN as empty and other failures as errors', async () => {
    const nx = createDohResolver({ url: 'https://doh.test', fetch: dohFetch({ Status: 3 }) });
    const servfail = createDohResolver({ url: 'https://doh.test', fetch: dohFetch({ Status: 2 }) });
    const http500 = createDohResolver({ url: 'https://doh.test', fetch: dohFetch({}, 500) });
    const malformed = createDohResolver({ url: 'https://doh.test', fetch: dohFetch(['nope']) });
    const offline = createDohResolver({
      url: 'https://doh.test',
      fetch: () => Promise.reject(new TypeError('network down')),
    });

    expect(await nx.resolve('missing.example', 'A')).toEqual([]);
    await expect(servfail.resolve('x.example', 'A')).rejects.toBeInstanceOf(DnsError);
    await expect(http500.resolve('x.example', 'A')).rejects.toBeInstanceOf(DnsError);
    await expect(malformed.resolve('x.example', 'A')).rejects.toBeInstanceOf(DnsError);
    await expect(offline.resolve('x.example', 'A')).rejects.toBeInstanceOf(DnsError);
  });
});

describe('safe fetcher', () => {
  async function codeOf(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
      return 'ok';
    } catch (error) {
      return error instanceof SafeFetchError ? error.code : 'other';
    }
  }

  it.each([
    ['http://acme.example/x', 'invalid_url'],
    ['https://user@acme.example/x', 'invalid_url'],
    ['https://acme.example:8443/x', 'invalid_url'],
    ['https://127.0.0.1/x', 'invalid_url'],
    ['https://localhost/x', 'invalid_url'],
    ['not a url', 'invalid_url'],
  ])('refuses %s before any network access', async (url, code) => {
    const net = new FakeNet();
    const fetcher = createSafeFetcher({ fetch: net.fetch, resolver: net.resolver });

    expect(await codeOf(fetcher(url, JSON_OPTIONS))).toBe(code);
    expect(net.requests).toHaveLength(0);
  });

  it('streams with a hard cap even when Content-Length is absent', async () => {
    const net = new FakeNet();
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(40));
      },
    });
    net.serve(
      'https://big.example/x',
      () => new Response(stream, { headers: { 'content-type': 'application/json' } }),
    );
    const fetcher = createSafeFetcher({ fetch: net.fetch, resolver: net.resolver });

    expect(await codeOf(fetcher('https://big.example/x', JSON_OPTIONS))).toBe('too_large');
  });

  it('rejects early when Content-Length exceeds the cap', async () => {
    const net = new FakeNet();
    net.serve(
      'https://big.example/y',
      () =>
        new Response('{}', {
          headers: { 'content-type': 'application/json', 'content-length': '5000' },
        }),
    );
    const fetcher = createSafeFetcher({ fetch: net.fetch, resolver: net.resolver });

    expect(await codeOf(fetcher('https://big.example/y', JSON_OPTIONS))).toBe('too_large');
  });

  it('classifies timeouts and network errors', async () => {
    const net = new FakeNet();
    net.hostResolves('slow.example');
    const timeout = createSafeFetcher({
      fetch: () => Promise.reject(new DOMException('timed out', 'TimeoutError')),
      resolver: net.resolver,
    });
    const failure = createSafeFetcher({
      fetch: () => Promise.reject(new TypeError('connection reset')),
      resolver: net.resolver,
    });

    expect(await codeOf(timeout('https://slow.example/x', JSON_OPTIONS))).toBe('timeout');
    expect(await codeOf(failure('https://slow.example/x', JSON_OPTIONS))).toBe('network_error');
  });

  it('returns the body and normalized content type on success', async () => {
    const net = new FakeNet();
    net.serve(
      'https://ok.example/x',
      () =>
        new Response('{"a":1}', { headers: { 'content-type': 'Application/JSON; charset=utf-8' } }),
    );
    const fetcher = createSafeFetcher({ fetch: net.fetch, resolver: net.resolver });

    const result = await fetcher('https://ok.example/x', JSON_OPTIONS);

    expect(new TextDecoder().decode(result.body)).toBe('{"a":1}');
    expect(result.contentType).toBe('application/json');
    expect(net.requests[0]?.headers.get('cookie')).toBeNull();
    expect(net.requests[0]?.headers.get('authorization')).toBeNull();
  });
});
