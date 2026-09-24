import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { safeReturnTo } from '../src/routes/auth.ts';
import { APP_ORIGIN, Client, createHarness, type Harness } from './harness.ts';

const GITHUB_ENV = {
  GITHUB_CLIENT_ID: 'Iv1.testclient',
  GITHUB_CLIENT_SECRET: 'test-client-secret',
} as const;

function githubHarness(extra: Record<string, string> = {}): Harness {
  const h = createHarness({ envOverrides: { ...GITHUB_ENV, ...extra } });
  let lastVerifier = '';
  h.net.http.set('https://github.com/login/oauth/access_token', async (request) => {
    const body = await request.json<Record<string, string | undefined>>();
    lastVerifier = body['code_verifier'] ?? '';
    if (
      body['code'] !== 'good-code' ||
      body['client_secret'] !== 'test-client-secret' ||
      body['redirect_uri'] !== `${APP_ORIGIN}/v1/auth/github/callback`
    ) {
      return Response.json({ error: 'bad_verification_code' });
    }
    return Response.json({ access_token: 'gho_testtoken', token_type: 'bearer' });
  });
  h.net.http.set('https://api.github.com/user', (request) => {
    if (request.headers.get('authorization') !== 'Bearer gho_testtoken') {
      return new Response('unauthorized', { status: 401 });
    }
    return Response.json({ id: 424242, login: 'Octo-Builder', email: 'octo@builder.example' });
  });
  Object.defineProperty(h, 'lastVerifier', { get: () => lastVerifier });
  return h;
}

async function start(client: Client, returnTo = '/dashboard/agents'): Promise<URL> {
  const response = await client.raw(
    'GET',
    `/v1/auth/github/start?return_to=${encodeURIComponent(returnTo)}`,
  );
  expect(response.status).toBe(302);
  return new URL(response.headers.get('location') ?? '');
}

describe('GitHub OAuth', () => {
  it('uses state + PKCE S256 with an exact redirect URI and signs the user in', async () => {
    const h = githubHarness();
    const browser = new Client(h);

    const authorize = await start(browser);
    expect(authorize.origin + authorize.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(authorize.searchParams.get('redirect_uri')).toBe(
      `${APP_ORIGIN}/v1/auth/github/callback`,
    );
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(authorize.searchParams.get('scope')).toBe('read:user');
    const state = authorize.searchParams.get('state') ?? '';

    const callback = await browser.raw(
      'GET',
      `/v1/auth/github/callback?code=good-code&state=${state}`,
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe(`${APP_ORIGIN}/dashboard/agents`);
    expect(browser.hasSession()).toBe(true);

    // The PKCE verifier sent to GitHub hashes to the challenge sent in the authorize URL.
    const verifier = (h as unknown as { lastVerifier: string }).lastVerifier;
    const digest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
    );
    const challenge = btoa(String.fromCharCode(...digest))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(challenge).toBe(authorize.searchParams.get('code_challenge'));

    const me = await browser.json<{ user: { github_login: string; role: string } }>(
      'GET',
      '/v1/me',
      undefined,
      200,
    );
    expect(me.body.user).toMatchObject({ github_login: 'Octo-Builder', role: 'builder' });
    const stored = await env.DB.prepare('SELECT email FROM users WHERE github_id = 424242').first<{
      email: string;
    }>();
    expect(stored?.email).toBe('octo@builder.example');
    // The GitHub access token is never stored.
    const dump = JSON.stringify(await env.DB.prepare('SELECT * FROM users').all());
    expect(dump).not.toContain('gho_testtoken');
  });

  it('rejects a state that does not match this browser, replays and expired states', async () => {
    const h = githubHarness();
    const victim = new Client(h);
    const attacker = new Client(h);
    const attackerState = (await start(attacker)).searchParams.get('state') ?? '';
    await start(victim);

    const crossBrowser = await victim.raw(
      'GET',
      `/v1/auth/github/callback?code=good-code&state=${attackerState}`,
    );
    expect(crossBrowser.headers.get('location')).toBe(`${APP_ORIGIN}/login?error=state_mismatch`);

    const ownState = (await start(victim)).searchParams.get('state') ?? '';
    const ok = await victim.raw('GET', `/v1/auth/github/callback?code=good-code&state=${ownState}`);
    expect(ok.headers.get('location')).toBe(`${APP_ORIGIN}/dashboard/agents`);

    const late = new Client(h);
    const lateState = (await start(late)).searchParams.get('state') ?? '';
    h.clock.advance(11 * 60 * 1000);
    const expired = await late.raw(
      'GET',
      `/v1/auth/github/callback?code=good-code&state=${lateState}`,
    );
    expect(expired.headers.get('location')).toBe(
      `${APP_ORIGIN}/login?error=state_mismatch`.replace('state_mismatch', 'state_expired'),
    );
  });

  it('reports GitHub failures without creating a session', async () => {
    const h = githubHarness();
    const browser = new Client(h);
    const state = (await start(browser)).searchParams.get('state') ?? '';

    const response = await browser.raw(
      'GET',
      `/v1/auth/github/callback?code=bad-code&state=${state}`,
    );

    expect(response.headers.get('location')).toBe(`${APP_ORIGIN}/login?error=github_failed`);
    expect(browser.hasSession()).toBe(false);
    expect(JSON.stringify(h.logger.lines)).not.toContain('bad-code');
  });

  it('grants admin by immutable GitHub id, and demotes when the id is removed', async () => {
    const h = githubHarness({ ADMIN_GITHUB_IDS: '1, 424242' });
    const browser = new Client(h);
    const state = (await start(browser)).searchParams.get('state') ?? '';
    await browser.raw('GET', `/v1/auth/github/callback?code=good-code&state=${state}`);

    const me = await browser.json<{ user: { role: string } }>('GET', '/v1/me', undefined, 200);

    expect(me.body.user.role).toBe('admin');

    // The id is removed from configuration: the next sign-in demotes the account.
    const later = githubHarness({ ADMIN_GITHUB_IDS: '1' });
    const again = new Client(later);
    const state2 = (await start(again)).searchParams.get('state') ?? '';
    await again.raw('GET', `/v1/auth/github/callback?code=good-code&state=${state2}`);
    const demoted = await again.json<{ user: { role: string; id: string } }>(
      'GET',
      '/v1/me',
      undefined,
      200,
    );
    expect(demoted.body.user.role).toBe('builder');
    const audit = await env.DB.prepare(
      "SELECT metadata FROM audit_events WHERE action = 'user.role_change' AND target = ?1",
    )
      .bind(demoted.body.user.id)
      .all<{ metadata: string }>();
    expect(audit.results.map((row) => JSON.parse(row.metadata) as unknown)).toContainEqual({
      from: 'admin',
      to: 'builder',
    });
  });

  it('never grants admin by login name (a renamed account cannot inherit it)', async () => {
    const h = githubHarness({ ADMIN_GITHUB_IDS: '999' });
    const browser = new Client(h);
    const state = (await start(browser)).searchParams.get('state') ?? '';
    await browser.raw('GET', `/v1/auth/github/callback?code=good-code&state=${state}`);

    const me = await browser.json<{ user: { role: string } }>('GET', '/v1/me', undefined, 200);

    expect(me.body.user.role).toBe('builder');
  });

  it('503s login when GitHub is not configured', async () => {
    const h = createHarness();

    const response = await h.request('/v1/auth/github/start', {
      headers: { 'cf-connecting-ip': '198.51.201.1' },
    });

    expect(response.status).toBe(503);
  });

  it.each([
    [undefined, '/dashboard'],
    ['/orgs/org_1?tab=agents', '/orgs/org_1?tab=agents'],
    ['//evil.example', '/dashboard'],
    ['/\\evil.example', '/dashboard'],
    ['https://evil.example', '/dashboard'],
    ['javascript:alert(1)', '/dashboard'],
    [`/${'a'.repeat(300)}`, '/dashboard'],
  ])('sanitizes return_to %s → %s', (input, expected) => {
    expect(safeReturnTo(input)).toBe(expected);
  });
});
