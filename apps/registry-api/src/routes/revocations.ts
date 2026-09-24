import { createRoute, z, type OpenAPIHono } from '@hono/zod-openapi';

import { requireAdmin, requireOrgRole, requireUser } from '../auth/guards.ts';
import type { AppEnv } from '../context.ts';
import { getAgent, getOrg } from '../db/rows.ts';
import { ApiError } from '../lib/problem.ts';
import { changeAgentStatus, changeOrgStatus } from '../services/status.ts';
import {
  AgentId,
  errorResponses,
  jsonBody,
  jsonContent,
  OkSchema,
  OrgId,
  RevocationReason,
  safeMultiline,
} from './schemas.ts';

const RevocationBody = z.discriminatedUnion('subject_type', [
  z.object({
    subject_type: z.literal('agent'),
    subject_id: AgentId,
    reason_code: RevocationReason,
    note: safeMultiline(1000).optional(),
  }),
  z.object({
    subject_type: z.literal('org'),
    subject_id: OrgId,
    reason_code: RevocationReason,
    note: safeMultiline(1000).optional(),
  }),
]);

export function registerRevocationRoutes(app: OpenAPIHono<AppEnv>): void {
  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/revocations',
      tags: ['revocations'],
      security: [{ session: [] }],
      description:
        'Permanently revoke an agent (organization owner or admin) or an organization (admin only). Revoked entries stay in the feed so verifiers deny them.',
      request: { body: jsonBody(RevocationBody) },
      responses: {
        200: jsonContent(OkSchema, 'Revoked'),
        ...errorResponses(401, 403, 404, 409, 422),
      },
    }),
    async (c) => {
      const user = requireUser(c);
      const body = c.req.valid('json');
      const db = c.env.DB;
      const deps = c.get('deps');
      const change = {
        to: 'revoked' as const,
        reasonCode: body.reason_code,
        note: body.note ?? null,
        actorId: user.id,
        ipHash: c.get('ipHash'),
      };
      if (body.subject_type === 'agent') {
        const agent = await getAgent(db, body.subject_id);
        if (user.role === 'admin') {
          await requireAdmin(c);
        } else {
          await requireOrgRole(c, agent.org_id, 'owner');
        }
        await changeAgentStatus(db, deps, agent, change);
      } else {
        if (user.role !== 'admin') {
          throw new ApiError('forbidden', 'only registry administrators can revoke organizations');
        }
        await requireAdmin(c);
        await changeOrgStatus(db, deps, await getOrg(db, body.subject_id), change);
      }
      return c.json({ ok: true as const }, 200);
    },
  );
}
