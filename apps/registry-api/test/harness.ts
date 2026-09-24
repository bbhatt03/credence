/**
 * Test harness: builds the app with a controllable clock and a fake internet (DNS + HTTP) that is
 * served through the REAL SSRF-safe fetcher, so integration tests exercise production code paths.
 */
import { env } from 'cloudflare:workers';

import { createApp } from '../src/app.ts';
import type { AppDeps } from '../src/context.ts';
import type { Env } from '../src/env.ts';
import type { Logger, LogLevel } from '../src/lib/logger.ts';
import type { DnsRecordType, DnsResolver } from '../src/net/dns.ts';
import { createSafeFetcher } from '../src/net/safe-fetch.ts';

export const APP_ORIGIN = 'http://localhost:5173';
export const PUBLIC_IP = '93.184.215.14';

export class FakeClock {
  private current: number;

  constructor(start = '2026-06-01T12:00:00Z') {
    this.current = Date.parse(start);
  }

  now = (): Date => new Date(this.current);

  advance(ms: number): void {
    this.current += ms;
  }
}

type Handler = (request: Request) => Response | Promise<Response>;

/** A fake internet: DNS answers and HTTP handlers keyed by exact URL. */
export class FakeNet {
  readonly dns = new Map<string, string[]>();
  readonly http = new Map<string, Handler>();
  readonly requests: Request[] = [];
  dnsFailure = false;

  setTxt(name: string, values: string[]): void {
    this.dns.set(`TXT ${name.toLowerCase()}`, values);
  }

  /** Serve JSON at an https URL and make its host resolve to a public address. */
  serveJson(url: string, body: unknown, init: ResponseInit = {}): void {
    this.hostResolves(new URL(url).hostname);
    this.http.set(
      url,
      () =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
          ...init,
        }),
    );
  }

  serve(url: string, handler: Handler): void {
    this.hostResolves(new URL(url).hostname);
    this.http.set(url, handler);
  }

  hostResolves(host: string, addresses: string[] = [PUBLIC_IP]): void {
    this.dns.set(`A ${host.toLowerCase()}`, addresses);
  }

  resolver: DnsResolver = {
    resolve: (name: string, type: DnsRecordType): Promise<string[]> => {
      if (this.dnsFailure) {
        return Promise.reject(new Error('SERVFAIL'));
      }
      return Promise.resolve(this.dns.get(`${type} ${name.toLowerCase()}`) ?? []);
    },
  };

  fetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    this.requests.push(request);
    const handler = this.http.get(request.url);
    if (handler === undefined) {
      return new Response('not found', { status: 404 });
    }
    return handler(request);
  };
}

export class MemoryLogger implements Logger {
  readonly lines: { level: LogLevel; event: string; fields: Readonly<Record<string, unknown>> }[] =
    [];

  log(level: LogLevel, event: string, fields: Readonly<Record<string, unknown>> = {}): void {
    this.lines.push({ level, event, fields });
  }
}

export interface Harness {
  readonly app: ReturnType<typeof createApp>;
  readonly deps: AppDeps;
  readonly clock: FakeClock;
  readonly net: FakeNet;
  readonly logger: MemoryLogger;
  readonly env: Env;
  request(path: string, init?: RequestInit, envOverride?: Env): Promise<Response>;
}

function testRandomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function createHarness(
  options: { envOverrides?: Partial<Record<keyof Env, string>> } = {},
): Harness {
  const clock = new FakeClock();
  const net = new FakeNet();
  const logger = new MemoryLogger();
  const baseEnv = { ...env, ...(options.envOverrides ?? {}) } as Env;
  const deps: AppDeps = {
    now: clock.now,
    randomBytes: testRandomBytes,
    fetch: net.fetch,
    resolver: net.resolver,
    safeFetch: createSafeFetcher({ fetch: net.fetch, resolver: net.resolver }),
    logger,
  };
  const app = createApp({ depsFactory: () => deps });
  return {
    app,
    deps,
    clock,
    net,
    logger,
    env: baseEnv,
    request: async (path, init = {}, envOverride) =>
      app.request(path, init, envOverride ?? baseEnv),
  };
}

let clientCount = 0;

/** A browser-like client with a cookie jar, CSRF token handling and its own client IP. */
export class Client {
  private cookies = new Map<string, string>();
  csrfToken = '';
  readonly ip: string;
  private readonly harness: Harness;

  constructor(harness: Harness) {
    this.harness = harness;
    clientCount += 1;
    this.ip = `198.51.${String(Math.floor(clientCount / 250) % 250)}.${String((clientCount % 250) + 1)}`;
  }

  /** The Cookie header this client would send. */
  cookieHeader(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  private storeCookies(response: Response): void {
    for (const header of response.headers.getSetCookie()) {
      const [pair = ''] = header.split(';');
      const index = pair.indexOf('=');
      const name = pair.slice(0, index);
      const value = pair.slice(index + 1);
      if (/max-age=0/i.test(header) || value === '') {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  async raw(
    method: string,
    path: string,
    options: {
      body?: unknown;
      headers?: Record<string, string>;
      csrf?: boolean;
      rawBody?: string;
      origin?: string | null;
    } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = { 'cf-connecting-ip': this.ip, ...options.headers };
    if (this.cookies.size > 0) {
      headers['cookie'] = this.cookieHeader();
    }
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    if (method !== 'GET' && options.origin !== null) {
      headers['origin'] = options.origin ?? APP_ORIGIN;
    }
    if (method !== 'GET' && options.csrf !== false && this.csrfToken !== '') {
      headers['x-csrf-token'] = this.csrfToken;
    }
    const response = await this.harness.request(path, {
      method,
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      ...(options.rawBody === undefined ? {} : { body: options.rawBody }),
      redirect: 'manual',
    });
    this.storeCookies(response);
    return response;
  }

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- test helper: callers name the expected body shape
  async json<T = Record<string, unknown>>(
    method: string,
    path: string,
    body?: unknown,
    expectStatus?: number,
  ): Promise<{ status: number; body: T }> {
    const response = await this.raw(method, path, body === undefined ? {} : { body });
    const parsed = (await response.json()) as T;
    if (expectStatus !== undefined && response.status !== expectStatus) {
      throw new Error(
        `${method} ${path} → ${String(response.status)} (expected ${String(expectStatus)}): ${JSON.stringify(parsed)}`,
      );
    }
    return { status: response.status, body: parsed };
  }

  /** Sign in through the dev login endpoint and fetch the CSRF token. */
  async login(githubLogin: string, admin = false): Promise<{ id: string }> {
    const response = await this.raw('POST', '/v1/dev/login', {
      body: { github_login: githubLogin, admin },
    });
    if (response.status !== 200) {
      throw new Error(`dev login failed: ${String(response.status)} ${await response.text()}`);
    }
    const me = await this.json<{ user: { id: string }; csrf_token: string }>(
      'GET',
      '/v1/me',
      undefined,
      200,
    );
    this.csrfToken = me.body.csrf_token;
    return me.body.user;
  }

  hasSession(): boolean {
    return [...this.cookies.keys()].some((name) => name.endsWith('ar_session'));
  }
}

export function cimdDocument(
  url: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    client_id: url,
    client_name: 'Acme Assistant',
    redirect_uris: ['http://127.0.0.1:3000/callback', 'https://ai.acme.example/cb'],
    grant_types: ['authorization_code'],
    token_endpoint_auth_method: 'none',
    ...overrides,
  };
}

export interface OrgFixture {
  readonly orgId: string;
  readonly agentId: string;
  readonly cimdUrl: string;
}

/**
 * Owner creates an organization on `domain`, verifies it via DNS TXT, and registers one agent.
 */
export async function createVerifiedOrgWithAgent(
  harness: Harness,
  owner: Client,
  domain = 'acme.example',
): Promise<OrgFixture> {
  const org = await owner.json<{ id: string }>(
    'POST',
    '/v1/orgs',
    { display_name: `Org ${domain}`, primary_domain: domain },
    201,
  );
  const orgId = org.body.id;
  const challenge = await owner.json<{
    verification: { id: string };
    instructions: { record_name: string; value: string };
  }>('POST', `/v1/orgs/${orgId}/domain-verifications`, { domain, method: 'dns_txt' }, 201);
  harness.net.setTxt(challenge.body.instructions.record_name, [challenge.body.instructions.value]);
  await owner.json(
    'POST',
    `/v1/orgs/${orgId}/domain-verifications/${challenge.body.verification.id}/check`,
    undefined,
    200,
  );
  const cimdUrl = `https://ai.${domain}/oauth/client.json`;
  harness.net.serveJson(cimdUrl, cimdDocument(cimdUrl));
  const agent = await owner.json<{ id: string }>(
    'POST',
    `/v1/orgs/${orgId}/agents`,
    { name: 'Acme Assistant', cimd_url: cimdUrl },
    201,
  );
  return { orgId, agentId: agent.body.id, cimdUrl };
}
