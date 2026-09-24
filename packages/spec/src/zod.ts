/**
 * zod schemas mirroring the wire formats, for the registry (validate-before-sign) and for JSON
 * Schema generation. The dependency-free guards in `guards.ts` are the verifier's source of truth;
 * shared fixtures in the tests keep both in agreement.
 * @packageDocumentation
 */
import { z } from 'zod';

import { FEED_VERSION, LEVELS, LOG_ENTRY_TYPES, PURPOSE, STATUSES } from './constants.ts';
import { isRfc3339UtcSeconds } from './time.ts';

const b64url32 = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'expected base64url 32 bytes');
const hexSha256 = z.string().regex(/^[0-9a-f]{64}$/, 'expected lowercase hex SHA-256');
const httpsUrl = z
  .string()
  .max(2048)
  .regex(/^https:\/\//, 'expected https URL');

/** RFC 3339 UTC timestamp with second precision. */
export const TimestampSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
  .refine(isRfc3339UtcSeconds, 'invalid calendar timestamp');

export const LevelSchema = z.enum(LEVELS);
export const StatusSchema = z.enum(STATUSES);
export const AgentIdSchema = z.string().regex(/^agt_[0-9A-HJKMNP-TV-Z]{26}$/);
export const OrgIdSchema = z.string().regex(/^org_[0-9A-HJKMNP-TV-Z]{26}$/);

export const Ed25519PublicJwkSchema = z.object({
  kty: z.literal('OKP'),
  crv: z.literal('Ed25519'),
  x: b64url32,
  kid: b64url32.optional(),
  use: z.literal('sig').optional(),
  alg: z.literal('EdDSA').optional(),
  d: z.never().optional(),
});

export const FeedOrgSchema = z.object({
  display_name: z.string().min(1).max(200),
  domain: z.string().min(1).max(253),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable(),
});

export const FeedAgentSchema = z.object({
  agent_id: AgentIdSchema,
  cimd_url: httpsUrl,
  issuer_url: httpsUrl.nullable(),
  org: FeedOrgSchema,
  level: LevelSchema,
  status: StatusSchema,
  updated_at: TimestampSchema,
});

export const LogCheckpointRefSchema = z.object({
  seq: z.number().int().min(1),
  root_hash: hexSha256,
});

export const FeedPayloadSchema = z
  .object({
    version: z.literal(FEED_VERSION),
    serial: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    issued_at: TimestampSchema,
    expires_at: TimestampSchema,
    log_checkpoint: LogCheckpointRefSchema.nullable(),
    agents: z.array(FeedAgentSchema).max(200_000),
  })
  .refine((feed) => Date.parse(feed.expires_at) > Date.parse(feed.issued_at), {
    message: 'expires_at must be after issued_at',
    path: ['expires_at'],
  });

export const KeyCertificationPayloadSchema = z
  .object({
    purpose: z.literal(PURPOSE.feedSigning),
    kid: b64url32,
    jwk: Ed25519PublicJwkSchema,
    not_before: TimestampSchema,
    not_after: TimestampSchema,
  })
  .refine((cert) => Date.parse(cert.not_after) > Date.parse(cert.not_before), {
    message: 'not_after must be after not_before',
    path: ['not_after'],
  });

export const KeyRevocationPayloadSchema = z.object({
  purpose: z.literal(PURPOSE.feedKeyRevocation),
  revoked_kids: z.array(b64url32).max(256),
  issued_at: TimestampSchema,
});

export const CheckpointPayloadSchema = z.object({
  seq: z.number().int().min(1),
  root_hash: hexSha256,
  issued_at: TimestampSchema,
});

export const FeedStatusSchema = z.object({
  serial: z.number().int().min(1),
  issued_at: TimestampSchema,
  expires_at: TimestampSchema,
  jws_sha256: hexSha256,
});

export const LogEntrySchema = z.object({
  seq: z.number().int().min(1),
  type: z.enum(LOG_ENTRY_TYPES),
  subject_id: z.string().min(1).max(128),
  data: z.record(z.string(), z.json()),
  created_at: TimestampSchema,
});

/** Schemas exported as JSON Schema documents (see `schemas/`). */
export const PUBLISHED_SCHEMAS = {
  'feed-payload': FeedPayloadSchema,
  'feed-agent': FeedAgentSchema,
  'feed-status': FeedStatusSchema,
  'key-certification': KeyCertificationPayloadSchema,
  'key-revocation': KeyRevocationPayloadSchema,
  'log-checkpoint': CheckpointPayloadSchema,
  'log-entry': LogEntrySchema,
} as const;

/** Render every published schema as a JSON Schema (draft 2020-12) object. */
export function toJsonSchemas(): Record<keyof typeof PUBLISHED_SCHEMAS, unknown> {
  const out = {} as Record<keyof typeof PUBLISHED_SCHEMAS, unknown>;
  for (const [name, schema] of Object.entries(PUBLISHED_SCHEMAS) as [
    keyof typeof PUBLISHED_SCHEMAS,
    z.ZodType,
  ][]) {
    out[name] = z.toJSONSchema(schema, { unrepresentable: 'any' });
  }
  return out;
}
