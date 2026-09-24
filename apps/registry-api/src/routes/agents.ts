import { createRoute, z, type OpenAPIHono } from '@hono/zod-openapi';
import {
  createId,
  isHostWithinDomain,
  normalizeLookupUrl,
  validateIssuerUrl,
} from '@agent-registry/spec';

import { requireOrgRole } from '../auth/guards.ts';
import type { AppEnv } from '../context.ts';
import {
  getAgent,
  getOrg,
  isUniqueViolation,
  toAgentDto,
  verifiedDomains,
  type AgentRow,
} from '../db/rows.ts';
import { decodeCursor, pageSize, toPage } from '../lib/pagination.ts';
import { ApiError } from '../lib/problem.ts';
import { enforceRateLimit, RATE_LIMITS } from '../lib/rate-limit.ts';
import { iso } from '../lib/time.ts';
import { auditStatement } from '../services/audit.ts';
import { checkCimd } from '../services/cimd.ts';
import { commitWithLog } from '../services/transparency-log.ts';
import {
  AgentId,
  AgentSchema,
  errorResponses,
  HttpsUrl,
  jsonBody,
  jsonContent,
  OrgId,
  PageQuery,
  safeMultiline,
  safeText,
} from './schemas.ts';

const PRIVATE_JWK_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'k', 'oth'];

/** Public JWKS the agent may use later for request signing (Web Bot Auth). Private material is refused. */
const PublicJwks = z
  .object({ keys: z.array(z.record(z.string(), z.unknown())).min(1).max(10) })
  .refine(
    (jwks) =>
      jwks.keys.every(
        (key) =>
          typeof key['kty'] === 'string' && !PRIVATE_JWK_MEMBERS.some((member) => member in key),
      ),
    'keys must be public JWKs',
  )
  .refine((jwks) => JSON.stringify(jwks).length <= 8192, 'jwks must be at most 8 KiB');

const CreateAgentBody = z.object({
  name: safeText(120),
  description: safeMultiline(1000).optional(),
  homepage_url: HttpsUrl.optional(),
  cimd_url: z.string().max(2048),
  issuer_url: z.string().max(2048).optional(),
  jwks: PublicJwks.optional(),
});

const UpdateAgentBody = z
  .object({
    name: safeText(120).optional(),
    description: safeMultiline(1000).nullable().optional(),
    homepage_url: HttpsUrl.nullable().optional(),
    jwks: PublicJwks.nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required');

/** Load an agent and require the caller to be a member of its organization. */
async function requireAgentAccess(
  c: Parameters<typeof requireOrgRole>[0],
  agentId: string,
  minRole: 'owner' | 'member',
): Promise<AgentRow> {
  const agent = await c.env.DB.prepare('SELECT * FROM agents WHERE id = ?1')
    .bind(agentId)
    .first<AgentRow>();
  if (agent === null) {
    throw new ApiError('not_found', 'agent not found');
  }
  await requireOrgRole(c, agent.org_id, minRole);
  return agent;
}

export function registerAgentRoutes(app: OpenAPIHono<AppEnv>): void {
  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/orgs/{orgId}/agents',
      tags: ['agents'],
      security: [{ session: [] }],
      description:
        'Register an agent by its CIMD URL. The document is fetched and validated. Supports Idempotency-Key.',
      request: { params: z.object({ orgId: OrgId }), body: jsonBody(CreateAgentBody) },
      responses: {
        201: jsonContent(AgentSchema, 'Registered'),
        ...errorResponses(401, 403, 404, 409, 422, 429),
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid('param');
      const { user } = await requireOrgRole(c, orgId, 'member');
      const deps = c.get('deps');
      const db = c.env.DB;
      await enforceRateLimit(db, RATE_LIMITS.agentWrite, user.id, deps.now());
      const body = c.req.valid('json');
      const org = await getOrg(db, orgId);
      if (org.verification_level === null) {
        throw new ApiError(
          'domain_not_verified',
          'verify the organization primary domain before registering agents',
        );
      }
      if (org.status !== 'active') {
        throw new ApiError('forbidden', `organization is ${org.status}`);
      }
      const domains = await verifiedDomains(db, orgId);
      const cimd = await checkCimd(body.cimd_url, domains, deps.safeFetch);
      const cimdKey = normalizeLookupUrl(body.cimd_url);
      let issuerUrl: string | null = null;
      let issuerKey: string | null = null;
      if (body.issuer_url !== undefined) {
        const issuer = validateIssuerUrl(body.issuer_url);
        if (!issuer.ok) {
          throw new ApiError('validation_failed', `issuer_url: ${issuer.error}`);
        }
        if (!domains.some((domain) => isHostWithinDomain(issuer.value.host, domain))) {
          throw new ApiError(
            'domain_not_verified',
            'issuer_url host must be within a verified domain of this organization',
          );
        }
        const key = normalizeLookupUrl(issuer.value.url);
        issuerUrl = issuer.value.url;
        issuerKey = key.ok ? key.value : null;
      }
      if (!cimdKey.ok) {
        throw new ApiError('validation_failed', 'cimd_url cannot be normalized');
      }
      const id = createId('agt', {
        nowMs: () => deps.now().getTime(),
        randomBytes: deps.randomBytes,
      });
      const now = iso(deps.now());
      try {
        await commitWithLog(
          db,
          deps,
          () => [
            db
              .prepare(
                `INSERT INTO agents (id, org_id, name, description, homepage_url, cimd_url, cimd_lookup_key, issuer_url, issuer_lookup_key, jwks,
                   cimd_document_sha256, cimd_checked_at, status, created_by, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'active', ?13, ?12, ?12)`,
              )
              .bind(
                id,
                orgId,
                body.name,
                body.description ?? null,
                body.homepage_url ?? null,
                body.cimd_url,
                cimdKey.value,
                issuerUrl,
                issuerKey,
                body.jwks === undefined ? null : JSON.stringify(body.jwks),
                cimd.documentSha256,
                now,
                user.id,
              ),
            auditStatement(db, deps, {
              actorId: user.id,
              action: 'agent.register',
              target: id,
              metadata: { org_id: orgId },
              ipHash: c.get('ipHash'),
            }),
          ],
          [
            {
              type: 'agent_registered',
              subjectId: id,
              data: { org_id: orgId, cimd_url: body.cimd_url, level: org.verification_level },
            },
          ],
        );
      } catch (error) {
        if (isUniqueViolation(error, 'agents.cimd') || isUniqueViolation(error, 'agents.issuer')) {
          throw new ApiError(
            'conflict',
            'an agent with this CIMD URL or issuer URL is already registered',
          );
        }
        throw error;
      }
      return c.json(toAgentDto(await getAgent(db, id), org), 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/orgs/{orgId}/agents',
      tags: ['agents'],
      security: [{ session: [] }],
      request: { params: z.object({ orgId: OrgId }), query: PageQuery },
      responses: {
        200: jsonContent(
          z.object({ items: z.array(AgentSchema), next_cursor: z.string().nullable() }),
          'Agents',
        ),
        ...errorResponses(401, 404),
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid('param');
      const query = c.req.valid('query');
      await requireOrgRole(c, orgId, 'member');
      const org = await getOrg(c.env.DB, orgId);
      const limit = pageSize(query.limit);
      const after = decodeCursor(query.cursor);
      const { results } = await c.env.DB.prepare(
        'SELECT * FROM agents WHERE org_id = ?1 AND id > ?2 ORDER BY id LIMIT ?3',
      )
        .bind(orgId, typeof after === 'string' ? after : '', limit + 1)
        .all<AgentRow>();
      const page = toPage(results, limit, (row) => row.id);
      return c.json(
        { items: page.items.map((row) => toAgentDto(row, org)), next_cursor: page.next_cursor },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/agents/{agentId}',
      tags: ['agents'],
      security: [{ session: [] }],
      request: { params: z.object({ agentId: AgentId }) },
      responses: { 200: jsonContent(AgentSchema, 'Agent'), ...errorResponses(401, 404) },
    }),
    async (c) => {
      const { agentId } = c.req.valid('param');
      const agent = await requireAgentAccess(c, agentId, 'member');
      return c.json(toAgentDto(agent, await getOrg(c.env.DB, agent.org_id)), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/v1/agents/{agentId}',
      tags: ['agents'],
      security: [{ session: [] }],
      request: { params: z.object({ agentId: AgentId }), body: jsonBody(UpdateAgentBody) },
      responses: {
        200: jsonContent(AgentSchema, 'Updated'),
        ...errorResponses(401, 403, 404, 409, 422),
      },
    }),
    async (c) => {
      const { agentId } = c.req.valid('param');
      const agent = await requireAgentAccess(c, agentId, 'member');
      if (agent.status === 'revoked') {
        throw new ApiError('conflict', 'revoked agents cannot be modified');
      }
      const body = c.req.valid('json');
      const deps = c.get('deps');
      const db = c.env.DB;
      const now = iso(deps.now());
      const user = c.get('auth')?.user;
      await db.batch([
        db
          .prepare(
            'UPDATE agents SET name = ?1, description = ?2, homepage_url = ?3, jwks = ?4, updated_at = ?5 WHERE id = ?6',
          )
          .bind(
            body.name ?? agent.name,
            body.description === undefined ? agent.description : body.description,
            body.homepage_url === undefined ? agent.homepage_url : body.homepage_url,
            body.jwks === undefined
              ? agent.jwks
              : body.jwks === null
                ? null
                : JSON.stringify(body.jwks),
            now,
            agentId,
          ),
        auditStatement(db, deps, {
          actorId: user?.id ?? null,
          action: 'agent.update',
          target: agentId,
          ipHash: c.get('ipHash'),
        }),
      ]);
      return c.json(toAgentDto(await getAgent(db, agentId), await getOrg(db, agent.org_id)), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/agents/{agentId}/recheck',
      tags: ['agents'],
      security: [{ session: [] }],
      description: 'Re-fetch and re-validate the CIMD document now. Supports Idempotency-Key.',
      request: { params: z.object({ agentId: AgentId }) },
      responses: {
        200: jsonContent(AgentSchema, 'Re-checked'),
        ...errorResponses(401, 404, 409, 422, 429),
      },
    }),
    async (c) => {
      const { agentId } = c.req.valid('param');
      const agent = await requireAgentAccess(c, agentId, 'member');
      if (agent.status === 'revoked') {
        throw new ApiError('conflict', 'revoked agents cannot be re-checked');
      }
      const deps = c.get('deps');
      const db = c.env.DB;
      const user = c.get('auth')?.user;
      await enforceRateLimit(db, RATE_LIMITS.agentWrite, user?.id ?? 'unknown', deps.now());
      const cimd = await checkCimd(
        agent.cimd_url,
        await verifiedDomains(db, agent.org_id),
        deps.safeFetch,
      );
      const now = iso(deps.now());
      const changed = cimd.documentSha256 !== agent.cimd_document_sha256;
      await db.batch([
        db
          .prepare(
            'UPDATE agents SET cimd_document_sha256 = ?1, cimd_checked_at = ?2, cimd_failing_since = NULL, cimd_changed_at = ?3, updated_at = ?2 WHERE id = ?4',
          )
          .bind(cimd.documentSha256, now, changed ? now : agent.cimd_changed_at, agentId),
        auditStatement(db, deps, {
          actorId: user?.id ?? null,
          action: 'agent.recheck',
          target: agentId,
          metadata: { document_changed: changed },
          ipHash: c.get('ipHash'),
        }),
      ]);
      return c.json(toAgentDto(await getAgent(db, agentId), await getOrg(db, agent.org_id)), 200);
    },
  );
}
