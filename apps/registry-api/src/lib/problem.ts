/**
 * RFC 9457 problem details. Every error response uses this shape; internals are never exposed.
 */
export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

export type ProblemCode =
  | 'bad_request'
  | 'validation_failed'
  | 'unauthenticated'
  | 'forbidden'
  | 'csrf_failed'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'upstream_failed'
  | 'domain_not_verified'
  | 'cimd_invalid'
  | 'misconfigured'
  | 'internal';

const TITLES: Record<ProblemCode, { status: number; title: string }> = {
  bad_request: { status: 400, title: 'Bad request' },
  validation_failed: { status: 422, title: 'Validation failed' },
  unauthenticated: { status: 401, title: 'Authentication required' },
  forbidden: { status: 403, title: 'Forbidden' },
  csrf_failed: { status: 403, title: 'Cross-site request rejected' },
  not_found: { status: 404, title: 'Not found' },
  conflict: { status: 409, title: 'Conflict' },
  rate_limited: { status: 429, title: 'Too many requests' },
  payload_too_large: { status: 413, title: 'Payload too large' },
  unsupported_media_type: { status: 415, title: 'Unsupported media type' },
  upstream_failed: { status: 502, title: 'Upstream check failed' },
  domain_not_verified: { status: 422, title: 'Domain not verified' },
  cimd_invalid: { status: 422, title: 'Client ID Metadata Document invalid' },
  misconfigured: { status: 503, title: 'Service misconfigured' },
  internal: { status: 500, title: 'Internal error' },
};

/** One field-level validation issue. */
export interface FieldIssue {
  readonly path: string;
  readonly message: string;
}

/** Problem body as serialized. */
export interface ProblemBody {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly code: ProblemCode;
  readonly detail?: string;
  readonly errors?: readonly FieldIssue[];
}

/** An error that maps directly to a problem response. `detail` must be safe to show to clients. */
export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly code: ProblemCode;
  readonly detail: string | undefined;
  readonly issues: readonly FieldIssue[] | undefined;
  readonly headers: Readonly<Record<string, string>>;

  constructor(
    code: ProblemCode,
    detail?: string,
    options: { issues?: readonly FieldIssue[]; headers?: Record<string, string> } = {},
  ) {
    super(detail ?? code);
    this.code = code;
    this.detail = detail;
    this.issues = options.issues;
    this.headers = options.headers ?? {};
  }

  get status(): number {
    return TITLES[this.code].status;
  }
}

/** Build a problem body. */
export function problemBody(
  code: ProblemCode,
  detail?: string,
  issues?: readonly FieldIssue[],
): ProblemBody {
  const { status, title } = TITLES[code];
  return {
    type: `urn:agent-registry:problem:${code}`,
    title,
    status,
    code,
    ...(detail === undefined ? {} : { detail }),
    ...(issues === undefined || issues.length === 0 ? {} : { errors: issues }),
  };
}

/** Build a problem+json Response. */
export function problemResponse(error: ApiError): Response {
  return new Response(JSON.stringify(problemBody(error.code, error.detail, error.issues)), {
    status: error.status,
    headers: {
      'content-type': PROBLEM_CONTENT_TYPE,
      'cache-control': 'no-store',
      ...error.headers,
    },
  });
}
