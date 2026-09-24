import { createRoute, z, type OpenAPIHono } from '@hono/zod-openapi';
import { createId, normalizeDomain } from '@agent-registry/spec';

import { requireOrgRole } from '../auth/guards.ts';
import type { AppEnv } from '../context.ts';
import { getOrg, isUniqueViolation, toDomainDto, type DomainVerificationRow } from '../db/rows.ts';
import { hashToken, randomToken } from '../lib/crypto-utils.ts';
import { ApiError } from '../lib/problem.ts';
import { enforceRateLimit, RATE_LIMITS } from '../lib/rate-limit.ts';
import { DAY_MS, iso, isoAfter } from '../lib/time.ts';
import { auditStatement } from '../services/audit.ts';
import { challengeInstructions, checkDomainChallenge } from '../services/domain-verification.ts';
import { commitWithLog } from '../services/transparency-log.ts';
import {
  DomainVerificationId,
  DomainVerificationSchema,
  errorResponses,
  jsonBody,
  jsonContent,
  OrgId,
} from './schemas.ts';

const TOKEN_TTL_MS = 7 * DAY_MS;

const CreateBody = z.object({
  domain: z.string().min(3).max(254),
  method: z.enum(['dns_txt', 'well_known']),
});

const InstructionsSchema = z
  .object({
    method: z.enum(['dns_txt', 'well_known']),
    record_name: z.string().optional(),
    record_type: z.literal('TXT').optional(),
    url: z.string().optional(),
    value: z.string(),
  })
  .openapi('ChallengeInstructions');

const CreatedSchema = z.object({
  verification: DomainVerificationSchema,
  instructions: InstructionsSchema,
  note: z.string(),
});

const CheckResultSchema = z.object({
  verification: DomainVerificationSchema,
  result: z.enum(['verified', 'not_published', 'lookup_failed']),
});

export function registerDomainRoutes(app: OpenAPIHono<AppEnv>): void {
  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/orgs/{orgId}/domain-verifications',
      tags: ['domains'],
      security: [{ session: [] }],
      request: { params: z.object({ orgId: OrgId }), body: jsonBody(CreateBody) },
      responses: {
        201: jsonContent(CreatedSchema, 'Challenge created; publish the value, then call check'),
        ...errorResponses(401, 403, 404, 409, 422, 429),
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid('param');
      const { user } = await requireOrgRole(c, orgId, 'member');
      const deps = c.get('deps');
      await enforceRateLimit(c.env.DB, RATE_LIMITS.domainCreate, user.id, deps.now());
      const body = c.req.valid('json');
      const domain = normalizeDomain(body.domain);
      if (!domain.ok) {
        throw new ApiError('validation_failed', `domain: ${domain.error}`);
      }
      const db = c.env.DB;
      const taken = await db
        .prepare(
          "SELECT org_id FROM domain_verifications WHERE domain = ?1 AND status = 'verified'",
        )
        .bind(domain.value)
        .first<{ org_id: string }>();
      if (taken !== null) {
        throw new ApiError(
          'conflict',
          taken.org_id === orgId
            ? 'domain is already verified for this organization'
            : 'domain is verified by another organization; contact support',
        );
      }
      const token = randomToken(deps.randomBytes);
      const id = createId('dv', {
        nowMs: () => deps.now().getTime(),
        randomBytes: deps.randomBytes,
      });
      const now = deps.now();
      await db.batch([
        db
          .prepare(
            'INSERT INTO domain_verifications (id, org_id, domain, method, token_hash, status, expires_at, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)',
          )
          .bind(
            id,
            orgId,
            domain.value,
            body.method,
            await hashToken(token),
            'pending',
            isoAfter(now, TOKEN_TTL_MS),
            iso(now),
          ),
        auditStatement(db, deps, {
          actorId: user.id,
          action: 'domain.challenge_create',
          target: id,
          metadata: { org_id: orgId, method: body.method },
          ipHash: c.get('ipHash'),
        }),
      ]);
      const row = await db
        .prepare('SELECT * FROM domain_verifications WHERE id = ?1')
        .bind(id)
        .first<DomainVerificationRow>();
      if (row === null) {
        throw new ApiError('internal');
      }
      return c.json(
        {
          verification: toDomainDto(row),
          instructions: challengeInstructions(domain.value, body.method, token),
          note: 'The value is shown only once. Keep it published: the registry re-checks it daily.',
        },
        201,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/orgs/{orgId}/domain-verifications',
      tags: ['domains'],
      security: [{ session: [] }],
      request: { params: z.object({ orgId: OrgId }) },
      responses: {
        200: jsonContent(
          z.object({ items: z.array(DomainVerificationSchema) }),
          'Domain verifications',
        ),
        ...errorResponses(401, 404),
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid('param');
      await requireOrgRole(c, orgId, 'member');
      const { results } = await c.env.DB.prepare(
        'SELECT * FROM domain_verifications WHERE org_id = ?1 ORDER BY created_at DESC LIMIT 100',
      )
        .bind(orgId)
        .all<DomainVerificationRow>();
      return c.json({ items: results.map(toDomainDto) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/orgs/{orgId}/domain-verifications/{id}/check',
      tags: ['domains'],
      security: [{ session: [] }],
      description: 'Look up the challenge now. Supports Idempotency-Key.',
      request: { params: z.object({ orgId: OrgId, id: DomainVerificationId }) },
      responses: {
        200: jsonContent(CheckResultSchema, 'Check result'),
        ...errorResponses(401, 404, 409, 429),
      },
    }),
    async (c) => {
      const { orgId, id } = c.req.valid('param');
      const { user } = await requireOrgRole(c, orgId, 'member');
      const deps = c.get('deps');
      const db = c.env.DB;
      await enforceRateLimit(db, RATE_LIMITS.domainCheck, user.id, deps.now());
      const row = await db
        .prepare('SELECT * FROM domain_verifications WHERE id = ?1 AND org_id = ?2')
        .bind(id, orgId)
        .first<DomainVerificationRow>();
      if (row === null) {
        throw new ApiError('not_found', 'domain verification not found');
      }
      if (row.status === 'verified') {
        return c.json({ verification: toDomainDto(row), result: 'verified' as const }, 200);
      }
      const now = deps.now();
      if (row.status !== 'pending' || row.expires_at <= iso(now)) {
        await db
          .prepare(
            "UPDATE domain_verifications SET status = 'expired', updated_at = ?1 WHERE id = ?2 AND status = 'pending'",
          )
          .bind(iso(now), id)
          .run();
        throw new ApiError('conflict', 'this challenge has expired; create a new one');
      }
      const outcome = await checkDomainChallenge(row.domain, row.method, row.token_hash, deps);
      if (!outcome.found) {
        await db
          .prepare(
            'UPDATE domain_verifications SET last_checked_at = ?1, updated_at = ?1 WHERE id = ?2',
          )
          .bind(iso(now), id)
          .run();
        const fresh = { ...row, last_checked_at: iso(now) };
        return c.json({ verification: toDomainDto(fresh), result: outcome.reason }, 200);
      }
      const org = await getOrg(db, orgId);
      const becomesL0 = org.verification_level === null && row.domain === org.primary_domain;
      try {
        await commitWithLog(
          db,
          deps,
          () => [
            db
              .prepare(
                "UPDATE domain_verifications SET status = 'verified', verified_at = ?1, last_checked_at = ?1, failing_since = NULL, updated_at = ?1 WHERE id = ?2",
              )
              .bind(iso(now), id),
            ...(becomesL0
              ? [
                  db
                    .prepare(
                      "UPDATE organizations SET verification_level = 'L0', updated_at = ?1 WHERE id = ?2",
                    )
                    .bind(iso(now), orgId),
                ]
              : []),
            auditStatement(db, deps, {
              actorId: user.id,
              action: 'domain.verified',
              target: id,
              metadata: { org_id: orgId, domain_is_primary: row.domain === org.primary_domain },
              ipHash: c.get('ipHash'),
            }),
            ...(becomesL0
              ? [
                  auditStatement(db, deps, {
                    actorId: user.id,
                    action: 'org.level_change',
                    target: orgId,
                    metadata: { from: null, to: 'L0' },
                    ipHash: c.get('ipHash'),
                  }),
                ]
              : []),
          ],
          becomesL0
            ? [{ type: 'level_changed', subjectId: orgId, data: { from: null, to: 'L0' } }]
            : [],
        );
      } catch (error) {
        if (isUniqueViolation(error, 'domain_verifications')) {
          throw new ApiError(
            'conflict',
            'domain was verified by another organization in the meantime',
          );
        }
        throw error;
      }
      const updated = await db
        .prepare('SELECT * FROM domain_verifications WHERE id = ?1')
        .bind(id)
        .first<DomainVerificationRow>();
      return c.json(
        { verification: toDomainDto(updated ?? row), result: 'verified' as const },
        200,
      );
    },
  );
}
