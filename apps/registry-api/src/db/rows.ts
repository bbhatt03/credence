import type { Level, Status } from '@agent-registry/spec';

import { ApiError } from '../lib/problem.ts';

export interface OrgRow {
  readonly id: string;
  readonly display_name: string;
  readonly legal_name: string | null;
  readonly primary_domain: string;
  readonly country: string | null;
  readonly registration_number: string | null;
  readonly abuse_contact_email: string | null;
  readonly verification_level: Level | null;
  readonly status: Status;
  readonly created_by: string;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface AgentRow {
  readonly id: string;
  readonly org_id: string;
  readonly name: string;
  readonly description: string | null;
  readonly homepage_url: string | null;
  readonly cimd_url: string;
  readonly cimd_lookup_key: string;
  readonly issuer_url: string | null;
  readonly issuer_lookup_key: string | null;
  readonly jwks: string | null;
  readonly cimd_document_sha256: string;
  readonly cimd_checked_at: string;
  readonly cimd_failing_since: string | null;
  readonly cimd_changed_at: string | null;
  readonly status: Status;
  readonly revoked_at: string | null;
  readonly system_suspension_reason: 'cimd_unreachable' | 'domain_lapsed' | null;
  readonly created_by: string;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface DomainVerificationRow {
  readonly id: string;
  readonly org_id: string;
  readonly domain: string;
  readonly method: 'dns_txt' | 'well_known';
  readonly token_hash: string;
  readonly status: 'pending' | 'verified' | 'expired' | 'lapsed';
  readonly verified_at: string | null;
  readonly last_checked_at: string | null;
  readonly failing_since: string | null;
  readonly expires_at: string;
  readonly created_at: string;
  readonly updated_at: string;
}

const STATUS_SEVERITY: Record<Status, number> = { active: 0, suspended: 1, revoked: 2 };

/** The more severe of two statuses (an agent is never "more active" than its organization). */
export function worstStatus(a: Status, b: Status): Status {
  return STATUS_SEVERITY[a] >= STATUS_SEVERITY[b] ? a : b;
}

export function toOrgDto(row: OrgRow, role?: 'owner' | 'member') {
  return {
    id: row.id,
    display_name: row.display_name,
    legal_name: row.legal_name,
    primary_domain: row.primary_domain,
    country: row.country,
    registration_number: row.registration_number,
    abuse_contact_email: row.abuse_contact_email,
    verification_level: row.verification_level,
    status: row.status,
    ...(role === undefined ? {} : { role }),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function parseJwks(value: string | null): unknown {
  if (value === null) {
    return null;
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

export function toAgentDto(row: AgentRow, org: Pick<OrgRow, 'verification_level' | 'status'>) {
  return {
    id: row.id,
    org_id: row.org_id,
    name: row.name,
    description: row.description,
    homepage_url: row.homepage_url,
    cimd_url: row.cimd_url,
    issuer_url: row.issuer_url,
    jwks: parseJwks(row.jwks),
    level: org.verification_level,
    status: row.status,
    effective_status: worstStatus(row.status, org.status),
    cimd_document_sha256: row.cimd_document_sha256,
    cimd_checked_at: row.cimd_checked_at,
    cimd_failing_since: row.cimd_failing_since,
    cimd_changed_at: row.cimd_changed_at,
    revoked_at: row.revoked_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function toDomainDto(row: DomainVerificationRow) {
  return {
    id: row.id,
    org_id: row.org_id,
    domain: row.domain,
    method: row.method,
    status: row.status,
    verified_at: row.verified_at,
    last_checked_at: row.last_checked_at,
    failing_since: row.failing_since,
    expires_at: row.expires_at,
    created_at: row.created_at,
  };
}

export async function getOrg(db: D1Database, orgId: string): Promise<OrgRow> {
  const row = await db
    .prepare('SELECT * FROM organizations WHERE id = ?1')
    .bind(orgId)
    .first<OrgRow>();
  if (row === null) {
    throw new ApiError('not_found', 'organization not found');
  }
  return row;
}

export async function getAgent(db: D1Database, agentId: string): Promise<AgentRow> {
  const row = await db
    .prepare('SELECT * FROM agents WHERE id = ?1')
    .bind(agentId)
    .first<AgentRow>();
  if (row === null) {
    throw new ApiError('not_found', 'agent not found');
  }
  return row;
}

/** Verified domains of an organization (normalized). */
export async function verifiedDomains(db: D1Database, orgId: string): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT domain FROM domain_verifications WHERE org_id = ?1 AND status = 'verified'")
    .bind(orgId)
    .all<{ domain: string }>();
  return results.map((row) => row.domain);
}

/** True if a D1 error is a UNIQUE/PRIMARY KEY violation mentioning `needle`. */
export function isUniqueViolation(error: unknown, needle: string): boolean {
  return (
    error instanceof Error &&
    /UNIQUE constraint failed/i.test(error.message) &&
    error.message.includes(needle)
  );
}
