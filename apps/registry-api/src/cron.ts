/**
 * Scheduled jobs (ADR-0004: two cron triggers per environment).
 *  - "*\/5 * * * *": feed safety net (M3)
 *  - "17 3 * * *": daily housekeeping — expired sessions/OAuth states/rate-limit/idempotency rows
 */
import { sweepSessions } from './auth/session.ts';
import { parseConfig } from './config.ts';
import type { Env } from './env.ts';
import { sweepRateLimits } from './lib/rate-limit.ts';
import { iso } from './lib/time.ts';

export const CRON_FEED = '*/5 * * * *';
export const CRON_DAILY = '17 3 * * *';

export async function runScheduled(cron: string, env: Env, now: Date): Promise<void> {
  const config = parseConfig(env);
  if (!config.ok) {
    console.log(JSON.stringify({ level: 'error', event: 'cron.config_invalid' }));
    return;
  }
  if (cron === CRON_DAILY) {
    await sweepSessions(env.DB, now);
    await sweepRateLimits(env.DB, now);
    await env.DB.prepare('DELETE FROM idempotency_keys WHERE expires_at < ?1').bind(iso(now)).run();
  }
}
