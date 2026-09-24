import { describe, expect, it } from 'vitest';

import { DAY_MS } from '../src/lib/time.ts';
import {
  cimdDocument,
  Client,
  createHarness,
  createVerifiedOrgWithAgent,
  type Harness,
} from './harness.ts';

async function newOrg(h: Harness, owner: Client, domain: string): Promise<string> {
  const org = await owner.json<{ id: string }>(
    'POST',
    '/v1/orgs',
    { display_name: 'Org', primary_domain: domain },
    201,
  );
  return org.body.id;
}

async function challenge(
  owner: Client,
  orgId: string,
  domain: string,
  method: 'dns_txt' | 'well_known',
) {
  const created = await owner.json<{
    verification: { id: string };
    instructions: { record_name?: string; url?: string; value: string };
  }>('POST', `/v1/orgs/${orgId}/domain-verifications`, { domain, method }, 201);
  return created.body;
}

describe('domain verification', () => {
  it('verifies via the well-known file and promotes the org to L0', async () => {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login('wk-owner');
    const orgId = await newOrg(h, owner, 'wellknown.example');
    const c = await challenge(owner, orgId, 'wellknown.example', 'well_known');
    expect(c.instructions.url).toBe(
      'https://wellknown.example/.well-known/agent-registry-challenge.txt',
    );
    h.net.hostResolves('wellknown.example');

    const before = await owner.json<{ result: string }>(
      'POST',
      `/v1/orgs/${orgId}/domain-verifications/${c.verification.id}/check`,
      undefined,
      200,
    );
    expect(before.body.result).toBe('not_published');

    h.net.serve(
      c.instructions.url ?? '',
      () =>
        new Response(`# comment\n${c.instructions.value}\n`, {
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        }),
    );
    const after = await owner.json<{ result: string; verification: { status: string } }>(
      'POST',
      `/v1/orgs/${orgId}/domain-verifications/${c.verification.id}/check`,
      undefined,
      200,
    );
    expect(after.body).toMatchObject({ result: 'verified', verification: { status: 'verified' } });
    expect(
      (await owner.json<{ verification_level: string }>('GET', `/v1/orgs/${orgId}`)).body
        .verification_level,
    ).toBe('L0');
  });

  it('does not accept a different token, a lookalike prefix or a failed lookup', async () => {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login('dns-owner');
    const orgId = await newOrg(h, owner, 'dns.example');
    const c = await challenge(owner, orgId, 'dns.example', 'dns_txt');
    const check = () =>
      owner.json<{ result: string }>(
        'POST',
        `/v1/orgs/${orgId}/domain-verifications/${c.verification.id}/check`,
        undefined,
        200,
      );

    h.net.setTxt(c.instructions.record_name ?? '', [
      `agent-registry-verification=${'A'.repeat(43)}`,
      c.instructions.value.replace('agent-registry', 'agent_registry'),
    ]);
    expect((await check()).body.result).toBe('not_published');
    h.net.dnsFailure = true;
    expect((await check()).body.result).toBe('lookup_failed');
    h.net.dnsFailure = false;
    h.net.setTxt(c.instructions.record_name ?? '', ['v=spf1 -all', c.instructions.value]);
    expect((await check()).body.result).toBe('verified');
  });

  it('expires challenges after 7 days', async () => {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login('exp-owner');
    const orgId = await newOrg(h, owner, 'expire.example');
    const c = await challenge(owner, orgId, 'expire.example', 'dns_txt');
    h.net.setTxt(c.instructions.record_name ?? '', [c.instructions.value]);
    h.clock.advance(7 * DAY_MS + 1000);
    await owner.login('exp-owner');

    const response = await owner.json<{ code: string }>(
      'POST',
      `/v1/orgs/${orgId}/domain-verifications/${c.verification.id}/check`,
    );

    expect(response.status).toBe(409);
  });

  it('allows a domain to be verified by only one organization', async () => {
    const h = createHarness();
    const first = new Client(h);
    const second = new Client(h);
    await first.login('first-owner');
    await second.login('second-owner');
    await createVerifiedOrgWithAgent(h, first, 'contested.example');
    const orgId = await newOrg(h, second, 'contested.example');

    const response = await second.json<{ code: string }>(
      'POST',
      `/v1/orgs/${orgId}/domain-verifications`,
      { domain: 'contested.example', method: 'dns_txt' },
    );

    expect(response.status).toBe(409);
  });

  it('verifying a secondary domain does not grant L0; agents need L0 and a verified host', async () => {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login('secondary-owner');
    const orgId = await newOrg(h, owner, 'primary.example');
    const c = await challenge(owner, orgId, 'secondary.example', 'dns_txt');
    h.net.setTxt(c.instructions.record_name ?? '', [c.instructions.value]);
    await owner.json(
      'POST',
      `/v1/orgs/${orgId}/domain-verifications/${c.verification.id}/check`,
      undefined,
      200,
    );

    expect(
      (await owner.json<{ verification_level: string | null }>('GET', `/v1/orgs/${orgId}`)).body
        .verification_level,
    ).toBeNull();
    const url = 'https://ai.secondary.example/client.json';
    h.net.serveJson(url, cimdDocument(url));
    const register = await owner.json<{ code: string }>('POST', `/v1/orgs/${orgId}/agents`, {
      name: 'Early',
      cimd_url: url,
    });
    expect(register.status).toBe(422);
    expect(register.body.code).toBe('domain_not_verified');
  });

  it('rejects invalid domains', async () => {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login('baddomain-owner');
    for (const primary_domain of ['localhost', '127.0.0.1', 'acme.com/path']) {
      expect(
        (await owner.json('POST', '/v1/orgs', { display_name: 'X', primary_domain })).status,
      ).toBe(422);
    }
  });
});

describe('agent registration CIMD checks', () => {
  async function setup(): Promise<{ h: Harness; owner: Client; orgId: string }> {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login(`cimd-owner-${String(Math.random()).slice(2, 8)}`);
    const { orgId } = await createVerifiedOrgWithAgent(
      h,
      owner,
      `cimd${String(Math.random()).slice(2, 8)}.example`,
    );
    return { h, owner, orgId };
  }

  async function register(
    owner: Client,
    orgId: string,
    cimdUrl: string,
    extra: Record<string, unknown> = {},
  ) {
    return owner.json<{ code: string; detail: string }>('POST', `/v1/orgs/${orgId}/agents`, {
      name: 'Agent',
      cimd_url: cimdUrl,
      ...extra,
    });
  }

  it.each([
    ['client_id mismatch', (url: string) => cimdDocument(`${url}x`), /client_id_mismatch/],
    [
      'missing client_name',
      (url: string) => cimdDocument(url, { client_name: '' }),
      /client_name_invalid/,
    ],
    [
      'no redirect_uris',
      (url: string) => cimdDocument(url, { redirect_uris: [] }),
      /redirect_uris_invalid/,
    ],
    [
      'http non-loopback redirect',
      (url: string) => cimdDocument(url, { redirect_uris: ['http://evil.example/cb'] }),
      /redirect_uris_invalid/,
    ],
    [
      'client_secret present',
      (url: string) => cimdDocument(url, { client_secret: 's3cret' }),
      /client_secret_present/,
    ],
    [
      'secret auth method',
      (url: string) => cimdDocument(url, { token_endpoint_auth_method: 'client_secret_basic' }),
      /auth_method_invalid/,
    ],
    [
      'private key in jwks',
      (url: string) =>
        cimdDocument(url, { jwks: { keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'a', d: 'b' }] } }),
      /private_key_present/,
    ],
    [
      'http jwks_uri',
      (url: string) => cimdDocument(url, { jwks_uri: 'http://x.example/jwks' }),
      /jwks_uri_invalid/,
    ],
    ['array document', () => [1, 2], /not_object/],
  ])('rejects a document with %s', async (_label, makeDoc, detail) => {
    const { h, owner, orgId } = await setup();
    const domain = (await owner.json<{ primary_domain: string }>('GET', `/v1/orgs/${orgId}`)).body
      .primary_domain;
    const url = `https://ai.${domain}/bad.json`;
    h.net.serveJson(url, makeDoc(url));

    const response = await register(owner, orgId, url);

    expect(response.status).toBe(422);
    expect(response.body.code).toBe('cimd_invalid');
    expect(response.body.detail).toMatch(detail);
  });

  it.each([
    [
      'redirects',
      (url: string, h: Harness) => {
        h.net.serve(
          url,
          () =>
            new Response(null, {
              status: 302,
              headers: { location: 'https://elsewhere.example/c.json' },
            }),
        );
      },
      /redirected/,
    ],
    [
      'wrong content type',
      (url: string, h: Harness) => {
        h.net.serve(url, () => new Response('{}', { headers: { 'content-type': 'text/html' } }));
      },
      /Content-Type/,
    ],
    [
      'oversized body',
      (url: string, h: Harness) => {
        h.net.serve(
          url,
          () =>
            new Response(JSON.stringify({ pad: 'x'.repeat(6000) }), {
              headers: { 'content-type': 'application/json' },
            }),
        );
      },
      /exceeds/,
    ],
    [
      'HTTP 500',
      (url: string, h: Harness) => {
        h.net.serve(url, () => new Response('oops', { status: 500 }));
      },
      /status 500/,
    ],
    [
      'private address',
      (url: string, h: Harness) => {
        h.net.serveJson(url, cimdDocument(url));
        h.net.hostResolves(new URL(url).hostname, ['10.0.0.8']);
      },
      /private or reserved/,
    ],
    [
      'mixed public and loopback addresses',
      (url: string, h: Harness) => {
        h.net.serveJson(url, cimdDocument(url));
        h.net.hostResolves(new URL(url).hostname, ['93.184.215.14', '127.0.0.1']);
      },
      /private or reserved/,
    ],
    [
      'IPv6 link-local address',
      (url: string, h: Harness) => {
        h.net.serveJson(url, cimdDocument(url));
        h.net.hostResolves(new URL(url).hostname, []);
        h.net.dns.set(`AAAA ${new URL(url).hostname}`, ['fe80::1']);
      },
      /private or reserved/,
    ],
    [
      'no DNS records',
      (url: string, h: Harness) => {
        h.net.dns.delete(`A ${new URL(url).hostname}`);
      },
      /could not be resolved/,
    ],
    [
      'invalid JSON',
      (url: string, h: Harness) => {
        h.net.serve(
          url,
          () => new Response('{nope', { headers: { 'content-type': 'application/json' } }),
        );
      },
      /not_json/,
    ],
  ])('refuses to register when the fetch %s', async (_label, arrange, detail) => {
    const { h, owner, orgId } = await setup();
    const domain = (await owner.json<{ primary_domain: string }>('GET', `/v1/orgs/${orgId}`)).body
      .primary_domain;
    const url = `https://ai.${domain}/net.json`;
    arrange(url, h);

    const response = await register(owner, orgId, url);

    expect(response.status).toBe(422);
    expect(response.body.detail).toMatch(detail);
    const redirectTarget = h.net.requests.find((request) =>
      request.url.includes('elsewhere.example'),
    );
    expect(redirectTarget).toBeUndefined();
  });

  it('refuses URLs outside verified domains and malformed URLs before any fetch', async () => {
    const { h, owner, orgId } = await setup();
    const before = h.net.requests.length;

    const outside = await register(owner, orgId, 'https://someone-else.example/client.json');
    const port = await register(owner, orgId, 'https://ai.x.example:8443/client.json');
    const ip = await register(owner, orgId, 'https://127.0.0.1/client.json');

    expect(outside.body.detail).toMatch(/host_not_verified/);
    expect(port.body.detail).toMatch(/non_default_port/);
    expect(ip.body.detail).toMatch(/ip_literal/);
    expect(h.net.requests.length).toBe(before);
  });

  it('enforces unique CIMD and issuer URLs, and issuer host rules', async () => {
    const { h, owner, orgId } = await setup();
    const domain = (await owner.json<{ primary_domain: string }>('GET', `/v1/orgs/${orgId}`)).body
      .primary_domain;
    const existing = `https://ai.${domain}/oauth/client.json`;
    const url = `https://ai.${domain}/two.json`;
    h.net.serveJson(url, cimdDocument(url));

    expect((await register(owner, orgId, existing)).status).toBe(409);
    expect(
      (await register(owner, orgId, url, { issuer_url: 'https://issuer.other.example' })).body.code,
    ).toBe('domain_not_verified');
    expect(
      (await register(owner, orgId, url, { issuer_url: `https://issuer.${domain}?x=1` })).status,
    ).toBe(422);
    const ok = await owner.json<{ issuer_url: string }>('POST', `/v1/orgs/${orgId}/agents`, {
      name: 'Two',
      cimd_url: url,
      issuer_url: `https://issuer.${domain}`,
    });
    expect(ok.status).toBe(201);
    expect(ok.body.issuer_url).toBe(`https://issuer.${domain}`);
    const url3 = `https://ai.${domain}/three.json`;
    h.net.serveJson(url3, cimdDocument(url3));
    expect(
      (await register(owner, orgId, url3, { issuer_url: `https://issuer.${domain}` })).status,
    ).toBe(409);
  });

  it('accepts an optional public JWKS and refuses private keys', async () => {
    const { h, owner, orgId } = await setup();
    const domain = (await owner.json<{ primary_domain: string }>('GET', `/v1/orgs/${orgId}`)).body
      .primary_domain;
    const url = `https://ai.${domain}/jwks.json`;
    h.net.serveJson(url, cimdDocument(url));

    const privateKey = await register(owner, orgId, url, {
      jwks: { keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'abc', d: 'def' }] },
    });
    const publicKey = await register(owner, orgId, url, {
      jwks: { keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'abc' }] },
    });

    expect(privateKey.status).toBe(422);
    expect(publicKey.status).toBe(201);
  });
});
