/**
 * M3 acceptance: register → feed updates → signature verifies against the pinned root;
 * revocation appears in the next feed; the transparency log verifies against a signed checkpoint.
 */
import {
  certifyFeedKey,
  generateEd25519KeyPair,
  parsePublicJwk,
  sha256Hex,
  verifyChain,
  verifyCheckpoint,
  verifyFeed,
  verifyFeedKeyCertification,
  type ChainRecord,
} from '@agent-registry/crypto';
import { parseFeedJwks, parseFeedStatus, type FeedPayload } from '@agent-registry/spec';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { parseConfig, type Config } from '../src/config.ts';
import { CRON_DAILY, CRON_FEED, runScheduled } from '../src/cron.ts';
import { DAY_MS } from '../src/lib/time.ts';
import { createCheckpoint, needsPublish, publishFeed } from '../src/services/feed.ts';
import testKeysJson from '../../../packages/spec/test-vectors/signed/test-keys.json' with { type: 'json' };
import revocationVector from '../../../packages/spec/test-vectors/signed/key-revocations-feed.jws?raw';
import {
  cimdDocument,
  Client,
  createHarness,
  createVerifiedOrgWithAgent,
  type Harness,
} from './harness.ts';

// Same published RFC test keys the bindings use (vitest.config.ts).
const TEST_KEYS = testKeysJson as unknown as {
  root: { kty: 'OKP'; crv: 'Ed25519'; d: string; x: string };
};
const REVOCATION_VECTOR = revocationVector.trim();
const PINNED_ROOT = { kty: 'OKP', crv: 'Ed25519', x: TEST_KEYS.root.x } as const;

function configOf(h: Harness): Config {
  const parsed = parseConfig(h.env);
  if (!parsed.ok) {
    throw new Error(parsed.error.join('; '));
  }
  return parsed.value;
}

/** Fetch feed + JWKS through the Worker and verify them exactly as a relying party would. */
async function fetchVerifiedFeed(h: Harness): Promise<FeedPayload> {
  const jws = await (await h.request('/feed/v1/agents.jws')).text();
  const jwks = parseFeedJwks(await (await h.request('/.well-known/jwks.json')).json());
  if (!jwks.ok) {
    throw new Error('invalid JWKS');
  }
  const kid = JSON.parse(atob(jws.split('.')[0]?.replace(/-/g, '+').replace(/_/g, '/') ?? '')) as {
    kid: string;
  };
  const certification = jwks.value.certifications[kid.kid];
  if (certification === undefined) {
    throw new Error('feed key not in JWKS');
  }
  const cert = await verifyFeedKeyCertification(certification, {
    rootPublicJwk: PINNED_ROOT,
    now: h.clock.now(),
  });
  return verifyFeed(jws, cert.jwk);
}

async function publishNow(h: Harness, force = false) {
  return publishFeed(h.env, configOf(h), h.deps, { force });
}

describe('signed trust feed', () => {
  it('publishes a root-verifiable feed that reflects registrations and revocations', async () => {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login('feed-owner');
    const { agentId, cimdUrl } = await createVerifiedOrgWithAgent(h, owner, 'feed.example');

    const first = await fetchVerifiedFeed(h);
    const entry = first.agents.find((agent) => agent.agent_id === agentId);
    expect(entry).toMatchObject({
      cimd_url: cimdUrl,
      issuer_url: null,
      level: 'L0',
      status: 'active',
      org: { domain: 'feed.example' },
    });
    expect(Date.parse(first.expires_at) - Date.parse(first.issued_at)).toBe(86_400_000);
    expect(first.log_checkpoint?.seq).toBeGreaterThan(0);

    // status.json points at exactly this JWS.
    const status = parseFeedStatus(await (await h.request('/feed/v1/status.json')).json());
    const jws = await (await h.request('/feed/v1/agents.jws')).text();
    expect(status.ok && status.value.serial).toBe(first.serial);
    expect(status.ok && status.value.jws_sha256).toBe(await sha256Hex(jws));

    // Revocation shows up in the next feed with a higher serial.
    h.clock.advance(1000);
    await owner.json(
      'POST',
      '/v1/revocations',
      { subject_type: 'agent', subject_id: agentId, reason_code: 'key_compromise' },
      200,
    );
    const second = await fetchVerifiedFeed(h);
    expect(second.serial).toBeGreaterThan(first.serial);
    expect(second.agents.find((agent) => agent.agent_id === agentId)?.status).toBe('revoked');

    // Revoked entries are retained for 30 days, then dropped.
    h.clock.advance(29 * DAY_MS);
    await publishNow(h, true);
    expect((await fetchVerifiedFeed(h)).agents.some((agent) => agent.agent_id === agentId)).toBe(
      true,
    );
    h.clock.advance(2 * DAY_MS);
    await publishNow(h, true);
    expect((await fetchVerifiedFeed(h)).agents.some((agent) => agent.agent_id === agentId)).toBe(
      false,
    );
  });

  it('serves feed objects with caching, ETags, 304s and CORS', async () => {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login('cache-owner');
    await createVerifiedOrgWithAgent(h, owner, 'cache.example');

    const jws = await h.request('/feed/v1/agents.jws');
    const etag = jws.headers.get('etag') ?? '';
    const again = await h.request('/feed/v1/agents.jws', { headers: { 'if-none-match': etag } });
    const json = await h.request('/feed/v1/agents.json');
    const jwks = await h.request('/.well-known/jwks.json');
    const status = await h.request('/feed/v1/status.json');

    expect(jws.headers.get('content-type')).toBe('application/jose');
    expect(jws.headers.get('cache-control')).toBe('public, max-age=60, stale-if-error=86400');
    expect(jws.headers.get('access-control-allow-origin')).toBe('*');
    expect(jws.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(etag).not.toBe('');
    expect(again.status).toBe(304);
    expect(json.headers.get('content-type')).toBe('application/json');
    expect(jwks.headers.get('content-type')).toBe('application/jwk-set+json');
    expect(jwks.headers.get('cache-control')).toBe('public, max-age=300');
    expect(status.headers.get('cache-control')).toBe('public, max-age=30');
  });

  it('reflects organization suspension and L1 promotion', async () => {
    const h = createHarness();
    const owner = new Client(h);
    const admin = new Client(h);
    await owner.login('lvl-owner');
    await admin.login('lvl-admin', true);
    const { orgId, agentId } = await createVerifiedOrgWithAgent(h, owner, 'levels.example');

    const cv = await owner.json<{ id: string }>(
      'POST',
      `/v1/orgs/${orgId}/company-verifications`,
      { legal_name: 'Levels Ltd', country: 'GB', abuse_contact_email: 'abuse@levels.example' },
      201,
    );
    h.clock.advance(1000);
    await admin.json(
      'POST',
      `/v1/admin/company-verifications/${cv.body.id}/decision`,
      { decision: 'approve' },
      200,
    );
    expect((await fetchVerifiedFeed(h)).agents.find((a) => a.agent_id === agentId)).toMatchObject({
      level: 'L1',
      status: 'active',
      org: { country: 'GB' },
    });

    h.clock.advance(1000);
    await admin.json(
      'POST',
      `/v1/admin/orgs/${orgId}/status`,
      { status: 'suspended', reason_code: 'abuse' },
      200,
    );
    expect((await fetchVerifiedFeed(h)).agents.find((a) => a.agent_id === agentId)?.status).toBe(
      'suspended',
    );
  });

  it('does not publish without a usable key, and never with an expired or revoked one', async () => {
    const noKey = createHarness({
      envOverrides: { FEED_SIGNING_KEY: '', FEED_KEY_CERTIFICATION: '' },
    });
    expect(await publishNow(noKey, true)).toEqual({ published: false, reason: 'no_key' });

    const expired = createHarness();
    expired.clock.advance(365 * DAY_MS);
    expect(await publishNow(expired, true)).toEqual({ published: false, reason: 'no_key' });
    expect(expired.logger.lines.some((line) => line.event === 'feed.no_usable_key')).toBe(true);

    const revoked = createHarness({ envOverrides: { KEY_REVOCATIONS: REVOCATION_VECTOR } });
    expect(await publishNow(revoked, true)).toEqual({ published: false, reason: 'no_key' });
  });

  it('admits one publisher at a time and keeps changes pending while the lease is held', async () => {
    const h = createHarness();
    await publishNow(h, true);
    await env.DB.prepare(
      "UPDATE feed_state SET publishing_until = '2099-01-01T00:00:00Z', dirty = 1, change_counter = change_counter + 1 WHERE id = 1",
    ).run();

    expect(await publishNow(h)).toEqual({ published: false, reason: 'lease_held' });
    const state = await env.DB.prepare('SELECT dirty FROM feed_state WHERE id = 1').first<{
      dirty: number;
    }>();
    expect(state?.dirty).toBe(1);
    await env.DB.prepare(
      "UPDATE feed_state SET publishing_until = '1970-01-01T00:00:00Z' WHERE id = 1",
    ).run();
    expect(await publishNow(h)).toMatchObject({ published: true });
    expect(await publishNow(h)).toEqual({ published: false, reason: 'clean' });
  });

  it('decides when a republish is due', () => {
    const now = new Date('2026-06-01T12:00:00Z');
    const base = {
      serial: 1,
      dirty: 0,
      change_counter: 3,
      published_change_counter: 3,
      expires_at: '2026-06-02T11:00:00Z',
    };

    expect(needsPublish(base, now, 86400)).toBe(false);
    expect(needsPublish({ ...base, dirty: 1 }, now, 86400)).toBe(true);
    expect(needsPublish({ ...base, change_counter: 4 }, now, 86400)).toBe(true);
    expect(needsPublish({ ...base, expires_at: null }, now, 86400)).toBe(true);
    expect(needsPublish({ ...base, expires_at: '2026-06-01T17:00:00Z' }, now, 86400)).toBe(true);
  });

  it('rotates keys: logs the rotation, publishes the old key as retired, and signs with the new one', async () => {
    const h = createHarness();
    await publishNow(h, true);
    const next = await generateEd25519KeyPair();
    const nextCert = await certifyFeedKey({
      rootPrivateJwk: TEST_KEYS.root,
      feedPublicJwk: next.publicJwk,
      notBefore: new Date('2026-05-01T00:00:00Z'),
      notAfter: new Date('2026-09-01T00:00:00Z'),
    });

    // Stage 1: publish the next key alongside the active one.
    const staged = createHarness({
      envOverrides: {
        FEED_SIGNING_KEY_NEXT: JSON.stringify(next.privateJwk),
        FEED_KEY_CERTIFICATION_NEXT: nextCert,
      },
    });
    await publishFeed(staged.env, configOf(staged), staged.deps, { force: true });
    const stagedJwks = parseFeedJwks(await (await staged.request('/.well-known/jwks.json')).json());
    expect(stagedJwks.ok && stagedJwks.value.status?.[next.kid]).toBe('next');

    // Stage 2: switch the active key.
    const oldKid = stagedJwks.ok
      ? (stagedJwks.value.keys.find((key) => stagedJwks.value.status?.[key.kid] === 'active')
          ?.kid ?? '')
      : '';
    const rotated = createHarness({
      envOverrides: {
        FEED_SIGNING_KEY: JSON.stringify(next.privateJwk),
        FEED_KEY_CERTIFICATION: nextCert,
      },
    });
    await publishFeed(rotated.env, configOf(rotated), rotated.deps, { force: true });
    const jwks = parseFeedJwks(await (await rotated.request('/.well-known/jwks.json')).json());
    expect(jwks.ok && jwks.value.status).toEqual({ [next.kid]: 'active', [oldKid]: 'retired' });
    const feed = await fetchVerifiedFeed(rotated);
    expect(feed.serial).toBeGreaterThan(1);
    const rotation = await env.DB.prepare(
      "SELECT entry_json FROM log_entries WHERE entry_type = 'key_rotation' ORDER BY seq DESC LIMIT 1",
    ).first<{ entry_json: string }>();
    expect(JSON.parse(rotation?.entry_json ?? '{}')).toMatchObject({
      subject_id: next.kid,
      data: { kid: next.kid, previous_kid: oldKid },
    });
  });
});

describe('transparency-log checkpoints', () => {
  it('signs, serves and verifies checkpoints of the log head', async () => {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login('ckpt-owner');
    await createVerifiedOrgWithAgent(h, owner, 'ckpt.example');

    const seq = await createCheckpoint(h.env, configOf(h), h.deps);
    expect(seq).not.toBeNull();
    expect(await createCheckpoint(h.env, configOf(h), h.deps)).toBeNull();

    const latest = await (await h.request('/log/v1/checkpoints/latest.jws')).text();
    const numbered = await h.request(`/log/v1/checkpoints/${String(seq)}.jws`);
    expect(await numbered.text()).toBe(latest);
    expect(numbered.headers.get('cache-control')).toContain('immutable');

    const jwks = parseFeedJwks(await (await h.request('/.well-known/jwks.json')).json());
    if (!jwks.ok) throw new Error('jwks');
    const key = jwks.value.keys[0];
    const cert = await verifyFeedKeyCertification(jwks.value.certifications[key?.kid ?? ''] ?? '', {
      rootPublicJwk: parsePublicJwk(PINNED_ROOT),
    });
    const checkpoint = await verifyCheckpoint(latest, cert.jwk);
    const log = await owner.json<{
      items: (Record<string, unknown> & { prev_hash: string; entry_hash: string })[];
    }>('GET', '/v1/log/entries?limit=500', undefined, 200);
    const records: ChainRecord[] = log.body.items.map(({ prev_hash, entry_hash, ...entry }) => ({
      entry,
      prev_hash,
      entry_hash,
    }));
    await expect(
      verifyChain(records, {
        expectedHead: { seq: checkpoint.seq, root_hash: checkpoint.root_hash },
      }),
    ).resolves.toBeDefined();

    const list = await owner.json<{ items: { seq: number }[] }>(
      'GET',
      '/v1/log/checkpoints',
      undefined,
      200,
    );
    expect(list.body.items[0]?.seq).toBe(seq);
  });
});

async function agentRow(
  agentId: string,
): Promise<{ status: string; cimd_failing_since: string | null }> {
  const row = await env.DB.prepare('SELECT status, cimd_failing_since FROM agents WHERE id = ?1')
    .bind(agentId)
    .first<{ status: string; cimd_failing_since: string | null }>();
  if (row === null) throw new Error('agent missing');
  return row;
}

async function domainStatus(orgId: string): Promise<string | undefined> {
  const row = await env.DB.prepare(
    'SELECT status FROM domain_verifications WHERE org_id = ?1 ORDER BY created_at LIMIT 1',
  )
    .bind(orgId)
    .first<{ status: string }>();
  return row?.status;
}

/** D1 state persists across tests in a file; park every other row so the small cron batch picks ours. */
async function isolateRechecks(orgId: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE agents SET cimd_checked_at = '2999-01-01T00:00:00Z' WHERE org_id != ?1",
    ).bind(orgId),
    env.DB.prepare(
      "UPDATE domain_verifications SET last_checked_at = '2999-01-01T00:00:00Z' WHERE org_id != ?1",
    ).bind(orgId),
  ]);
}

describe('cron re-checks', () => {
  it('suspends after the CIMD grace period and reinstates automatically on recovery', async () => {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login('cron-owner');
    const { orgId, agentId, cimdUrl } = await createVerifiedOrgWithAgent(h, owner, 'cron.example');
    await isolateRechecks(orgId);
    const tick = () => runScheduled(CRON_FEED, h.env, h.clock.now(), h.deps);
    const agent = () => agentRow(agentId);

    h.net.http.delete(cimdUrl);
    h.clock.advance(DAY_MS + 1000);
    await tick();
    expect(await agent()).toMatchObject({
      status: 'active',
      cimd_failing_since: '2026-06-02T12:00:01Z',
    });
    for (let day = 0; day < 3; day += 1) {
      h.clock.advance(DAY_MS + 1000);
      await tick();
    }
    expect((await agent()).status).toBe('suspended');
    expect((await fetchVerifiedFeed(h)).agents.find((a) => a.agent_id === agentId)?.status).toBe(
      'suspended',
    );

    h.net.serveJson(cimdUrl, cimdDocument(cimdUrl));
    h.clock.advance(DAY_MS + 1000);
    await tick();
    expect(await agent()).toMatchObject({ status: 'active', cimd_failing_since: null });
  });

  it('never auto-reinstates an admin suspension', async () => {
    const h = createHarness();
    const owner = new Client(h);
    const admin = new Client(h);
    await owner.login('cron2-owner');
    await admin.login('cron2-admin', true);
    const { orgId, agentId } = await createVerifiedOrgWithAgent(h, owner, 'cron2.example');
    await isolateRechecks(orgId);
    await admin.json(
      'POST',
      `/v1/admin/agents/${agentId}/status`,
      { status: 'suspended', reason_code: 'abuse' },
      200,
    );

    h.clock.advance(DAY_MS + 1000);
    await runScheduled(CRON_FEED, h.env, h.clock.now(), h.deps);

    expect((await agentRow(agentId)).status).toBe('suspended');
  });

  it('lapses a domain after 7 days of failed re-verification and suspends dependent agents', async () => {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login('lapse-owner');
    const { orgId, agentId } = await createVerifiedOrgWithAgent(h, owner, 'lapse.example');
    await isolateRechecks(orgId);
    const tick = () => runScheduled(CRON_FEED, h.env, h.clock.now(), h.deps);
    const record = '_agent-registry-challenge.lapse.example';
    const published = h.net.dns.get(`TXT ${record}`) ?? [];

    h.net.setTxt(record, []);
    for (let day = 0; day < 8; day += 1) {
      h.clock.advance(DAY_MS + 1000);
      await tick();
    }
    expect(await domainStatus(orgId)).toBe('lapsed');
    expect((await agentRow(agentId)).status).toBe('suspended');

    h.net.setTxt(record, published);
    h.clock.advance(DAY_MS + 1000);
    await tick();
    expect(await domainStatus(orgId)).toBe('verified');
    expect((await agentRow(agentId)).status).toBe('active');
  });

  it('daily cron signs a checkpoint and sweeps expired rows', async () => {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login('daily-owner');
    await createVerifiedOrgWithAgent(h, owner, 'daily.example');

    h.clock.advance(8 * DAY_MS);
    await runScheduled(CRON_DAILY, h.env, h.clock.now(), h.deps);

    expect((await h.request('/log/v1/checkpoints/latest.jws')).status).toBe(200);
    const sessions = await env.DB.prepare('SELECT COUNT(*) AS n FROM sessions').first<{
      n: number;
    }>();
    expect(sessions?.n).toBe(0);
  });

  it('logs and continues when a cron step fails; ignores unknown schedules', async () => {
    const h = createHarness();
    const broken = {
      ...h.env,
      FEED_BUCKET: {
        put: () => Promise.reject(new Error('R2 down')),
        get: () => Promise.resolve(null),
      },
    } as unknown as typeof h.env;
    await env.DB.prepare('UPDATE feed_state SET dirty = 1 WHERE id = 1').run();

    await runScheduled(CRON_FEED, broken, h.clock.now(), h.deps);
    await runScheduled('0 0 * * *', h.env, h.clock.now(), h.deps);

    expect(h.logger.lines.some((line) => line.event === 'cron.step_failed')).toBe(true);
    expect(h.logger.lines.some((line) => line.event === 'cron.unknown_schedule')).toBe(true);
  });
});

describe('CDN metadata on published objects', () => {
  it('stores Cache-Control and Content-Type on every R2 object so the R2 custom domain serves them directly', async () => {
    const h = createHarness();
    await publishFeed(h.env, configOf(h), h.deps, { force: true });
    const owner = new Client(h);
    await owner.login('cdn-owner');
    await createVerifiedOrgWithAgent(h, owner, 'cdn.example');
    const seq = await createCheckpoint(h.env, configOf(h), h.deps);

    const expectations: [string, string, string][] = [
      ['feed/v1/agents.jws', 'application/jose', 'public, max-age=60, stale-if-error=86400'],
      ['feed/v1/agents.json', 'application/json', 'public, max-age=60'],
      ['feed/v1/status.json', 'application/json', 'public, max-age=30'],
      ['.well-known/jwks.json', 'application/jwk-set+json', 'public, max-age=300'],
      ['log/v1/checkpoints/latest.jws', 'application/jose', 'public, max-age=60'],
      [
        `log/v1/checkpoints/${String(seq)}.jws`,
        'application/jose',
        'public, max-age=31536000, immutable',
      ],
    ];
    for (const [key, contentType, cacheControl] of expectations) {
      const object = await env.FEED_BUCKET.head(key);
      expect(object?.httpMetadata, key).toMatchObject({ contentType, cacheControl });
    }
  });
});
