/**
 * Registry API Worker entry point.
 */
import { createApp } from './app.ts';
import { runScheduled } from './cron.ts';
import type { Env } from './env.ts';

const app = createApp();

export default {
  fetch: app.fetch,
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    ctx.waitUntil(runScheduled(controller.cron, env, new Date(controller.scheduledTime)));
  },
} satisfies ExportedHandler<Env>;
