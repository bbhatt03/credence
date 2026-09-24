/**
 * Authorization matrix (brief §7.7): every protected route is exercised as anonymous, outsider
 * (signed in, not a member), member, owner and admin. Non-members get 404 on organization-scoped
 * routes (no id probing); insufficient roles get 403; anonymous gets 401.
 */
import { describe, expect, it } from 'vitest';

import {
  cimdDocument,
  Client,
  createHarness,
  createVerifiedOrgWithAgent,
  type Harness,
} from './harness.ts';

type Role = 'anon' | 'outsider' | 'member' | 'owner' | 'admin';
const ROLES: readonly Role[] = ['anon', 'outsider', 'member', 'owner', 'admin'];

interface Fixture {
  readonly h: Harness;
  readonly clients: Record<Role, Client>;
  readonly orgId: string;
  readonly agentId: string;
  readonly domain: string;
  readonly memberUserId: string;
  readonly extra: Record<string, string>;
  unique(): string;
}

interface RouteSpec {
  readonly method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  readonly path: (f: Fixture) => string;
  readonly template: string;
  readonly body?: (f: Fixture) => unknown;
  readonly setup?: (f: Fixture) => Promise<void>;
  /** Expected status per role; roles omitted are not exercised (covered elsewhere). */
  readonly expect: Partial<Record<Role, number>>;
}

const ORG_MEMBER = { anon: 401, outsider: 404, admin: 404, member: 200, owner: 200 } as const;
const ORG_OWNER = { anon: 401, outsider: 404, admin: 404, member: 403, owner: 200 } as const;
const ADMIN_ONLY = { anon: 401, outsider: 403, member: 403, owner: 403, admin: 200 } as const;

let sequence = 0;

async function createFixture(): Promise<Fixture> {
  sequence += 1;
  const h = createHarness();
  const clients = Object.fromEntries(ROLES.map((role) => [role, new Client(h)])) as Record<
    Role,
    Client
  >;
  const suffix = `${String(sequence)}${String(Date.now() % 100000)}`;
  await clients.owner.login(`owner-${suffix}`);
  const member = await clients.member.login(`member-${suffix}`);
  await clients.outsider.login(`outsider-${suffix}`);
  await clients.admin.login(`admin-${suffix}`, true);
  const domain = `authz${suffix}.example`;
  const { orgId, agentId } = await createVerifiedOrgWithAgent(h, clients.owner, domain);
  await clients.owner.json(
    'POST',
    `/v1/orgs/${orgId}/members`,
    { github_login: `member-${suffix}`, role: 'member' },
    200,
  );
  let counter = 0;
  return {
    h,
    clients,
    orgId,
    agentId,
    domain,
    memberUserId: member.id,
    extra: { outsiderLogin: `outsider-${suffix}` },
    unique: () => {
      counter += 1;
      return `${suffix}-${String(counter)}`;
    },
  };
}

const ROUTES: readonly RouteSpec[] = [
  {
    method: 'GET',
    template: '/v1/me',
    path: () => '/v1/me',
    expect: { anon: 401, outsider: 200, member: 200, owner: 200, admin: 200 },
  },
  {
    method: 'POST',
    template: '/v1/auth/logout',
    path: () => '/v1/auth/logout',
    expect: { anon: 401, outsider: 200 },
  },
  {
    method: 'POST',
    template: '/v1/orgs',
    path: () => '/v1/orgs',
    body: (f) => ({ display_name: 'New Org', primary_domain: `new${f.unique()}.example` }),
    expect: { anon: 401, outsider: 201, member: 201, owner: 201, admin: 201 },
  },
  {
    method: 'GET',
    template: '/v1/orgs/{orgId}',
    path: (f) => `/v1/orgs/${f.orgId}`,
    expect: ORG_MEMBER,
  },
  {
    method: 'PATCH',
    template: '/v1/orgs/{orgId}',
    path: (f) => `/v1/orgs/${f.orgId}`,
    body: () => ({ display_name: 'Renamed' }),
    expect: ORG_OWNER,
  },
  {
    method: 'GET',
    template: '/v1/orgs/{orgId}/members',
    path: (f) => `/v1/orgs/${f.orgId}/members`,
    expect: ORG_MEMBER,
  },
  {
    method: 'POST',
    template: '/v1/orgs/{orgId}/members',
    path: (f) => `/v1/orgs/${f.orgId}/members`,
    body: (f) => ({ github_login: f.extra['outsiderLogin'], role: 'member' }),
    expect: ORG_OWNER,
  },
  {
    method: 'DELETE',
    template: '/v1/orgs/{orgId}/members/{userId}',
    path: (f) => `/v1/orgs/${f.orgId}/members/${f.memberUserId}`,
    expect: { anon: 401, outsider: 404, admin: 404, owner: 200 },
  },
  {
    method: 'POST',
    template: '/v1/orgs/{orgId}/domain-verifications',
    path: (f) => `/v1/orgs/${f.orgId}/domain-verifications`,
    body: (f) => ({ domain: `extra.${f.domain}`, method: 'well_known' }),
    expect: { ...ORG_MEMBER, member: 201, owner: 201 },
  },
  {
    method: 'GET',
    template: '/v1/orgs/{orgId}/domain-verifications',
    path: (f) => `/v1/orgs/${f.orgId}/domain-verifications`,
    expect: ORG_MEMBER,
  },
  {
    method: 'POST',
    template: '/v1/orgs/{orgId}/domain-verifications/{id}/check',
    setup: async (f) => {
      const list = await f.clients.owner.json<{ items: { id: string }[] }>(
        'GET',
        `/v1/orgs/${f.orgId}/domain-verifications`,
        undefined,
        200,
      );
      f.extra['dvId'] = list.body.items[0]?.id ?? '';
    },
    path: (f) => `/v1/orgs/${f.orgId}/domain-verifications/${f.extra['dvId'] ?? ''}/check`,
    expect: ORG_MEMBER,
  },
  {
    method: 'POST',
    template: '/v1/orgs/{orgId}/agents',
    path: (f) => `/v1/orgs/${f.orgId}/agents`,
    body: (f) => {
      const url = `https://ai.${f.domain}/agent-${f.unique()}.json`;
      f.h.net.serveJson(url, cimdDocument(url));
      return { name: 'Another agent', cimd_url: url };
    },
    expect: { ...ORG_MEMBER, member: 201, owner: 201 },
  },
  {
    method: 'GET',
    template: '/v1/orgs/{orgId}/agents',
    path: (f) => `/v1/orgs/${f.orgId}/agents`,
    expect: ORG_MEMBER,
  },
  {
    method: 'GET',
    template: '/v1/agents/{agentId}',
    path: (f) => `/v1/agents/${f.agentId}`,
    expect: ORG_MEMBER,
  },
  {
    method: 'PATCH',
    template: '/v1/agents/{agentId}',
    path: (f) => `/v1/agents/${f.agentId}`,
    body: () => ({ name: 'Patched' }),
    expect: ORG_MEMBER,
  },
  {
    method: 'POST',
    template: '/v1/agents/{agentId}/recheck',
    path: (f) => `/v1/agents/${f.agentId}/recheck`,
    expect: ORG_MEMBER,
  },
  {
    method: 'POST',
    template: '/v1/orgs/{orgId}/company-verifications',
    path: (f) => `/v1/orgs/${f.orgId}/company-verifications`,
    body: () => ({
      legal_name: 'Authz Inc',
      country: 'US',
      abuse_contact_email: 'abuse@authz.example',
    }),
    expect: { ...ORG_OWNER, owner: 201 },
  },
  {
    method: 'GET',
    template: '/v1/orgs/{orgId}/company-verifications',
    path: (f) => `/v1/orgs/${f.orgId}/company-verifications`,
    expect: ORG_MEMBER,
  },
  {
    method: 'POST',
    template: '/v1/revocations',
    path: () => '/v1/revocations',
    body: (f) => ({ subject_type: 'agent', subject_id: f.agentId, reason_code: 'builder_request' }),
    expect: { anon: 401, outsider: 404, member: 403, owner: 200 },
  },
  {
    method: 'POST',
    template: '/v1/revocations',
    path: () => '/v1/revocations',
    body: (f) => ({ subject_type: 'org', subject_id: f.orgId, reason_code: 'policy_violation' }),
    expect: { anon: 401, outsider: 403, member: 403, owner: 403, admin: 200 },
  },
  {
    method: 'GET',
    template: '/v1/admin/company-verifications',
    path: () => '/v1/admin/company-verifications',
    expect: ADMIN_ONLY,
  },
  {
    method: 'POST',
    template: '/v1/admin/company-verifications/{id}/decision',
    setup: async (f) => {
      const cv = await f.clients.owner.json<{ id: string }>(
        'POST',
        `/v1/orgs/${f.orgId}/company-verifications`,
        { legal_name: 'Authz Inc', country: 'US', abuse_contact_email: 'abuse@authz.example' },
        201,
      );
      f.extra['cvId'] = cv.body.id;
    },
    path: (f) => `/v1/admin/company-verifications/${f.extra['cvId'] ?? ''}/decision`,
    body: () => ({ decision: 'approve' }),
    expect: ADMIN_ONLY,
  },
  {
    method: 'POST',
    template: '/v1/admin/agents/{agentId}/status',
    path: (f) => `/v1/admin/agents/${f.agentId}/status`,
    body: () => ({ status: 'suspended', reason_code: 'abuse' }),
    expect: ADMIN_ONLY,
  },
  {
    method: 'POST',
    template: '/v1/admin/orgs/{orgId}/status',
    path: (f) => `/v1/admin/orgs/${f.orgId}/status`,
    body: () => ({ status: 'suspended', reason_code: 'abuse' }),
    expect: ADMIN_ONLY,
  },
  { method: 'GET', template: '/v1/admin/orgs', path: () => '/v1/admin/orgs', expect: ADMIN_ONLY },
  {
    method: 'GET',
    template: '/v1/admin/orgs/{orgId}',
    path: (f) => `/v1/admin/orgs/${f.orgId}`,
    expect: ADMIN_ONLY,
  },
  {
    method: 'GET',
    template: '/v1/admin/abuse-reports',
    path: () => '/v1/admin/abuse-reports',
    expect: ADMIN_ONLY,
  },
  {
    method: 'PATCH',
    template: '/v1/admin/abuse-reports/{id}',
    setup: async (f) => {
      const report = await f.clients.anon.json<{ id: string }>(
        'POST',
        '/v1/abuse-reports',
        { agent_id: f.agentId, category: 'spam', description: 'Sends unsolicited requests' },
        202,
      );
      f.extra['abrId'] = report.body.id;
    },
    path: (f) => `/v1/admin/abuse-reports/${f.extra['abrId'] ?? ''}`,
    body: () => ({ status: 'triaged' }),
    expect: ADMIN_ONLY,
  },
  {
    method: 'GET',
    template: '/v1/admin/audit-events',
    path: () => '/v1/admin/audit-events',
    expect: ADMIN_ONLY,
  },
];

/** Denials first (they must not mutate), then allowed roles. */
function orderedRoles(spec: RouteSpec): Role[] {
  const roles = ROLES.filter((role) => spec.expect[role] !== undefined);
  const denied = roles.filter((role) => (spec.expect[role] ?? 0) >= 400);
  const allowed = roles.filter((role) => (spec.expect[role] ?? 0) < 400);
  return [...denied, ...allowed];
}

describe('authorization matrix', () => {
  it.each(ROUTES.map((spec) => [`${spec.method} ${spec.template}`, spec] as const))(
    '%s',
    async (_name, spec) => {
      const f = await createFixture();
      await spec.setup?.(f);
      for (const role of orderedRoles(spec)) {
        const body = spec.body?.(f);
        const response = await f.clients[role].raw(
          spec.method,
          spec.path(f),
          body === undefined ? {} : { body },
        );
        expect(
          response.status,
          `${role} → ${spec.method} ${spec.template}: ${await response.clone().text()}`,
        ).toBe(spec.expect[role]);
      }
    },
  );

  it('covers every protected route in the OpenAPI document', async () => {
    const h = createHarness();
    const doc = await (
      await h.request('/v1/openapi.json')
    ).json<{
      paths: Record<string, Record<string, { security?: unknown[] }>>;
    }>();
    const protectedRoutes = Object.entries(doc.paths).flatMap(([path, methods]) =>
      Object.entries(methods)
        .filter(([, operation]) => (operation.security?.length ?? 0) > 0)
        .map(([method]) => `${method.toUpperCase()} ${path}`),
    );
    const covered = new Set(ROUTES.map((spec) => `${spec.method} ${spec.template}`));

    expect(protectedRoutes.filter((route) => !covered.has(route))).toEqual([]);
  });
});
