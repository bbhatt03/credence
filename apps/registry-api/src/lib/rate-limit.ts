import { ApiError } from './problem.ts';
import { iso } from './time.ts';

/** A named limit: at most `limit` events per `windowSeconds`. */
export interface RateLimitRule {
  readonly name: string;
  readonly limit: number;
  readonly windowSeconds: number;
}

/** Limits applied across the API (documented in docs/API.md). */
export const RATE_LIMITS = {
  authStart: { name: 'auth-start', limit: 20, windowSeconds: 600 },
  authCallback: { name: 'auth-callback', limit: 20, windowSeconds: 600 },
  devLogin: { name: 'dev-login', limit: 60, windowSeconds: 600 },
  orgCreate: { name: 'org-create', limit: 10, windowSeconds: 3600 },
  domainCreate: { name: 'domain-create', limit: 20, windowSeconds: 3600 },
  domainCheck: { name: 'domain-check', limit: 30, windowSeconds: 3600 },
  agentWrite: { name: 'agent-write', limit: 30, windowSeconds: 3600 },
  companySubmit: { name: 'company-submit', limit: 5, windowSeconds: 86_400 },
  abuseReportIp: { name: 'abuse-ip', limit: 5, windowSeconds: 3600 },
  abuseReportGlobal: { name: 'abuse-global', limit: 500, windowSeconds: 86_400 },
  publicRead: { name: 'public-read', limit: 600, windowSeconds: 60 },
} as const satisfies Record<string, RateLimitRule>;

/**
 * Fixed-window counter in D1 (free on every plan; ADR-0004 notes the Workers rate-limit binding's
 * free-plan availability is undocumented). Throws `rate_limited` with Retry-After when exceeded.
 */
export async function enforceRateLimit(
  db: D1Database,
  rule: RateLimitRule,
  subject: string,
  now: Date,
): Promise<void> {
  const windowStart = Math.floor(now.getTime() / 1000 / rule.windowSeconds) * rule.windowSeconds;
  const bucket = `${rule.name}:${subject}:${String(windowStart)}`;
  const expiresAt = iso(new Date((windowStart + rule.windowSeconds) * 1000));
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, count, expires_at) VALUES (?1, 1, ?2)
       ON CONFLICT (bucket) DO UPDATE SET count = count + 1
       RETURNING count`,
    )
    .bind(bucket, expiresAt)
    .first<{ count: number }>();
  const count = row?.count ?? 1;
  if (count > rule.limit) {
    const retryAfter = windowStart + rule.windowSeconds - Math.floor(now.getTime() / 1000);
    throw new ApiError('rate_limited', 'rate limit exceeded; try again later', {
      headers: { 'retry-after': String(Math.max(retryAfter, 1)) },
    });
  }
}

/** Delete expired counters (cron). */
export async function sweepRateLimits(db: D1Database, now: Date): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE expires_at < ?1').bind(iso(now)).run();
}
