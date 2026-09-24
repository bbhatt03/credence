import { createRoute, z, type OpenAPIHono } from '@hono/zod-openapi';
import { createId } from '@agent-registry/spec';

import { requireOrgRole } from '../auth/guards.ts';
import type { AppEnv } from '../context.ts';
import { getOrg, isUniqueViolation } from '../db/rows.ts';
import { ApiError } from '../lib/problem.ts';
import { enforceRateLimit, RATE_LIMITS } from '../lib/rate-limit.ts';
import { iso } from '../lib/time.ts';
import { auditStatement } from '../services/audit.ts';
import {
  CompanyVerificationId,
  Country,
  Email,
  errorResponses,
  HttpsUrl,
  jsonBody,
  jsonContent,
  OrgId,
  safeMultiline,
  safeText,
  Timestamp,
} from './schemas.ts';

/** Minimal data needed for manual company review (brief §6: submitted_data minimal). */
export const CompanySubmission = z.object({
  legal_name: safeText(200),
  country: Country,
  registration_number: safeText(64).optional(),
  abuse_contact_email: Email,
  evidence_url: HttpsUrl.optional(),
  notes: safeMultiline(1000).optional(),
});

export const CompanyVerificationSchema = z
  .object({
    id: CompanyVerificationId,
    org_id: OrgId,
    status: z.enum(['pending', 'approved', 'rejected']),
    submitted_data: CompanySubmission,
    review_notes: z.string().nullable(),
    decided_at: Timestamp.nullable(),
    created_at: Timestamp,
  })
  .openapi('CompanyVerification');

export interface CompanyVerificationRow {
  readonly id: string;
  readonly org_id: string;
  readonly submitted_data: string;
  readonly status: 'pending' | 'approved' | 'rejected';
  readonly submitted_by: string;
  readonly reviewer_id: string | null;
  readonly review_notes: string | null;
  readonly decided_at: string | null;
  readonly created_at: string;
}

export function toCompanyDto(row: CompanyVerificationRow) {
  return {
    id: row.id,
    org_id: row.org_id,
    status: row.status,
    submitted_data: CompanySubmission.parse(JSON.parse(row.submitted_data)),
    review_notes: row.review_notes,
    decided_at: row.decided_at,
    created_at: row.created_at,
  };
}

export function registerCompanyRoutes(app: OpenAPIHono<AppEnv>): void {
  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/orgs/{orgId}/company-verifications',
      tags: ['company verification'],
      security: [{ session: [] }],
      description:
        'Request L1 (company) verification. Owner only; one pending request at a time. Supports Idempotency-Key.',
      request: { params: z.object({ orgId: OrgId }), body: jsonBody(CompanySubmission) },
      responses: {
        201: jsonContent(CompanyVerificationSchema, 'Submitted for review'),
        ...errorResponses(401, 403, 404, 409, 422, 429),
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid('param');
      const { user } = await requireOrgRole(c, orgId, 'owner');
      const deps = c.get('deps');
      const db = c.env.DB;
      await enforceRateLimit(db, RATE_LIMITS.companySubmit, user.id, deps.now());
      const org = await getOrg(db, orgId);
      if (org.verification_level === null) {
        throw new ApiError(
          'domain_not_verified',
          'verify the primary domain (L0) before requesting company verification',
        );
      }
      if (org.verification_level !== 'L0') {
        throw new ApiError('conflict', `organization is already ${org.verification_level}`);
      }
      const body = c.req.valid('json');
      const id = createId('cv', {
        nowMs: () => deps.now().getTime(),
        randomBytes: deps.randomBytes,
      });
      try {
        await db.batch([
          db
            .prepare(
              "INSERT INTO company_verifications (id, org_id, submitted_data, status, submitted_by, created_at) VALUES (?1, ?2, ?3, 'pending', ?4, ?5)",
            )
            .bind(id, orgId, JSON.stringify(body), user.id, iso(deps.now())),
          auditStatement(db, deps, {
            actorId: user.id,
            action: 'company.submit',
            target: id,
            metadata: { org_id: orgId },
            ipHash: c.get('ipHash'),
          }),
        ]);
      } catch (error) {
        if (isUniqueViolation(error, 'company_verifications')) {
          throw new ApiError('conflict', 'a company verification request is already pending');
        }
        throw error;
      }
      const row = await db
        .prepare('SELECT * FROM company_verifications WHERE id = ?1')
        .bind(id)
        .first<CompanyVerificationRow>();
      if (row === null) {
        throw new ApiError('internal');
      }
      return c.json(toCompanyDto(row), 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/orgs/{orgId}/company-verifications',
      tags: ['company verification'],
      security: [{ session: [] }],
      request: { params: z.object({ orgId: OrgId }) },
      responses: {
        200: jsonContent(z.object({ items: z.array(CompanyVerificationSchema) }), 'Requests'),
        ...errorResponses(401, 404),
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid('param');
      await requireOrgRole(c, orgId, 'member');
      const { results } = await c.env.DB.prepare(
        'SELECT * FROM company_verifications WHERE org_id = ?1 ORDER BY created_at DESC LIMIT 50',
      )
        .bind(orgId)
        .all<CompanyVerificationRow>();
      return c.json({ items: results.map(toCompanyDto) }, 200);
    },
  );
}
