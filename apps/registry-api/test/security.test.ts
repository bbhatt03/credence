import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { DAY_MS, HOUR_MS } from '../src/lib/time.ts';
import {
  APP_ORIGIN,
  cimdDocument,
  Client,
  createHarness,
  createVerifiedOrgWithAgent,
} from './harness.ts';

describe('CSRF protection', () => {
  it('rejects cookie-authenticated mutations without the right origin or token', async () => {
    const h = createHarness();
    const user = new Client(h);
    await user.login('csrf-user');
    const body = { display_name: 'X', primary_domain: 'csrf.example' };

    const noOrigin = await user.raw('POST', '/v1/orgs', { body, origin: null });
    const evilOrigin = await user.raw('POST', '/v1/orgs', { body, origin: 'https://evil.example' });
    const noToken = await user.raw('POST', '/v1/orgs', { body, csrf: false });
    const badToken = await user.raw('POST', '/v1/orgs', {
      body,
      headers: { 'x-csrf-token': 'f'.repeat(64) },
      csrf: false,
    });
    const good = await user.raw('POST', '/v1/orgs', { body });

    for (const response of [noOrigin, evilOrigin, noToken, badToken]) {
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: 'csrf_failed' });
    }
    expect(good.status).toBe(201);
  });

  it('does not require a token for safe methods', async () => {
    const h = createHarness();
    const user = new Client(h);
    await user.login('csrf-reader');
    user.csrfToken = '';

    expect((await user.raw('GET', '/v1/me')).status).toBe(200);
  });
});

describe('sessions', () => {
  it('uses an HttpOnly SameSite=Lax cookie and stores only a hash', async () => {
    const h = createHarness();
    const response = await h.request('/v1/dev/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: APP_ORIGIN,
        'cf-connecting-ip': '198.51.200.1',
      },
      body: JSON.stringify({ github_login: 'cookie-user' }),
    });
    const cookie = response.headers.getSetCookie().find((value) => value.startsWith('ar_session='));
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);
    const token = cookie?.split(';')[0]?.split('=')[1] ?? '';
    const stored = await env.DB.prepare('SELECT id_hash FROM sessions').all<{ id_hash: string }>();
    expect(stored.results.some((row) => row.id_hash === token)).toBe(false);
    expect(stored.results.every((row) => /^[0-9a-f]{64}$/.test(row.id_hash))).toBe(true);
  });

  it('expires after 24 h idle and after 7 days absolute, and logout is server-side', async () => {
    const h = createHarness();
    const idle = new Client(h);
    await idle.login('idle-user');
    h.clock.advance(DAY_MS + 1000);
    expect((await idle.raw('GET', '/v1/me')).status).toBe(401);

    const active = new Client(h);
    await active.login('active-user');
    // Active every 20 h: idle expiry keeps sliding, but the 7-day (168 h) absolute limit still applies.
    for (let i = 0; i < 8; i += 1) {
      h.clock.advance(20 * HOUR_MS);
      expect((await active.raw('GET', '/v1/me')).status, `after ${String((i + 1) * 20)} h`).toBe(
        200,
      );
    }
    h.clock.advance(20 * HOUR_MS);
    expect((await active.raw('GET', '/v1/me')).status).toBe(401);

    const leaver = new Client(h);
    await leaver.login('leaver');
    const cookieBefore = await leaver.raw('POST', '/v1/auth/logout');
    expect(cookieBefore.status).toBe(200);
    expect(leaver.hasSession()).toBe(false);
  });

  it('ignores malformed session cookies', async () => {
    const h = createHarness();

    const response = await h.request('/v1/me', { headers: { cookie: 'ar_session=not-a-token' } });

    expect(response.status).toBe(401);
  });
});

describe('response hygiene', () => {
  it('sets security headers and no-store on API responses', async () => {
    const h = createHarness();

    const response = await h.request('/v1/health');

    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('permissions-policy')).toContain('camera=()');
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('strict-transport-security')).toBeNull();

    const secure = await h.app.request('https://api.example/v1/health', {}, h.env);
    expect(secure.headers.get('strict-transport-security')).toContain('max-age=63072000');
  });

  it('returns RFC 9457 problems for unknown routes and validation errors, without internals', async () => {
    const h = createHarness();
    const user = new Client(h);
    await user.login('problem-user');

    const missing = await h.request('/v1/nope');
    const invalid = await user.raw('POST', '/v1/orgs', {
      body: { display_name: '', primary_domain: 5 },
    });

    expect(missing.status).toBe(404);
    expect(missing.headers.get('content-type')).toBe('application/problem+json');
    expect(await missing.json()).toMatchObject({
      type: 'urn:agent-registry:problem:not_found',
      status: 404,
    });
    expect(invalid.status).toBe(422);
    const problem = await invalid.json<{ code: string; errors: { path: string }[] }>();
    expect(problem.code).toBe('validation_failed');
    expect(problem.errors.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(['/display_name', '/primary_domain']),
    );
    expect(JSON.stringify(problem)).not.toMatch(/at \w+ \(|\.ts:/);
  });

  it('rejects non-JSON and oversized bodies', async () => {
    const h = createHarness();
    const user = new Client(h);
    await user.login('body-user');

    const form = await user.raw('POST', '/v1/orgs', {
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': '10' },
    });
    const huge = await user.raw('POST', '/v1/orgs', {
      body: { display_name: 'x'.repeat(70 * 1024), primary_domain: 'big.example' },
    });
    const malformed = await user.raw('POST', '/v1/orgs', {
      headers: { 'content-type': 'application/json' },
      rawBody: '{"display_name": "unterminated',
    });

    expect(form.status).toBe(415);
    expect(huge.status).toBe(413);
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({
      code: 'bad_request',
      detail: 'malformed request body',
    });
  });

  it('rejects bidi-override and control characters in text fields', async () => {
    const h = createHarness();
    const user = new Client(h);
    await user.login('bidi-user');

    const bidi = await user.raw('POST', '/v1/orgs', {
      body: { display_name: 'Acme‮eviл', primary_domain: 'bidi.example' },
    });
    const control = await user.raw('POST', '/v1/orgs', {
      body: { display_name: 'Acme\u0007', primary_domain: 'bidi.example' },
    });

    expect(bidi.status).toBe(422);
    expect(control.status).toBe(422);
  });

  it('hides internal errors behind a generic 500 and logs them', async () => {
    const h = createHarness();
    const failingEnv = {
      ...h.env,
      DB: {
        prepare: () => {
          throw new Error('D1 exploded at secret.ts:42');
        },
      },
    } as unknown as typeof h.env;

    const response = await h.request('/v1/directory', {}, failingEnv);

    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain('exploded');
    expect(text).toContain('internal');
    expect(h.logger.lines.some((line) => line.event === 'request.unhandled')).toBe(true);
  });
});

describe('idempotency', () => {
  it('replays the stored response instead of repeating the side effect', async () => {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login('idem-owner');
    const { orgId } = await createVerifiedOrgWithAgent(h, owner, 'idem.example');
    const url = 'https://ai.idem.example/second.json';
    h.net.serveJson(url, cimdDocument(url));
    const fetchesBefore = h.net.requests.length;

    const first = await owner.raw('POST', `/v1/orgs/${orgId}/agents`, {
      body: { name: 'Second', cimd_url: url },
      headers: { 'idempotency-key': 'create-second-agent' },
    });
    const second = await owner.raw('POST', `/v1/orgs/${orgId}/agents`, {
      body: { name: 'Second', cimd_url: url },
      headers: { 'idempotency-key': 'create-second-agent' },
    });
    const bad = await owner.raw('POST', `/v1/orgs/${orgId}/agents`, {
      body: { name: 'Second', cimd_url: url },
      headers: { 'idempotency-key': 'x' },
    });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers.get('idempotent-replayed')).toBe('true');
    expect(await second.json()).toEqual(await first.json());
    expect(h.net.requests.length - fetchesBefore).toBe(1);
    expect(bad.status).toBe(400);
  });
});

describe('abuse reports', () => {
  it('accepts reports, rate-limits per IP and silently drops honeypot submissions', async () => {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login('abuse-owner');
    const { agentId, cimdUrl } = await createVerifiedOrgWithAgent(h, owner, 'abuse.example');
    const reporter = new Client(h);
    const report = { agent_id: agentId, category: 'spam', description: 'Floods our endpoint' };

    const byUrl = await reporter.json<{ status: string }>('POST', '/v1/abuse-reports', {
      cimd_url: cimdUrl.replace('ai.abuse.example', 'AI.Abuse.Example'),
      category: 'impersonation',
      description: 'Pretends to be us',
    });
    expect(byUrl.status).toBe(202);
    const honeypot = await reporter.json('POST', '/v1/abuse-reports', {
      ...report,
      website: 'http://spam',
    });
    expect(honeypot.status).toBe(202);
    for (let i = 0; i < 3; i += 1) {
      expect((await reporter.raw('POST', '/v1/abuse-reports', { body: report })).status).toBe(202);
    }
    const limited = await reporter.raw('POST', '/v1/abuse-reports', { body: report });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);

    const stored = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM abuse_reports WHERE agent_id = ?1',
    )
      .bind(agentId)
      .first<{ n: number }>();
    expect(stored?.n).toBe(4);
    const unknown = await new Client(h).json('POST', '/v1/abuse-reports', {
      ...report,
      agent_id: 'agt_01J00000000000000000000000',
    });
    expect(unknown.status).toBe(404);
    const neither = await new Client(h).json('POST', '/v1/abuse-reports', {
      category: 'spam',
      description: 'x',
    });
    expect(neither.status).toBe(422);
  });
});

describe('configuration safety', () => {
  it('404s dev endpoints when their flags are off', async () => {
    const h = createHarness({ envOverrides: { DEV_LOGIN_ENABLED: 'false' } });

    const login = await h.request('/v1/dev/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ github_login: 'x' }),
    });
    const sim = await h.request('/v1/dev/simulated-network/txt', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'a.example', values: [] }),
    });

    expect(login.status).toBe(404);
    expect(sim.status).toBe(404);
  });

  it('refuses to serve when production is configured with dev flags or missing secrets', async () => {
    const h = createHarness({
      envOverrides: { ENVIRONMENT: 'production', APP_ORIGIN: 'https://registry.example' },
    });

    const response = await h.request('/v1/health');

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'misconfigured' });
  });

  it('keeps directory and agent ids unguessable and 404s unknown ones', async () => {
    const h = createHarness();
    const user = new Client(h);
    await user.login('probe-user');

    expect((await user.raw('GET', '/v1/agents/agt_01J00000000000000000000000')).status).toBe(404);
    expect((await user.raw('GET', '/v1/orgs/org_01J00000000000000000000000')).status).toBe(404);
    expect((await h.request('/v1/directory/agents/agt_01J00000000000000000000000')).status).toBe(
      404,
    );
  });
});

describe('request body limits', () => {
  it('rejects oversized chunked bodies that carry no Content-Length', async () => {
    const h = createHarness();
    const user = new Client(h);
    await user.login('chunked-user');
    const chunk = new TextEncoder().encode(
      `{"display_name":"${'x'.repeat(70 * 1024)}","primary_domain":"a.example"}`,
    );
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk);
        controller.close();
      },
    });

    const response = await h.request('/v1/orgs', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'transfer-encoding': 'chunked',
        origin: APP_ORIGIN,
        'x-csrf-token': user.csrfToken,
        'cf-connecting-ip': user.ip,
        cookie: user.cookieHeader(),
      },
      body: stream,
      // @ts-expect-error -- duplex is required for streaming request bodies in fetch
      duplex: 'half',
    });

    expect(response.status).toBe(413);
  });
});
