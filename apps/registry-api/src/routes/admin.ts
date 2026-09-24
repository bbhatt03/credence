import { createRoute, z, type OpenAPIHono } from '@hono/zod-openapi';

import { requireAdmin } from '../auth/guards.ts';
import type { AppEnv } from '../context.ts';
import {
  getAgent,
  getOrg,
  toAgentDto,
  toDomainDto,
  toOrgDto,
  type AgentRow,
  type DomainVerificationRow,
  type OrgRow,
} from '../db/rows.ts';
import { decodeCursor, pageSize, toPage } from '../lib/pagination.ts';
import { ApiError } from '../lib/problem.ts';
import { iso } from '../lib/time.ts';
import { auditStatement } from '../services/audit.ts';
import { changeAgentStatus, changeOrgStatus } from '../services/status.ts';
import { commitWithLog } from '../services/transparency-log.ts';
import {
  CompanySubmission,
  CompanyVerificationSchema,
  toCompanyDto,
  type CompanyVerificationRow,
} from './company.ts';
import {
  AbuseReportId,
  AgentId,
  AgentSchema,
  CompanyVerificationId,
  DomainVerificationSchema,
  errorResponses,
  jsonBody,
  jsonContent,
  OkSchema,
  OrganizationSchema,
  OrgId,
  PageQuery,
  RevocationReason,
  safeMultiline,
  safeText,
  Timestamp,
} from './schemas.ts';

const StatusBody = z.object({
  status: z.enum(['active', 'suspended']),
  reason_code: RevocationReason,
  note: safeMultiline(1000).optional(),
});
const DecisionBody = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve'), notes: safeMultiline(2000).optional() }),
  z.object({ decision: z.literal('reject'), notes: safeMultiline(2000) }),
]);

const ReviewItem = CompanyVerificationSchema.extend({
  org: z.object({
    id: OrgId,
    display_name: z.string(),
    primary_domain: z.string(),
    verification_level: z.string().nullable(),
  }),
});

const AbuseReportSchema = z
  .object({
    id: AbuseReportId,
    agent_id: AgentId,
    category: z.string(),
    description: z.string(),
    reporter_contact: z.string().nullable(),
    status: z.enum(['open', 'triaged', 'closed']),
    created_at: Timestamp,
  })
  .openapi('AbuseReport');

const AuditEventSchema = z
  .object({
    id: z.string(),
    actor_id: z.string().nullable(),
    action: z.string(),
    target: z.string(),
    metadata: z.unknown(),
    created_at: Timestamp,
  })
  .openapi('AuditEvent');

const OrgDetailSchema = z.object({
  organization: OrganizationSchema,
  members: z.array(z.object({ user_id: z.string(), github_login: z.string(), role: z.string() })),
  domains: z.array(DomainVerificationSchema),
  agents: z.array(AgentSchema),
});

const adminSecurity = [{ session: [] }];

export function registerAdminRoutes(app: OpenAPIHono<AppEnv>): void {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/company-verifications',
      tags: ['admin'],
      security: adminSecurity,
      request: {
        query: PageQuery.extend({
          status: z.enum(['pending', 'approved', 'rejected']).default('pending'),
        }),
      },
      responses: {
        200: jsonContent(
          z.object({ items: z.array(ReviewItem), next_cursor: z.string().nullable() }),
          'Review queue',
        ),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => {
      await requireAdmin(c);
      const query = c.req.valid('query');
      const limit = pageSize(query.limit);
      const after = decodeCursor(query.cursor);
      const { results } = await c.env.DB.prepare(
        `SELECT cv.*, o.display_name AS org_display_name, o.primary_domain AS org_primary_domain, o.verification_level AS org_level
         FROM company_verifications cv JOIN organizations o ON o.id = cv.org_id
         WHERE cv.status = ?1 AND cv.id > ?2 ORDER BY cv.id LIMIT ?3`,
      )
        .bind(query.status, typeof after === 'string' ? after : '', limit + 1)
        .all<
          CompanyVerificationRow & {
            org_display_name: string;
            org_primary_domain: string;
            org_level: string | null;
          }
        >();
      const page = toPage(results, limit, (row) => row.id);
      return c.json(
        {
          items: page.items.map((row) => ({
            ...toCompanyDto(row),
            org: {
              id: row.org_id,
              display_name: row.org_display_name,
              primary_domain: row.org_primary_domain,
              verification_level: row.org_level,
            },
          })),
          next_cursor: page.next_cursor,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/company-verifications/{id}/decision',
      tags: ['admin'],
      security: adminSecurity,
      description:
        'Approve (organization becomes L1) or reject (notes required) a pending company verification.',
      request: { params: z.object({ id: CompanyVerificationId }), body: jsonBody(DecisionBody) },
      responses: {
        200: jsonContent(CompanyVerificationSchema, 'Decided'),
        ...errorResponses(401, 403, 404, 409, 422),
      },
    }),
    async (c) => {
      const admin = await requireAdmin(c);
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const db = c.env.DB;
      const deps = c.get('deps');
      const row = await db
        .prepare('SELECT * FROM company_verifications WHERE id = ?1')
        .bind(id)
        .first<CompanyVerificationRow>();
      if (row === null) {
        throw new ApiError('not_found', 'company verification not found');
      }
      if (row.status !== 'pending') {
        throw new ApiError('conflict', `already ${row.status}`);
      }
      const org = await getOrg(db, row.org_id);
      const now = iso(deps.now());
      const ipHash = c.get('ipHash');
      const decide = db
        .prepare(
          "UPDATE company_verifications SET status = ?1, reviewer_id = ?2, review_notes = ?3, decided_at = ?4 WHERE id = ?5 AND status = 'pending'",
        )
        .bind(
          body.decision === 'approve' ? 'approved' : 'rejected',
          admin.id,
          body.notes ?? null,
          now,
          id,
        );
      if (body.decision === 'reject') {
        await db.batch([
          decide,
          auditStatement(db, deps, {
            actorId: admin.id,
            action: 'company.reject',
            target: id,
            metadata: { org_id: org.id },
            ipHash,
          }),
        ]);
      } else {
        if (org.verification_level !== 'L0') {
          throw new ApiError('conflict', 'organization must be exactly L0 to be promoted to L1');
        }
        const data = CompanySubmission.parse(JSON.parse(row.submitted_data));
        await commitWithLog(
          db,
          deps,
          () => [
            decide,
            db
              .prepare(
                "UPDATE organizations SET verification_level = 'L1', legal_name = ?1, country = ?2, registration_number = ?3, abuse_contact_email = ?4, updated_at = ?5 WHERE id = ?6",
              )
              .bind(
                data.legal_name,
                data.country,
                data.registration_number ?? null,
                data.abuse_contact_email,
                now,
                org.id,
              ),
            auditStatement(db, deps, {
              actorId: admin.id,
              action: 'company.approve',
              target: id,
              metadata: { org_id: org.id },
              ipHash,
            }),
            auditStatement(db, deps, {
              actorId: admin.id,
              action: 'org.level_change',
              target: org.id,
              metadata: { from: 'L0', to: 'L1' },
              ipHash,
            }),
          ],
          [{ type: 'level_changed', subjectId: org.id, data: { from: 'L0', to: 'L1' } }],
        );
      }
      const updated = await db
        .prepare('SELECT * FROM company_verifications WHERE id = ?1')
        .bind(id)
        .first<CompanyVerificationRow>();
      return c.json(toCompanyDto(updated ?? row), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/agents/{agentId}/status',
      tags: ['admin'],
      security: adminSecurity,
      description: 'Suspend or reinstate an agent. Use POST /v1/revocations to revoke permanently.',
      request: { params: z.object({ agentId: AgentId }), body: jsonBody(StatusBody) },
      responses: {
        200: jsonContent(OkSchema, 'Changed'),
        ...errorResponses(401, 403, 404, 409, 422),
      },
    }),
    async (c) => {
      const admin = await requireAdmin(c);
      const { agentId } = c.req.valid('param');
      const body = c.req.valid('json');
      await changeAgentStatus(c.env.DB, c.get('deps'), await getAgent(c.env.DB, agentId), {
        to: body.status,
        reasonCode: body.reason_code,
        note: body.note ?? null,
        actorId: admin.id,
        ipHash: c.get('ipHash'),
      });
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/orgs/{orgId}/status',
      tags: ['admin'],
      security: adminSecurity,
      request: { params: z.object({ orgId: OrgId }), body: jsonBody(StatusBody) },
      responses: {
        200: jsonContent(OkSchema, 'Changed'),
        ...errorResponses(401, 403, 404, 409, 422),
      },
    }),
    async (c) => {
      const admin = await requireAdmin(c);
      const { orgId } = c.req.valid('param');
      const body = c.req.valid('json');
      await changeOrgStatus(c.env.DB, c.get('deps'), await getOrg(c.env.DB, orgId), {
        to: body.status,
        reasonCode: body.reason_code,
        note: body.note ?? null,
        actorId: admin.id,
        ipHash: c.get('ipHash'),
      });
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/orgs',
      tags: ['admin'],
      security: adminSecurity,
      request: { query: PageQuery.extend({ q: safeText(100).optional() }) },
      responses: {
        200: jsonContent(
          z.object({ items: z.array(OrganizationSchema), next_cursor: z.string().nullable() }),
          'Organizations',
        ),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => {
      await requireAdmin(c);
      const query = c.req.valid('query');
      const limit = pageSize(query.limit);
      const after = decodeCursor(query.cursor);
      const pattern = `%${(query.q ?? '').replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
      const { results } = await c.env.DB.prepare(
        "SELECT * FROM organizations WHERE (display_name LIKE ?1 ESCAPE '\\' OR primary_domain LIKE ?1 ESCAPE '\\' OR id = ?2) AND id > ?3 ORDER BY id LIMIT ?4",
      )
        .bind(pattern, query.q ?? '', typeof after === 'string' ? after : '', limit + 1)
        .all<OrgRow>();
      const page = toPage(results, limit, (row) => row.id);
      return c.json(
        { items: page.items.map((row) => toOrgDto(row)), next_cursor: page.next_cursor },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/orgs/{orgId}',
      tags: ['admin'],
      security: adminSecurity,
      request: { params: z.object({ orgId: OrgId }) },
      responses: {
        200: jsonContent(OrgDetailSchema, 'Organization detail'),
        ...errorResponses(401, 403, 404),
      },
    }),
    async (c) => {
      await requireAdmin(c);
      const { orgId } = c.req.valid('param');
      const db = c.env.DB;
      const org = await getOrg(db, orgId);
      const [members, domains, agents] = await Promise.all([
        db
          .prepare(
            'SELECT m.user_id, u.github_login, m.role FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ?1',
          )
          .bind(orgId)
          .all<{ user_id: string; github_login: string; role: string }>(),
        db
          .prepare(
            'SELECT * FROM domain_verifications WHERE org_id = ?1 ORDER BY created_at DESC LIMIT 100',
          )
          .bind(orgId)
          .all<DomainVerificationRow>(),
        db
          .prepare('SELECT * FROM agents WHERE org_id = ?1 ORDER BY id LIMIT 200')
          .bind(orgId)
          .all<AgentRow>(),
      ]);
      return c.json(
        {
          organization: toOrgDto(org),
          members: members.results,
          domains: domains.results.map(toDomainDto),
          agents: agents.results.map((row) => toAgentDto(row, org)),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/abuse-reports',
      tags: ['admin'],
      security: adminSecurity,
      request: {
        query: PageQuery.extend({ status: z.enum(['open', 'triaged', 'closed']).default('open') }),
      },
      responses: {
        200: jsonContent(
          z.object({ items: z.array(AbuseReportSchema), next_cursor: z.string().nullable() }),
          'Abuse reports',
        ),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => {
      await requireAdmin(c);
      const query = c.req.valid('query');
      const limit = pageSize(query.limit);
      const after = decodeCursor(query.cursor);
      const { results } = await c.env.DB.prepare(
        'SELECT id, agent_id, category, description, reporter_contact, status, created_at FROM abuse_reports WHERE status = ?1 AND id > ?2 ORDER BY id LIMIT ?3',
      )
        .bind(query.status, typeof after === 'string' ? after : '', limit + 1)
        .all<z.infer<typeof AbuseReportSchema>>();
      const page = toPage(results, limit, (row) => row.id);
      return c.json({ items: page.items, next_cursor: page.next_cursor }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/v1/admin/abuse-reports/{id}',
      tags: ['admin'],
      security: adminSecurity,
      request: {
        params: z.object({ id: AbuseReportId }),
        body: jsonBody(z.object({ status: z.enum(['open', 'triaged', 'closed']) })),
      },
      responses: { 200: jsonContent(OkSchema, 'Updated'), ...errorResponses(401, 403, 404, 422) },
    }),
    async (c) => {
      const admin = await requireAdmin(c);
      const { id } = c.req.valid('param');
      const { status } = c.req.valid('json');
      const db = c.env.DB;
      const deps = c.get('deps');
      const [update] = await db.batch([
        db
          .prepare('UPDATE abuse_reports SET status = ?1, updated_at = ?2 WHERE id = ?3')
          .bind(status, iso(deps.now()), id),
        auditStatement(db, deps, {
          actorId: admin.id,
          action: 'abuse.status_change',
          target: id,
          metadata: { status },
          ipHash: c.get('ipHash'),
        }),
      ]);
      if ((update?.meta.changes ?? 0) === 0) {
        throw new ApiError('not_found', 'abuse report not found');
      }
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/audit-events',
      tags: ['admin'],
      security: adminSecurity,
      request: { query: PageQuery.extend({ target: z.string().max(64).optional() }) },
      responses: {
        200: jsonContent(
          z.object({ items: z.array(AuditEventSchema), next_cursor: z.string().nullable() }),
          'Audit events, newest first',
        ),
        ...errorResponses(401, 403),
      },
    }),
    async (c) => {
      await requireAdmin(c);
      const query = c.req.valid('query');
      const limit = pageSize(query.limit);
      const before = decodeCursor(query.cursor);
      const { results } = await c.env.DB.prepare(
        'SELECT id, actor_id, action, target, metadata, created_at FROM audit_events WHERE (?1 IS NULL OR target = ?1) AND id < ?2 ORDER BY id DESC LIMIT ?3',
      )
        .bind(query.target ?? null, typeof before === 'string' ? before : '~', limit + 1)
        .all<{
          id: string;
          actor_id: string | null;
          action: string;
          target: string;
          metadata: string;
          created_at: string;
        }>();
      const page = toPage(results, limit, (row) => row.id);
      return c.json(
        {
          items: page.items.map((row) => ({
            ...row,
            metadata: JSON.parse(row.metadata) as unknown,
          })),
          next_cursor: page.next_cursor,
        },
        200,
      );
    },
  );
}
