import { createRoute, z, type OpenAPIHono } from '@hono/zod-openapi';
import { createId, normalizeDomain } from '@agent-registry/spec';

import { requireOrgRole, requireUser } from '../auth/guards.ts';
import type { AppEnv } from '../context.ts';
import { getOrg, toOrgDto } from '../db/rows.ts';
import { ApiError } from '../lib/problem.ts';
import { enforceRateLimit, RATE_LIMITS } from '../lib/rate-limit.ts';
import { iso } from '../lib/time.ts';
import { auditStatement } from '../services/audit.ts';
import { markFeedDirtyStatement } from '../services/transparency-log.ts';
import {
  errorResponses,
  jsonBody,
  jsonContent,
  OkSchema,
  OrganizationSchema,
  OrgId,
  safeText,
  Timestamp,
} from './schemas.ts';

const CreateOrgBody = z.object({
  display_name: safeText(200),
  primary_domain: z.string().min(3).max(254),
});

const UpdateOrgBody = z.object({ display_name: safeText(200) });

const MemberSchema = z
  .object({
    user_id: z.string(),
    github_login: z.string(),
    role: z.enum(['owner', 'member']),
    created_at: Timestamp,
  })
  .openapi('OrgMember');

const AddMemberBody = z.object({
  github_login: z.string().regex(/^[A-Za-z0-9-]{1,39}$/),
  role: z.enum(['owner', 'member']),
});

const OrgParams = z.object({ orgId: OrgId });

export function registerOrgRoutes(app: OpenAPIHono<AppEnv>): void {
  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/orgs',
      tags: ['organizations'],
      security: [{ session: [] }],
      request: { body: jsonBody(CreateOrgBody) },
      responses: {
        201: jsonContent(OrganizationSchema, 'Created; the caller becomes owner'),
        ...errorResponses(401, 403, 422, 429),
      },
    }),
    async (c) => {
      const user = requireUser(c);
      const deps = c.get('deps');
      await enforceRateLimit(c.env.DB, RATE_LIMITS.orgCreate, user.id, deps.now());
      const body = c.req.valid('json');
      const domain = normalizeDomain(body.primary_domain);
      if (!domain.ok) {
        throw new ApiError('validation_failed', `primary_domain: ${domain.error}`);
      }
      const id = createId('org', {
        nowMs: () => deps.now().getTime(),
        randomBytes: deps.randomBytes,
      });
      const now = iso(deps.now());
      const db = c.env.DB;
      await db.batch([
        db
          .prepare(
            'INSERT INTO organizations (id, display_name, primary_domain, status, created_by, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)',
          )
          .bind(id, body.display_name, domain.value, 'active', user.id, now),
        db
          .prepare(
            'INSERT INTO org_members (org_id, user_id, role, created_at) VALUES (?1, ?2, ?3, ?4)',
          )
          .bind(id, user.id, 'owner', now),
        auditStatement(db, deps, {
          actorId: user.id,
          action: 'org.create',
          target: id,
          ipHash: c.get('ipHash'),
        }),
      ]);
      return c.json(toOrgDto(await getOrg(db, id), 'owner'), 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/orgs/{orgId}',
      tags: ['organizations'],
      security: [{ session: [] }],
      request: { params: OrgParams },
      responses: {
        200: jsonContent(OrganizationSchema, 'Organization'),
        ...errorResponses(401, 404),
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid('param');
      const { role } = await requireOrgRole(c, orgId, 'member');
      return c.json(toOrgDto(await getOrg(c.env.DB, orgId), role), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/v1/orgs/{orgId}',
      tags: ['organizations'],
      security: [{ session: [] }],
      request: { params: OrgParams, body: jsonBody(UpdateOrgBody) },
      responses: {
        200: jsonContent(OrganizationSchema, 'Updated'),
        ...errorResponses(401, 403, 404, 422),
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid('param');
      const { user } = await requireOrgRole(c, orgId, 'owner');
      const body = c.req.valid('json');
      const deps = c.get('deps');
      const db = c.env.DB;
      await db.batch([
        db
          .prepare('UPDATE organizations SET display_name = ?1, updated_at = ?2 WHERE id = ?3')
          .bind(body.display_name, iso(deps.now()), orgId),
        auditStatement(db, deps, {
          actorId: user.id,
          action: 'org.update',
          target: orgId,
          ipHash: c.get('ipHash'),
        }),
        markFeedDirtyStatement(db),
      ]);
      return c.json(toOrgDto(await getOrg(db, orgId), 'owner'), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/orgs/{orgId}/members',
      tags: ['organizations'],
      security: [{ session: [] }],
      request: { params: OrgParams },
      responses: {
        200: jsonContent(z.object({ items: z.array(MemberSchema) }), 'Members'),
        ...errorResponses(401, 404),
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid('param');
      await requireOrgRole(c, orgId, 'member');
      const { results } = await c.env.DB.prepare(
        `SELECT m.user_id, u.github_login, m.role, m.created_at FROM org_members m JOIN users u ON u.id = m.user_id
         WHERE m.org_id = ?1 ORDER BY (m.role = 'owner') DESC, m.created_at, u.github_login`,
      )
        .bind(orgId)
        .all<{
          user_id: string;
          github_login: string;
          role: 'owner' | 'member';
          created_at: string;
        }>();
      return c.json({ items: results }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/orgs/{orgId}/members',
      tags: ['organizations'],
      security: [{ session: [] }],
      description: 'Add an existing user (they must have signed in once) or change their role.',
      request: { params: OrgParams, body: jsonBody(AddMemberBody) },
      responses: {
        200: jsonContent(OkSchema, 'Member added or updated'),
        ...errorResponses(401, 403, 404, 409, 422),
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid('param');
      const { user } = await requireOrgRole(c, orgId, 'owner');
      const body = c.req.valid('json');
      const deps = c.get('deps');
      const db = c.env.DB;
      const target = await db
        .prepare('SELECT id FROM users WHERE github_login = ?1 COLLATE NOCASE')
        .bind(body.github_login)
        .first<{ id: string }>();
      if (target === null) {
        throw new ApiError('not_found', 'no user with that GitHub login has signed in yet');
      }
      if (target.id === user.id && body.role !== 'owner') {
        await assertAnotherOwner(db, orgId, user.id);
      }
      await db.batch([
        db
          .prepare(
            'INSERT INTO org_members (org_id, user_id, role, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (org_id, user_id) DO UPDATE SET role = excluded.role',
          )
          .bind(orgId, target.id, body.role, iso(deps.now())),
        auditStatement(db, deps, {
          actorId: user.id,
          action: 'org.member_upsert',
          target: orgId,
          metadata: { user_id: target.id, role: body.role },
          ipHash: c.get('ipHash'),
        }),
      ]);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/v1/orgs/{orgId}/members/{userId}',
      tags: ['organizations'],
      security: [{ session: [] }],
      request: {
        params: z.object({
          orgId: OrgId,
          userId: z.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/),
        }),
      },
      responses: { 200: jsonContent(OkSchema, 'Removed'), ...errorResponses(401, 403, 404, 409) },
    }),
    async (c) => {
      const { orgId, userId } = c.req.valid('param');
      const { user } = await requireOrgRole(c, orgId, 'owner');
      const db = c.env.DB;
      const deps = c.get('deps');
      const membership = await db
        .prepare('SELECT role FROM org_members WHERE org_id = ?1 AND user_id = ?2')
        .bind(orgId, userId)
        .first<{ role: string }>();
      if (membership === null) {
        throw new ApiError('not_found', 'member not found');
      }
      if (membership.role === 'owner') {
        await assertAnotherOwner(db, orgId, userId);
      }
      await db.batch([
        db
          .prepare('DELETE FROM org_members WHERE org_id = ?1 AND user_id = ?2')
          .bind(orgId, userId),
        auditStatement(db, deps, {
          actorId: user.id,
          action: 'org.member_remove',
          target: orgId,
          metadata: { user_id: userId },
          ipHash: c.get('ipHash'),
        }),
      ]);
      return c.json({ ok: true as const }, 200);
    },
  );
}

async function assertAnotherOwner(
  db: D1Database,
  orgId: string,
  exceptUserId: string,
): Promise<void> {
  const row = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM org_members WHERE org_id = ?1 AND role = 'owner' AND user_id != ?2",
    )
    .bind(orgId, exceptUserId)
    .first<{ n: number }>();
  if ((row?.n ?? 0) === 0) {
    throw new ApiError('conflict', 'an organization must keep at least one owner');
  }
}
