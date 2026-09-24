import { createRoute, z, type OpenAPIHono } from '@hono/zod-openapi';
import { createId, FEED_PATHS, LOG_ENTRY_TYPES, normalizeLookupUrl } from '@agent-registry/spec';

import type { AppEnv } from '../context.ts';
import { worstStatus } from '../db/rows.ts';
import { decodeCursor, pageSize, toPage } from '../lib/pagination.ts';
import { ApiError } from '../lib/problem.ts';
import { enforceRateLimit, RATE_LIMITS } from '../lib/rate-limit.ts';
import { iso } from '../lib/time.ts';
import {
  AgentId,
  Email,
  errorResponses,
  jsonBody,
  jsonContent,
  LevelSchema,
  PageQuery,
  safeMultiline,
  safeText,
  StatusSchema,
  Timestamp,
} from './schemas.ts';

const DirectoryEntry = z
  .object({
    agent_id: AgentId,
    name: z.string(),
    description: z.string().nullable(),
    homepage_url: z.string().nullable(),
    cimd_url: z.string(),
    issuer_url: z.string().nullable(),
    level: LevelSchema,
    status: StatusSchema,
    org: z.object({ display_name: z.string(), domain: z.string(), country: z.string().nullable() }),
    updated_at: Timestamp,
  })
  .openapi('DirectoryEntry');

interface DirectoryRow {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly homepage_url: string | null;
  readonly cimd_url: string;
  readonly issuer_url: string | null;
  readonly status: 'active' | 'suspended' | 'revoked';
  readonly updated_at: string;
  readonly org_display_name: string;
  readonly org_domain: string;
  readonly org_country: string | null;
  readonly org_level: 'L0' | 'L1' | 'L2';
  readonly org_status: 'active' | 'suspended' | 'revoked';
}

const DIRECTORY_SELECT = `SELECT a.id, a.name, a.description, a.homepage_url, a.cimd_url, a.issuer_url, a.status, a.updated_at,
  o.display_name AS org_display_name, o.primary_domain AS org_domain, o.country AS org_country,
  o.verification_level AS org_level, o.status AS org_status
  FROM agents a JOIN organizations o ON o.id = a.org_id WHERE o.verification_level IS NOT NULL`;

/** SQL form of worstStatus(agent.status, org.status). */
const EFFECTIVE_STATUS_SQL = `(CASE WHEN a.status = 'revoked' OR o.status = 'revoked' THEN 'revoked'
  WHEN a.status = 'suspended' OR o.status = 'suspended' THEN 'suspended' ELSE 'active' END)`;

function toDirectoryEntry(row: DirectoryRow) {
  return {
    agent_id: row.id,
    name: row.name,
    description: row.description,
    homepage_url: row.homepage_url,
    cimd_url: row.cimd_url,
    issuer_url: row.issuer_url,
    level: row.org_level,
    status: worstStatus(row.status, row.org_status),
    org: { display_name: row.org_display_name, domain: row.org_domain, country: row.org_country },
    updated_at: row.updated_at,
  };
}

const AbuseBody = z.object({
  agent_id: AgentId.optional(),
  cimd_url: z.string().max(2048).optional(),
  category: z.enum(['impersonation', 'malicious_behaviour', 'spam', 'data_misuse', 'other']),
  description: safeMultiline(2000),
  reporter_contact: Email.optional(),
  /** Honeypot: humans never see this field; bots fill it. */
  website: z.string().max(200).optional(),
});

const LogEntrySchema = z
  .object({
    seq: z.number().int(),
    type: z.enum(LOG_ENTRY_TYPES),
    subject_id: z.string(),
    data: z.record(z.string(), z.unknown()),
    created_at: Timestamp,
    prev_hash: z.string(),
    entry_hash: z.string(),
  })
  .openapi('LogEntry');

const CheckpointSchema = z
  .object({
    seq: z.number().int(),
    root_hash: z.string(),
    signed_checkpoint: z.string(),
    created_at: Timestamp,
  })
  .openapi('LogCheckpoint');

const RegistryInfoSchema = z
  .object({
    environment: z.string(),
    root_public_jwk: z
      .object({ kty: z.literal('OKP'), crv: z.literal('Ed25519'), x: z.string() })
      .nullable(),
    feed: z.object({
      jws: z.string(),
      json: z.string(),
      status: z.string(),
      jwks: z.string(),
      checkpoint_latest: z.string(),
    }),
    note: z.string(),
  })
  .openapi('RegistryInfo');

export function registerPublicRoutes(app: OpenAPIHono<AppEnv>): void {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/registry-info',
      tags: ['public'],
      description:
        'Where the feed lives and which root key signs it. Pin the root key out-of-band in production.',
      responses: { 200: jsonContent(RegistryInfoSchema, 'Registry information') },
    }),
    (c) => {
      const config = c.get('config');
      return c.json(
        {
          environment: config.environment,
          root_public_jwk:
            config.rootPublicJwk === null
              ? null
              : { kty: 'OKP' as const, crv: 'Ed25519' as const, x: config.rootPublicJwk.x },
          feed: {
            jws: FEED_PATHS.jws,
            json: FEED_PATHS.json,
            status: FEED_PATHS.status,
            jwks: FEED_PATHS.jwks,
            checkpoint_latest: FEED_PATHS.checkpointLatest,
          },
          note: 'For verifiers, copy the root key from published documentation rather than trusting this response.',
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/log/checkpoints',
      tags: ['public'],
      description: 'Signed transparency-log checkpoints, newest first.',
      request: {
        query: z.object({
          before_seq: z.coerce.number().int().min(1).optional(),
          limit: z.coerce.number().int().min(1).max(100).default(20),
        }),
      },
      responses: {
        200: jsonContent(z.object({ items: z.array(CheckpointSchema) }), 'Checkpoints'),
      },
    }),
    async (c) => {
      const { before_seq: beforeSeq, limit } = c.req.valid('query');
      const { results } = await c.env.DB.prepare(
        'SELECT seq, root_hash, signed_checkpoint, created_at FROM log_checkpoints WHERE seq < ?1 ORDER BY seq DESC LIMIT ?2',
      )
        .bind(beforeSeq ?? Number.MAX_SAFE_INTEGER, limit)
        .all<z.infer<typeof CheckpointSchema>>();
      return c.json({ items: results }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/health',
      tags: ['public'],
      responses: {
        200: jsonContent(
          z.object({ ok: z.literal(true), environment: z.string() }),
          'Service is up',
        ),
      },
    }),
    (c) => c.json({ ok: true as const, environment: c.get('config').environment }, 200),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/directory',
      tags: ['public'],
      description: 'Public directory of registered agents whose organization has at least L0.',
      request: {
        query: PageQuery.extend({
          q: safeText(100).optional(),
          level: LevelSchema.optional(),
          status: StatusSchema.optional(),
        }),
      },
      responses: {
        200: jsonContent(
          z.object({ items: z.array(DirectoryEntry), next_cursor: z.string().nullable() }),
          'Directory page',
        ),
        ...errorResponses(400, 429),
      },
    }),
    async (c) => {
      const deps = c.get('deps');
      await enforceRateLimit(
        c.env.DB,
        RATE_LIMITS.publicRead,
        c.get('ipHash') ?? 'unknown',
        deps.now(),
      );
      const query = c.req.valid('query');
      const limit = pageSize(query.limit);
      const after = decodeCursor(query.cursor);
      const pattern =
        query.q === undefined ? null : `%${query.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
      const { results } = await c.env.DB.prepare(
        `${DIRECTORY_SELECT}
         AND (?1 IS NULL OR a.name LIKE ?1 ESCAPE '\\' OR o.display_name LIKE ?1 ESCAPE '\\' OR o.primary_domain LIKE ?1 ESCAPE '\\' OR a.cimd_url LIKE ?1 ESCAPE '\\')
         AND (?2 IS NULL OR o.verification_level = ?2)
         AND (?3 IS NULL OR ${EFFECTIVE_STATUS_SQL} = ?3)
         AND a.id > ?4 ORDER BY a.id LIMIT ?5`,
      )
        .bind(
          pattern,
          query.level ?? null,
          query.status ?? null,
          typeof after === 'string' ? after : '',
          limit + 1,
        )
        .all<DirectoryRow>();
      const page = toPage(results.map(toDirectoryEntry), limit, (entry) => entry.agent_id);
      return c.json({ items: page.items, next_cursor: page.next_cursor }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/directory/agents/{agentId}',
      tags: ['public'],
      request: { params: z.object({ agentId: AgentId }) },
      responses: { 200: jsonContent(DirectoryEntry, 'Directory entry'), ...errorResponses(404) },
    }),
    async (c) => {
      const { agentId } = c.req.valid('param');
      const row = await c.env.DB.prepare(`${DIRECTORY_SELECT} AND a.id = ?1`)
        .bind(agentId)
        .first<DirectoryRow>();
      if (row === null) {
        throw new ApiError('not_found', 'agent not found');
      }
      return c.json(toDirectoryEntry(row), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/abuse-reports',
      tags: ['public'],
      description:
        'Report abuse by a registered agent. Rate-limited; do not include request payloads or personal data. Supports Idempotency-Key.',
      request: { body: jsonBody(AbuseBody) },
      responses: {
        202: jsonContent(z.object({ id: z.string(), status: z.literal('received') }), 'Received'),
        ...errorResponses(404, 422, 429),
      },
    }),
    async (c) => {
      const deps = c.get('deps');
      const db = c.env.DB;
      const body = c.req.valid('json');
      const now = deps.now();
      await enforceRateLimit(db, RATE_LIMITS.abuseReportIp, c.get('ipHash') ?? 'unknown', now);
      await enforceRateLimit(db, RATE_LIMITS.abuseReportGlobal, 'global', now);
      const fakeId = createId('abr', { nowMs: () => now.getTime(), randomBytes: deps.randomBytes });
      if (body.website !== undefined && body.website !== '') {
        // Honeypot tripped: answer like success, store nothing.
        return c.json({ id: fakeId, status: 'received' as const }, 202);
      }
      let agentId = body.agent_id;
      if (agentId === undefined && body.cimd_url !== undefined) {
        const key = normalizeLookupUrl(body.cimd_url);
        const row = key.ok
          ? await db
              .prepare('SELECT id FROM agents WHERE cimd_lookup_key = ?1')
              .bind(key.value)
              .first<{ id: string }>()
          : null;
        agentId = row?.id;
      }
      if (agentId === undefined) {
        throw new ApiError(
          'validation_failed',
          'provide agent_id or the cimd_url of a registered agent',
        );
      }
      const exists = await db
        .prepare('SELECT 1 AS found FROM agents WHERE id = ?1')
        .bind(agentId)
        .first<{ found: number }>();
      if (exists === null) {
        throw new ApiError('not_found', 'agent not found');
      }
      await db
        .prepare(
          "INSERT INTO abuse_reports (id, agent_id, reporter_contact, category, description, status, reporter_ip_hash, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, 'open', ?6, ?7, ?7)",
        )
        .bind(
          fakeId,
          agentId,
          body.reporter_contact ?? null,
          body.category,
          body.description,
          c.get('ipHash'),
          iso(now),
        )
        .run();
      deps.logger.log('info', 'abuse.report_received', { id: fakeId, category: body.category });
      return c.json({ id: fakeId, status: 'received' as const }, 202);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/log/entries',
      tags: ['public'],
      description: 'Transparency-log entries in sequence order. Verify with `keys log:verify`.',
      request: {
        query: z.object({
          after_seq: z.coerce.number().int().min(0).default(0),
          limit: z.coerce.number().int().min(1).max(500).default(100),
        }),
      },
      responses: {
        200: jsonContent(
          z.object({ items: z.array(LogEntrySchema), next_after_seq: z.number().int().nullable() }),
          'Log entries',
        ),
        ...errorResponses(429),
      },
    }),
    async (c) => {
      await enforceRateLimit(
        c.env.DB,
        RATE_LIMITS.publicRead,
        c.get('ipHash') ?? 'unknown',
        c.get('deps').now(),
      );
      const { after_seq: afterSeq, limit } = c.req.valid('query');
      const { results } = await c.env.DB.prepare(
        'SELECT entry_json, prev_hash, entry_hash FROM log_entries WHERE seq > ?1 ORDER BY seq LIMIT ?2',
      )
        .bind(afterSeq, limit + 1)
        .all<{ entry_json: string; prev_hash: string; entry_hash: string }>();
      const items = results.slice(0, limit).map((row) => ({
        ...(JSON.parse(row.entry_json) as z.infer<typeof LogEntrySchema>),
        prev_hash: row.prev_hash,
        entry_hash: row.entry_hash,
      }));
      return c.json(
        { items, next_after_seq: results.length > limit ? (items.at(-1)?.seq ?? null) : null },
        200,
      );
    },
  );
}
