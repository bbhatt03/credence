/**
 * Request/response schemas for the public API (zod + OpenAPI metadata).
 */
import { z } from '@hono/zod-openapi';
import { LEVELS, STATUSES } from '@agent-registry/spec';

// Control characters and Unicode bidi overrides are rejected in free text: they enable spoofing in
// listings (e.g. RLO making "gro.emca" render as "acme.org").
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const UNSAFE_TEXT = /[\u0000-\u0008\u000b-\u001f\u007f‪-‮⁦-⁩]/u;

/** Single-line, trimmed, length-capped text with no control or bidi-override characters. */
export function safeText(max: number): z.ZodType<string> {
  return z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine(
      (value) => !UNSAFE_TEXT.test(value) && !/[\r\n\t]/.test(value),
      'must not contain control or bidi characters',
    );
}

/** Multi-line text (newlines allowed). */
export function safeMultiline(max: number): z.ZodType<string> {
  return z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !UNSAFE_TEXT.test(value), 'must not contain control or bidi characters');
}

export const HttpsUrl = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      return new URL(value).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'must be an https URL');

export const Email = z.email().max(254);
export const Country = z.string().regex(/^[A-Z]{2}$/, 'ISO 3166-1 alpha-2, uppercase');
export const LevelSchema = z.enum(LEVELS).openapi('Level');
export const StatusSchema = z.enum(STATUSES).openapi('Status');
export const Timestamp = z.string().openapi({ example: '2026-01-01T00:00:00Z' });
export const OrgId = z
  .string()
  .regex(/^org_[0-9A-HJKMNP-TV-Z]{26}$/)
  .openapi({ example: 'org_01J0000000000000000000ACME' });
export const AgentId = z
  .string()
  .regex(/^agt_[0-9A-HJKMNP-TV-Z]{26}$/)
  .openapi({ example: 'agt_01J0000000000000000000ACME' });
export const DomainVerificationId = z.string().regex(/^dv_[0-9A-HJKMNP-TV-Z]{26}$/);
export const CompanyVerificationId = z.string().regex(/^cv_[0-9A-HJKMNP-TV-Z]{26}$/);
export const AbuseReportId = z.string().regex(/^abr_[0-9A-HJKMNP-TV-Z]{26}$/);

export const ProblemSchema = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    code: z.string(),
    detail: z.string().optional(),
    errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  })
  .openapi('Problem');

export const PageQuery = z.object({
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** Standard error responses for a route (documented in OpenAPI). */
export function errorResponses(
  ...statuses: readonly number[]
): Record<
  number,
  { description: string; content: { 'application/problem+json': { schema: typeof ProblemSchema } } }
> {
  const out: Record<
    number,
    {
      description: string;
      content: { 'application/problem+json': { schema: typeof ProblemSchema } };
    }
  > = {};
  for (const status of statuses) {
    out[status] = {
      description: 'Problem details (RFC 9457)',
      content: { 'application/problem+json': { schema: ProblemSchema } },
    };
  }
  return out;
}

export function jsonContent<T extends z.ZodType>(
  schema: T,
  description: string,
): { description: string; content: { 'application/json': { schema: T } } } {
  return { description, content: { 'application/json': { schema } } };
}

export function jsonBody<T extends z.ZodType>(
  schema: T,
): { content: { 'application/json': { schema: T } }; required: true } {
  return { content: { 'application/json': { schema } }, required: true };
}

export const OkSchema = z.object({ ok: z.literal(true) });

export const OrganizationSchema = z
  .object({
    id: OrgId,
    display_name: z.string(),
    legal_name: z.string().nullable(),
    primary_domain: z.string(),
    country: z.string().nullable(),
    registration_number: z.string().nullable(),
    abuse_contact_email: z.string().nullable(),
    verification_level: LevelSchema.nullable(),
    status: StatusSchema,
    role: z.enum(['owner', 'member']).optional(),
    created_at: Timestamp,
    updated_at: Timestamp,
  })
  .openapi('Organization');

export const AgentSchema = z
  .object({
    id: AgentId,
    org_id: OrgId,
    name: z.string(),
    description: z.string().nullable(),
    homepage_url: z.string().nullable(),
    cimd_url: z.string(),
    issuer_url: z.string().nullable(),
    jwks: z.unknown().nullable(),
    level: LevelSchema.nullable(),
    status: StatusSchema,
    effective_status: StatusSchema,
    cimd_document_sha256: z.string(),
    cimd_checked_at: Timestamp,
    cimd_failing_since: Timestamp.nullable(),
    cimd_changed_at: Timestamp.nullable(),
    revoked_at: Timestamp.nullable(),
    created_at: Timestamp,
    updated_at: Timestamp,
  })
  .openapi('Agent');

export const DomainVerificationSchema = z
  .object({
    id: DomainVerificationId,
    org_id: OrgId,
    domain: z.string(),
    method: z.enum(['dns_txt', 'well_known']),
    status: z.enum(['pending', 'verified', 'expired', 'lapsed']),
    verified_at: Timestamp.nullable(),
    last_checked_at: Timestamp.nullable(),
    failing_since: Timestamp.nullable(),
    expires_at: Timestamp,
    created_at: Timestamp,
  })
  .openapi('DomainVerification');

export const RevocationReason = z.enum([
  'key_compromise',
  'builder_request',
  'policy_violation',
  'abuse',
  'domain_lost',
  'other',
]);
