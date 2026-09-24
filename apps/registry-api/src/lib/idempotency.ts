import { sha256Hex } from '@agent-registry/crypto';
import type { MiddlewareHandler } from 'hono';

import type { AppEnv } from '../context.ts';
import { ApiError } from './problem.ts';
import { DAY_MS, iso, isoAfter } from './time.ts';

const KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,128}$/;

/**
 * `Idempotency-Key` support for POST endpoints with external effects (DNS lookups, CIMD fetches,
 * submissions). A repeated key from the same user on the same path replays the stored response for
 * 24 h instead of repeating the side effect. 5xx responses are not stored.
 */
export const idempotency: MiddlewareHandler<AppEnv> = async (c, next) => {
  const key = c.req.header('idempotency-key');
  if (c.req.method !== 'POST' || key === undefined) {
    await next();
    return;
  }
  if (!KEY_PATTERN.test(key)) {
    throw new ApiError(
      'bad_request',
      'Idempotency-Key must be 8-128 characters of [A-Za-z0-9_.:-]',
    );
  }
  const principal = c.get('auth')?.user.id ?? `ip:${c.get('ipHash') ?? 'unknown'}`;
  const keyHash = await sha256Hex(`${principal}|${c.req.method}|${c.req.path}|${key}`);
  const db = c.env.DB;
  const now = c.get('deps').now();
  const stored = await db
    .prepare(
      'SELECT status_code, body FROM idempotency_keys WHERE key_hash = ?1 AND expires_at > ?2',
    )
    .bind(keyHash, iso(now))
    .first<{ status_code: number; body: string }>();
  if (stored !== null) {
    c.res = new Response(stored.body, {
      status: stored.status_code,
      headers: {
        'content-type': 'application/json',
        'idempotent-replayed': 'true',
        'cache-control': 'no-store',
      },
    });
    return;
  }
  await next();
  if (c.res.status < 500) {
    const body = await c.res.clone().text();
    await db
      .prepare(
        'INSERT OR IGNORE INTO idempotency_keys (key_hash, status_code, body, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5)',
      )
      .bind(keyHash, c.res.status, body, isoAfter(now, DAY_MS), iso(now))
      .run();
  }
};
