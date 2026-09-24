/** Serve the committed signed vectors through a fake fetch. Node-only (reads files). */
import { readFileSync } from 'node:fs';

export const FEED_URL = 'https://feed.registry.example/feed/v1/agents.jws';
export const JWKS_URL = 'https://feed.registry.example/.well-known/jwks.json';
export const JUNE = Date.parse('2026-06-01T00:10:00Z');

export function vector(name: string): string {
  return readFileSync(
    new URL(`../../spec/test-vectors/signed/${name}`, import.meta.url),
    'utf8',
  ).trim();
}

export const ROOT = JSON.parse(vector('root.public.json')) as {
  kty: 'OKP';
  crv: 'Ed25519';
  x: string;
};
export const ATTACKER_ROOT = JSON.parse(vector('attacker.public.json')) as {
  kty: 'OKP';
  crv: 'Ed25519';
  x: string;
};

export interface Served {
  body?: string;
  status?: number;
  etag?: string;
  headers?: Record<string, string>;
}

/** A controllable feed server. */
export class FakeRegistry {
  feed: Served = { body: vector('feed-valid.jws'), etag: '"feed-42"' };
  jwks: Served = { body: vector('jwks.json'), etag: '"jwks-1"' };
  requests: { url: string; ifNoneMatch: string | null }[] = [];
  down = false;
  hang = false;

  fetch: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    const headers = new Headers(init?.headers);
    this.requests.push({ url, ifNoneMatch: headers.get('if-none-match') });
    if (this.hang) {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'TimeoutError'));
        });
      });
    }
    if (this.down) {
      return Promise.reject(new TypeError('network down'));
    }
    const served =
      url === FEED_URL ? this.feed : url === JWKS_URL ? this.jwks : { status: 404, body: 'nope' };
    if (served.etag !== undefined && headers.get('if-none-match') === served.etag) {
      return Promise.resolve(new Response(null, { status: 304, headers: { etag: served.etag } }));
    }
    return Promise.resolve(
      new Response(served.body ?? '', {
        status: served.status ?? 200,
        headers: { ...(served.etag === undefined ? {} : { etag: served.etag }), ...served.headers },
      }),
    );
  };

  count(url: string): number {
    return this.requests.filter((request) => request.url === url).length;
  }
}

export class Clock {
  value: number;

  constructor(value = JUNE) {
    this.value = value;
  }

  now = (): number => this.value;
  advance(ms: number): void {
    this.value += ms;
  }
}
