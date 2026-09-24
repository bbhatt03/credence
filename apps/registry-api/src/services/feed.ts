/**
 * Trust-feed generation and publication (SPEC §5). The feed is rebuilt from D1, validated, signed
 * with the active feed key and written to R2 in dependency order: JWKS first (so the signing key is
 * discoverable), then the feed, then the status pointer that tells verifiers a new serial exists.
 */
import { sha256Hex, signCheckpoint, signFeed } from '@agent-registry/crypto';
import {
  FEED_PATHS,
  FEED_VERSION,
  type FeedAgent,
  type FeedPayload,
  type FeedStatus,
  type Level,
  type Status,
} from '@agent-registry/spec';

import type { Config } from '../config.ts';
import type { AppDeps } from '../context.ts';
import { worstStatus } from '../db/rows.ts';
import { DAY_MS, iso, isoAfter } from '../lib/time.ts';
import { buildJwks, loadFeedKeys, syncSigningKeys, type FeedKeys } from './signing-keys.ts';

/** Revoked entries stay in the feed this long so verifiers with cached state learn about them. */
export const REVOKED_RETENTION_MS = 30 * DAY_MS;
/**
 * Above this many agents, signing the feed inside a request risks the Workers Free 10 ms CPU limit
 * (measured ≈ 3.7 ms per 1,000 agents for validate + JCS + sign; ADR-0004 addendum).
 */
export const FREE_PLAN_AGENT_BUDGET = 1500;
/** A publisher holds the lease at most this long. */
const LEASE_MS = 60_000;

/** R2 object keys (no leading slash). */
export const OBJECT_KEYS = {
  feedJws: FEED_PATHS.jws.slice(1),
  feedJson: FEED_PATHS.json.slice(1),
  status: FEED_PATHS.status.slice(1),
  jwks: FEED_PATHS.jwks.slice(1),
  checkpointLatest: FEED_PATHS.checkpointLatest.slice(1),
  checkpointPrefix: FEED_PATHS.checkpointPrefix.slice(1),
} as const;

/**
 * Cache-Control per object. Stored as R2 object metadata so the R2 custom domain (production feed
 * origin, served by Cloudflare's CDN without touching the Worker) and the Worker's own routes send
 * identical headers.
 */
export const CACHE_CONTROL = {
  feedJws: 'public, max-age=60, stale-if-error=86400',
  feedJson: 'public, max-age=60',
  status: 'public, max-age=30',
  jwks: 'public, max-age=300',
  checkpointLatest: 'public, max-age=60',
  checkpointNumbered: 'public, max-age=31536000, immutable',
} as const;

interface FeedRow {
  readonly id: string;
  readonly cimd_url: string;
  readonly issuer_url: string | null;
  readonly status: Status;
  readonly revoked_at: string | null;
  readonly updated_at: string;
  readonly org_display_name: string;
  readonly org_domain: string;
  readonly org_country: string | null;
  readonly org_level: Level;
  readonly org_status: Status;
  readonly org_updated_at: string;
}

/** Agents to publish: every agent of an org with a level, except long-revoked ones. */
export async function selectFeedAgents(db: D1Database, now: Date): Promise<FeedAgent[]> {
  const { results } = await db
    .prepare(
      `SELECT a.id, a.cimd_url, a.issuer_url, a.status, a.revoked_at, a.updated_at,
         o.display_name AS org_display_name, o.primary_domain AS org_domain, o.country AS org_country,
         o.verification_level AS org_level, o.status AS org_status, o.updated_at AS org_updated_at
       FROM agents a JOIN organizations o ON o.id = a.org_id
       WHERE o.verification_level IS NOT NULL AND (a.status != 'revoked' OR a.revoked_at > ?1)
       ORDER BY a.id`,
    )
    .bind(iso(new Date(now.getTime() - REVOKED_RETENTION_MS)))
    .all<FeedRow>();
  return results.map((row) => ({
    agent_id: row.id,
    cimd_url: row.cimd_url,
    issuer_url: row.issuer_url,
    org: { display_name: row.org_display_name, domain: row.org_domain, country: row.org_country },
    level: row.org_level,
    status: worstStatus(row.status, row.org_status),
    updated_at: row.updated_at > row.org_updated_at ? row.updated_at : row.org_updated_at,
  }));
}

interface FeedStateRow {
  readonly serial: number;
  readonly dirty: number;
  readonly change_counter: number;
  readonly published_change_counter: number;
  readonly expires_at: string | null;
}

export type PublishOutcome =
  | { readonly published: true; readonly serial: number; readonly agents: number }
  | { readonly published: false; readonly reason: 'clean' | 'lease_held' | 'no_key' };

export interface PublishOptions {
  /** Publish even if nothing changed (safety net before expiry). */
  readonly force?: boolean;
}

async function acquireLease(db: D1Database, now: Date): Promise<boolean> {
  const row = await db
    .prepare(
      'UPDATE feed_state SET publishing_until = ?1 WHERE id = 1 AND publishing_until <= ?2 RETURNING id',
    )
    .bind(isoAfter(now, LEASE_MS), iso(now))
    .first<{ id: number }>();
  return row !== null;
}

async function releaseLease(db: D1Database): Promise<void> {
  await db
    .prepare("UPDATE feed_state SET publishing_until = '1970-01-01T00:00:00Z' WHERE id = 1")
    .run();
}

/** True when the published feed needs regeneration (changes pending, never published, or near expiry). */
export function needsPublish(state: FeedStateRow, now: Date, lifetimeSeconds: number): boolean {
  if (
    state.dirty === 1 ||
    state.change_counter !== state.published_change_counter ||
    state.expires_at === null
  ) {
    return true;
  }
  // Refresh once 75 % of the lifetime has passed, well before verifiers consider the feed expired.
  return Date.parse(state.expires_at) - now.getTime() < lifetimeSeconds * 1000 * 0.25;
}

async function publishObject(
  bucket: R2Bucket,
  key: string,
  body: string,
  contentType: string,
  cacheControl: string,
): Promise<void> {
  await bucket.put(key, body, { httpMetadata: { contentType, cacheControl } });
}

/**
 * Build, sign and publish the feed if needed. Safe to call concurrently: a D1 lease admits one
 * publisher, and the change counter ensures changes that land mid-publish keep the feed dirty.
 */
export async function publishFeed(
  env: { readonly DB: D1Database; readonly FEED_BUCKET: R2Bucket },
  config: Config,
  deps: AppDeps,
  options: PublishOptions = {},
): Promise<PublishOutcome> {
  const db = env.DB;
  const now = deps.now();
  const state = await db
    .prepare(
      'SELECT serial, dirty, change_counter, published_change_counter, expires_at FROM feed_state WHERE id = 1',
    )
    .first<FeedStateRow>();
  if (state === null) {
    throw new Error('feed_state row missing');
  }
  if (options.force !== true && !needsPublish(state, now, config.feedLifetimeSeconds)) {
    return { published: false, reason: 'clean' };
  }
  let keys: FeedKeys;
  try {
    keys = await loadFeedKeys(config, now);
  } catch (error) {
    deps.logger.log('error', 'feed.no_usable_key', { error });
    return { published: false, reason: 'no_key' };
  }
  if (!(await acquireLease(db, now))) {
    return { published: false, reason: 'lease_held' };
  }
  try {
    await syncSigningKeys(db, deps, keys);
    const counterRow = await db
      .prepare('SELECT change_counter FROM feed_state WHERE id = 1')
      .first<{ change_counter: number }>();
    const coveredCounter = counterRow?.change_counter ?? state.change_counter;
    const head = await db
      .prepare('SELECT seq, entry_hash FROM log_entries ORDER BY seq DESC LIMIT 1')
      .first<{ seq: number; entry_hash: string }>();
    const agents = await selectFeedAgents(db, now);
    if (agents.length > FREE_PLAN_AGENT_BUDGET) {
      deps.logger.log('warn', 'feed.near_cpu_budget', {
        agents: agents.length,
        budget: FREE_PLAN_AGENT_BUDGET,
      });
    }
    const serialRow = await db
      .prepare('UPDATE feed_state SET serial = serial + 1 WHERE id = 1 RETURNING serial')
      .first<{ serial: number }>();
    const serial = serialRow?.serial ?? state.serial + 1;
    const payload: FeedPayload = {
      version: FEED_VERSION,
      serial,
      issued_at: iso(now),
      expires_at: isoAfter(now, config.feedLifetimeSeconds * 1000),
      log_checkpoint: head === null ? null : { seq: head.seq, root_hash: head.entry_hash },
      agents,
    };
    const jws = await signFeed(payload, keys.active);
    const status: FeedStatus = {
      serial,
      issued_at: payload.issued_at,
      expires_at: payload.expires_at,
      jws_sha256: await sha256Hex(jws),
    };
    const jwks = await buildJwks(db, now, config.keyRevocations);
    await publishObject(
      env.FEED_BUCKET,
      OBJECT_KEYS.jwks,
      JSON.stringify(jwks),
      'application/jwk-set+json',
      CACHE_CONTROL.jwks,
    );
    await publishObject(
      env.FEED_BUCKET,
      OBJECT_KEYS.feedJws,
      jws,
      'application/jose',
      CACHE_CONTROL.feedJws,
    );
    await publishObject(
      env.FEED_BUCKET,
      OBJECT_KEYS.feedJson,
      `${JSON.stringify(payload, null, 2)}\n`,
      'application/json',
      CACHE_CONTROL.feedJson,
    );
    await publishObject(
      env.FEED_BUCKET,
      OBJECT_KEYS.status,
      JSON.stringify(status),
      'application/json',
      CACHE_CONTROL.status,
    );
    await db
      .prepare(
        `UPDATE feed_state SET published_change_counter = ?1, dirty = CASE WHEN change_counter = ?1 THEN 0 ELSE 1 END,
           issued_at = ?2, expires_at = ?3, jws_sha256 = ?4, updated_at = ?2 WHERE id = 1`,
      )
      .bind(coveredCounter, payload.issued_at, payload.expires_at, status.jws_sha256)
      .run();
    deps.logger.log('info', 'feed.published', { serial, agents: agents.length });
    return { published: true, serial, agents: agents.length };
  } finally {
    await releaseLease(db);
  }
}

/**
 * Sign a checkpoint of the transparency-log head if it advanced since the last checkpoint, and
 * publish it to R2 (numbered + latest). Returns the new checkpoint seq, or null if nothing to do.
 */
export async function createCheckpoint(
  env: { readonly DB: D1Database; readonly FEED_BUCKET: R2Bucket },
  config: Config,
  deps: AppDeps,
): Promise<number | null> {
  const db = env.DB;
  const head = await db
    .prepare('SELECT seq, entry_hash FROM log_entries ORDER BY seq DESC LIMIT 1')
    .first<{ seq: number; entry_hash: string }>();
  if (head === null) {
    return null;
  }
  const last = await db
    .prepare('SELECT seq FROM log_checkpoints ORDER BY seq DESC LIMIT 1')
    .first<{ seq: number }>();
  if (last !== null && last.seq >= head.seq) {
    return null;
  }
  const now = deps.now();
  const keys = await loadFeedKeys(config, now);
  const jws = await signCheckpoint(
    { seq: head.seq, root_hash: head.entry_hash, issued_at: iso(now) },
    keys.active,
  );
  await db
    .prepare(
      'INSERT OR IGNORE INTO log_checkpoints (seq, root_hash, signed_checkpoint, created_at) VALUES (?1, ?2, ?3, ?4)',
    )
    .bind(head.seq, head.entry_hash, jws, iso(now))
    .run();
  await env.FEED_BUCKET.put(`${OBJECT_KEYS.checkpointPrefix}${String(head.seq)}.jws`, jws, {
    httpMetadata: {
      contentType: 'application/jose',
      cacheControl: CACHE_CONTROL.checkpointNumbered,
    },
  });
  await env.FEED_BUCKET.put(OBJECT_KEYS.checkpointLatest, jws, {
    httpMetadata: { contentType: 'application/jose', cacheControl: CACHE_CONTROL.checkpointLatest },
  });
  await db
    .prepare('UPDATE feed_state SET log_checkpoint_seq = ?1 WHERE id = 1')
    .bind(head.seq)
    .run();
  deps.logger.log('info', 'log.checkpoint', { seq: head.seq });
  return head.seq;
}
