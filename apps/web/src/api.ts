/**
 * Typed client for the registry API (same origin). Errors arrive as RFC 9457 problems.
 */
export type Level = 'L0' | 'L1' | 'L2';
export type Status = 'active' | 'suspended' | 'revoked';

export interface Me {
  user: { id: string; github_login: string; role: 'builder' | 'admin' };
  csrf_token: string;
  organizations: Organization[];
}

export interface Organization {
  id: string;
  display_name: string;
  legal_name: string | null;
  primary_domain: string;
  country: string | null;
  registration_number: string | null;
  abuse_contact_email: string | null;
  verification_level: Level | null;
  status: Status;
  role?: 'owner' | 'member';
  created_at: string;
}

export interface Agent {
  id: string;
  org_id: string;
  name: string;
  description: string | null;
  homepage_url: string | null;
  cimd_url: string;
  issuer_url: string | null;
  level: Level | null;
  status: Status;
  effective_status: Status;
  cimd_document_sha256: string;
  cimd_checked_at: string;
  cimd_failing_since: string | null;
  cimd_changed_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface DomainVerification {
  id: string;
  domain: string;
  method: 'dns_txt' | 'well_known';
  status: 'pending' | 'verified' | 'expired' | 'lapsed';
  verified_at: string | null;
  last_checked_at: string | null;
  failing_since: string | null;
  expires_at: string;
}

export interface ChallengeInstructions {
  method: 'dns_txt' | 'well_known';
  record_name?: string;
  record_type?: 'TXT';
  url?: string;
  value: string;
}

export interface CompanyVerification {
  id: string;
  org_id: string;
  status: 'pending' | 'approved' | 'rejected';
  submitted_data: {
    legal_name: string;
    country: string;
    registration_number?: string;
    abuse_contact_email: string;
    evidence_url?: string;
    notes?: string;
  };
  review_notes: string | null;
  decided_at: string | null;
  created_at: string;
}

export interface DirectoryEntry {
  agent_id: string;
  name: string;
  description: string | null;
  homepage_url: string | null;
  cimd_url: string;
  issuer_url: string | null;
  level: Level;
  status: Status;
  org: { display_name: string; domain: string; country: string | null };
  updated_at: string;
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export interface Problem {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  errors?: { path: string; message: string }[];
}

export class ApiProblem extends Error {
  override readonly name = 'ApiProblem';
  readonly problem: Problem;

  constructor(problem: Problem) {
    super(problem.detail ?? problem.title);
    this.problem = problem;
  }

  get status(): number {
    return this.problem.status;
  }
}

let csrfToken = '';

/** Set by the session provider after GET /v1/me. */
export function setCsrfToken(token: string): void {
  csrfToken = token;
}

export interface RequestOptions {
  readonly idempotencyKey?: string;
}

function problemFrom(status: number, body: unknown): Problem {
  if (typeof body === 'object' && body !== null && 'title' in body) {
    return body as Problem;
  }
  return {
    type: 'about:blank',
    title: `Request failed (${String(status)})`,
    status,
    code: 'unknown',
  };
}

export async function api<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  options: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (method !== 'GET' && csrfToken !== '') {
    headers['x-csrf-token'] = csrfToken;
  }
  if (options.idempotencyKey !== undefined) {
    headers['idempotency-key'] = options.idempotencyKey;
  }
  const response = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  const parsed: unknown = text === '' ? null : JSON.parse(text);
  if (!response.ok) {
    throw new ApiProblem(problemFrom(response.status, parsed));
  }
  return parsed as T;
}

/** A fresh idempotency key for one user action. */
export function idempotencyKey(): string {
  return crypto.randomUUID();
}

/** Human-readable message for any thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiProblem) {
    const fields = error.problem.errors
      ?.map((issue) => `${issue.path.replace(/^\//, '')}: ${issue.message}`)
      .join('; ');
    return [error.problem.detail ?? error.problem.title, fields].filter(Boolean).join(' — ');
  }
  return error instanceof Error ? error.message : 'Something went wrong';
}
