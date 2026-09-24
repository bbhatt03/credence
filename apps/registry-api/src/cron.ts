/**
 * Scheduled jobs (ADR-0004: two cron triggers per environment).
 *  - CRON_FEED  "*\/5 * * * *": small re-check batches, then publish the feed if dirty or near expiry.
 *  - CRON_DAILY "17 3 * * *":   sign a transparency-log checkpoint; delete expired sessions,
 *                               OAuth states, rate-limit and idempotency rows.
 */
import { sweepSessions } from './auth/session.ts';
import { parseConfig } from './config.ts';
import type { AppDeps } from './context.ts';
import { createProductionDeps } from './deps.ts';
import type { Env } from './env.ts';
import { sweepRateLimits } from './lib/rate-limit.ts';
import { iso } from './lib/time.ts';
import { createCheckpoint, publishFeed } from './services/feed.ts';
import { recheckAgents, reverifyDomains } from './services/rechecks.ts';

export const CRON_FEED = '*/5 * * * *';
export const CRON_DAILY = '17 3 * * *';

/** Run one cron tick. `depsOverride` lets tests inject a clock and a fake network. */
export async function runScheduled(
  cron: string,
  env: Env,
  now: Date,
  depsOverride?: AppDeps,
): Promise<void> {
  const parsed = parseConfig(env);
  if (!parsed.ok) {
    console.log(JSON.stringify({ level: 'error', event: 'cron.config_invalid' }));
    return;
  }
  const config = parsed.value;
  const deps = depsOverride ?? createProductionDeps(env, config);
  const step = async (name: string, run: () => Promise<unknown>): Promise<void> => {
    try {
      await run();
    } catch (error) {
      deps.logger.log('error', 'cron.step_failed', { step: name, error });
    }
  };
  if (cron === CRON_FEED) {
    await step('recheck_agents', () => recheckAgents(env, deps));
    await step('reverify_domains', () => reverifyDomains(env, deps));
    await step('publish_feed', () => publishFeed(env, config, deps));
    return;
  }
  if (cron === CRON_DAILY) {
    await step('checkpoint', () => createCheckpoint(env, config, deps));
    await step('sweep_sessions', () => sweepSessions(env.DB, now));
    await step('sweep_rate_limits', () => sweepRateLimits(env.DB, now));
    await step('sweep_idempotency', () =>
      env.DB.prepare('DELETE FROM idempotency_keys WHERE expires_at < ?1').bind(iso(now)).run(),
    );
    return;
  }
  deps.logger.log('warn', 'cron.unknown_schedule', { cron });
}
