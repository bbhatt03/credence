import { verifyChain, type ChainRecord } from '@agent-registry/crypto';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { cimdDocument, Client, createHarness, createVerifiedOrgWithAgent } from './harness.ts';

async function logRecords(): Promise<ChainRecord[]> {
  const { results } = await env.DB.prepare(
    'SELECT entry_json, prev_hash, entry_hash FROM log_entries ORDER BY seq',
  ).all<{
    entry_json: string;
    prev_hash: string;
    entry_hash: string;
  }>();
  return results.map((row) => ({
    entry: JSON.parse(row.entry_json) as unknown,
    prev_hash: row.prev_hash,
    entry_hash: row.entry_hash,
  }));
}

describe('builder → admin lifecycle', () => {
  it('runs org → domain → agent → L1 approval → suspension → revocation with an intact log', async () => {
    const h = createHarness();
    const owner = new Client(h);
    const admin = new Client(h);
    await owner.login('acme-owner');
    await admin.login('registry-admin', true);

    // Org + domain + agent.
    const { orgId, agentId, cimdUrl } = await createVerifiedOrgWithAgent(h, owner);
    const org = await owner.json<{ verification_level: string; role: string }>(
      'GET',
      `/v1/orgs/${orgId}`,
      undefined,
      200,
    );
    expect(org.body).toMatchObject({ verification_level: 'L0', role: 'owner' });
    const agent = await owner.json('GET', `/v1/agents/${agentId}`, undefined, 200);
    expect(agent.body).toMatchObject({
      cimd_url: cimdUrl,
      level: 'L0',
      status: 'active',
      effective_status: 'active',
    });

    // The CIMD fetch went through the safe fetcher: no redirects followed, JSON accepted.
    const cimdRequest = h.net.requests.find((request) => request.url === cimdUrl);
    expect(cimdRequest?.redirect).toBe('manual');
    expect(cimdRequest?.headers.get('user-agent')).toMatch(/agent-registry/);

    // Public directory shows it.
    const directory = await owner.json<{ items: { agent_id: string; level: string }[] }>(
      'GET',
      '/v1/directory?q=acme',
      undefined,
      200,
    );
    expect(directory.body.items).toEqual([
      expect.objectContaining({ agent_id: agentId, level: 'L0' }),
    ]);

    // Company verification → admin approves → L1.
    const submission = await owner.json<{ id: string; status: string }>(
      'POST',
      `/v1/orgs/${orgId}/company-verifications`,
      {
        legal_name: 'Acme Inc.',
        country: 'US',
        abuse_contact_email: 'abuse@acme.example',
        registration_number: 'C123',
      },
      201,
    );
    expect(submission.body.status).toBe('pending');
    const queue = await admin.json<{ items: { id: string; org: { id: string } }[] }>(
      'GET',
      '/v1/admin/company-verifications',
      undefined,
      200,
    );
    expect(queue.body.items.map((item) => item.id)).toContain(submission.body.id);
    await admin.json(
      'POST',
      `/v1/admin/company-verifications/${submission.body.id}/decision`,
      { decision: 'approve', notes: 'registry checked' },
      200,
    );
    const promoted = await owner.json<{
      verification_level: string;
      legal_name: string;
      abuse_contact_email: string;
    }>('GET', `/v1/orgs/${orgId}`, undefined, 200);
    expect(promoted.body).toMatchObject({
      verification_level: 'L1',
      legal_name: 'Acme Inc.',
      abuse_contact_email: 'abuse@acme.example',
    });

    // Admin suspends, then reinstates, then the owner revokes.
    await admin.json(
      'POST',
      `/v1/admin/agents/${agentId}/status`,
      { status: 'suspended', reason_code: 'abuse' },
      200,
    );
    expect(
      (await owner.json<{ effective_status: string }>('GET', `/v1/agents/${agentId}`)).body
        .effective_status,
    ).toBe('suspended');
    await admin.json(
      'POST',
      `/v1/admin/agents/${agentId}/status`,
      { status: 'active', reason_code: 'other', note: 'resolved' },
      200,
    );
    await owner.json(
      'POST',
      '/v1/revocations',
      { subject_type: 'agent', subject_id: agentId, reason_code: 'key_compromise' },
      200,
    );
    const revoked = await owner.json<{ status: string; revoked_at: string | null }>(
      'GET',
      `/v1/agents/${agentId}`,
      undefined,
      200,
    );
    expect(revoked.body.status).toBe('revoked');
    expect(revoked.body.revoked_at).not.toBeNull();

    // Revocation is permanent.
    const again = await admin.json<{ code: string }>('POST', `/v1/admin/agents/${agentId}/status`, {
      status: 'active',
      reason_code: 'other',
    });
    expect(again.status).toBe(409);

    // The transparency log recorded every trust-relevant change and its chain verifies.
    const records = await logRecords();
    const types = records.map((record) => (record.entry as { type: string }).type);
    // The first feed publication activates the configured key and logs it.
    expect(types).toEqual([
      'key_rotation',
      'level_changed',
      'agent_registered',
      'level_changed',
      'status_changed',
      'status_changed',
      'revocation',
    ]);
    const head = await verifyChain(records);
    expect(head?.seq).toBe(7);
    // Log entries contain ids and codes only — never emails or legal names.
    expect(JSON.stringify(records)).not.toMatch(/abuse@acme|Acme Inc/);

    // Public log endpoint serves the same chain.
    const publicLog = await owner.json<{ items: { seq: number; entry_hash: string }[] }>(
      'GET',
      '/v1/log/entries',
      undefined,
      200,
    );
    expect(publicLog.body.items.map((item) => item.entry_hash)).toEqual(
      records.map((record) => record.entry_hash),
    );

    // Audit trail covers admin actions.
    const audit = await admin.json<{ items: { action: string }[] }>(
      'GET',
      '/v1/admin/audit-events?limit=100',
      undefined,
      200,
    );
    const actions = audit.body.items.map((item) => item.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'company.approve',
        'org.level_change',
        'agent.status_change',
        'agent.revoke',
        'auth.login',
      ]),
    );

    // Every change was published: the feed is clean and served.
    const feed = await env.DB.prepare('SELECT dirty, serial FROM feed_state WHERE id = 1').first<{
      dirty: number;
      serial: number;
    }>();
    expect(feed?.dirty).toBe(0);
    expect(feed?.serial).toBeGreaterThan(0);
    expect((await h.request('/feed/v1/agents.jws')).status).toBe(200);
  });

  it('manages members and protects the last owner', async () => {
    const h = createHarness();
    const owner = new Client(h);
    const colleague = new Client(h);
    const ownerUser = await owner.login('owner-two');
    const colleagueUser = await colleague.login('colleague');
    const org = await owner.json<{ id: string }>(
      'POST',
      '/v1/orgs',
      { display_name: 'Two Co', primary_domain: 'two.example' },
      201,
    );

    await owner.json(
      'POST',
      `/v1/orgs/${org.body.id}/members`,
      { github_login: 'colleague', role: 'member' },
      200,
    );
    const members = await colleague.json<{ items: { github_login: string; role: string }[] }>(
      'GET',
      `/v1/orgs/${org.body.id}/members`,
      undefined,
      200,
    );
    expect(members.body.items.map((m) => [m.github_login, m.role])).toEqual([
      ['owner-two', 'owner'],
      ['colleague', 'member'],
    ]);

    const demoteSelf = await owner.json('POST', `/v1/orgs/${org.body.id}/members`, {
      github_login: 'owner-two',
      role: 'member',
    });
    expect(demoteSelf.status).toBe(409);
    const removeLastOwner = await owner.json(
      'DELETE',
      `/v1/orgs/${org.body.id}/members/${ownerUser.id}`,
    );
    expect(removeLastOwner.status).toBe(409);
    await owner.json(
      'DELETE',
      `/v1/orgs/${org.body.id}/members/${colleagueUser.id}`,
      undefined,
      200,
    );
    const afterRemoval = await colleague.json('GET', `/v1/orgs/${org.body.id}`);
    expect(afterRemoval.status).toBe(404);
    const unknownUser = await owner.json('POST', `/v1/orgs/${org.body.id}/members`, {
      github_login: 'nobody-here',
      role: 'member',
    });
    expect(unknownUser.status).toBe(404);
  });

  it('rejects company verification and lets the org resubmit', async () => {
    const h = createHarness();
    const owner = new Client(h);
    const admin = new Client(h);
    await owner.login('rej-owner');
    await admin.login('rej-admin', true);
    const { orgId } = await createVerifiedOrgWithAgent(h, owner, 'reject.example');
    const payload = {
      legal_name: 'Reject LLC',
      country: 'GB',
      abuse_contact_email: 'abuse@reject.example',
    };
    const first = await owner.json<{ id: string }>(
      'POST',
      `/v1/orgs/${orgId}/company-verifications`,
      payload,
      201,
    );
    const duplicate = await owner.json('POST', `/v1/orgs/${orgId}/company-verifications`, payload);
    expect(duplicate.status).toBe(409);

    const noNotes = await admin.json(
      'POST',
      `/v1/admin/company-verifications/${first.body.id}/decision`,
      { decision: 'reject' },
    );
    expect(noNotes.status).toBe(422);
    await admin.json(
      'POST',
      `/v1/admin/company-verifications/${first.body.id}/decision`,
      { decision: 'reject', notes: 'registration number missing' },
      200,
    );
    const decidedTwice = await admin.json(
      'POST',
      `/v1/admin/company-verifications/${first.body.id}/decision`,
      { decision: 'approve' },
    );
    expect(decidedTwice.status).toBe(409);

    await owner.json(
      'POST',
      `/v1/orgs/${orgId}/company-verifications`,
      { ...payload, registration_number: '0001' },
      201,
    );
    const list = await owner.json<{ items: { status: string }[] }>(
      'GET',
      `/v1/orgs/${orgId}/company-verifications`,
      undefined,
      200,
    );
    expect(list.body.items.map((item) => item.status).sort()).toEqual(['pending', 'rejected']);
    const org = await owner.json<{ verification_level: string }>(
      'GET',
      `/v1/orgs/${orgId}`,
      undefined,
      200,
    );
    expect(org.body.verification_level).toBe('L0');
  });

  it('revoking an organization revokes all of its agents', async () => {
    const h = createHarness();
    const owner = new Client(h);
    const admin = new Client(h);
    await owner.login('orgrev-owner');
    await admin.login('orgrev-admin', true);
    const { orgId, agentId } = await createVerifiedOrgWithAgent(h, owner, 'orgrev.example');

    const byOwner = await owner.json('POST', '/v1/revocations', {
      subject_type: 'org',
      subject_id: orgId,
      reason_code: 'builder_request',
    });
    expect(byOwner.status).toBe(403);
    await admin.json(
      'POST',
      '/v1/revocations',
      { subject_type: 'org', subject_id: orgId, reason_code: 'policy_violation' },
      200,
    );

    const agent = await owner.json<{ status: string; effective_status: string }>(
      'GET',
      `/v1/agents/${agentId}`,
      undefined,
      200,
    );
    expect(agent.body).toMatchObject({ status: 'revoked', effective_status: 'revoked' });
    const register = await owner.json('POST', `/v1/orgs/${orgId}/agents`, {
      name: 'New',
      cimd_url: 'https://ai.orgrev.example/other.json',
    });
    expect(register.status).toBe(403);
  });

  it('updates and re-checks agents, tracking document changes', async () => {
    const h = createHarness();
    const owner = new Client(h);
    await owner.login('recheck-owner');
    const { agentId, cimdUrl } = await createVerifiedOrgWithAgent(h, owner, 'recheck.example');

    const patched = await owner.json<{ name: string; description: string | null }>(
      'PATCH',
      `/v1/agents/${agentId}`,
      { name: 'Renamed', description: 'Line one\nLine two' },
      200,
    );
    expect(patched.body).toMatchObject({ name: 'Renamed', description: 'Line one\nLine two' });

    const unchanged = await owner.json<{ cimd_changed_at: string | null }>(
      'POST',
      `/v1/agents/${agentId}/recheck`,
      undefined,
      200,
    );
    expect(unchanged.body.cimd_changed_at).toBeNull();
    h.net.serveJson(cimdUrl, cimdDocument(cimdUrl, { client_name: 'Acme Assistant v2' }));
    h.clock.advance(60_000);
    const changed = await owner.json<{ cimd_changed_at: string | null }>(
      'POST',
      `/v1/agents/${agentId}/recheck`,
      undefined,
      200,
    );
    expect(changed.body.cimd_changed_at).toBe('2026-06-01T12:01:00Z');

    const emptyPatch = await owner.json('PATCH', `/v1/agents/${agentId}`, {});
    expect(emptyPatch.status).toBe(422);
  });
});
