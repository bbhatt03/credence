/**
 * Feed signing keys (SPEC §5.5, ADR-0005). Private keys come only from Workers secrets; their
 * certifications are verified against the pinned root before use. Public halves are mirrored into
 * `signing_keys` so JWKS keeps recently retired keys (needed to verify older checkpoints).
 */
import {
  computeKid,
  verifyFeedKeyCertification,
  verifyKeyRevocations,
  type FeedSigningKey,
  type KeyedPublicJwk,
} from '@agent-registry/crypto';
import type { FeedJwks, KeyState } from '@agent-registry/spec';

import type { Config, ConfiguredFeedKey } from '../config.ts';
import type { AppDeps } from '../context.ts';
import { iso } from '../lib/time.ts';
import { auditStatement } from './audit.ts';
import { commitWithLog } from './transparency-log.ts';

/** A usable feed key: verified certification, not revoked, currently valid. */
export interface ActiveFeedKey extends FeedSigningKey {
  readonly publicJwk: KeyedPublicJwk;
  readonly certification: string;
  readonly notBefore: Date;
  readonly notAfter: Date;
}

export class FeedKeyError extends Error {
  override readonly name = 'FeedKeyError';
}

/**
 * Verify a configured key's certification against the root and bind it to the private key.
 * With `now`, the certification must be valid at that instant; without, only the binding is checked.
 */
async function verifyConfigured(
  config: Config,
  key: ConfiguredFeedKey,
  revoked: ReadonlySet<string>,
  now?: Date,
): Promise<ActiveFeedKey> {
  if (config.rootPublicJwk === null) {
    throw new FeedKeyError('ROOT_PUBLIC_JWK is not configured');
  }
  const cert = await verifyFeedKeyCertification(key.certification, {
    rootPublicJwk: config.rootPublicJwk,
    ...(now === undefined ? {} : { now }),
  });
  const kid = await computeKid(key.privateJwk);
  if (kid !== cert.kid) {
    throw new FeedKeyError('feed signing key does not match its certification');
  }
  if (revoked.has(kid)) {
    throw new FeedKeyError('feed signing key is revoked by the root');
  }
  return {
    privateJwk: key.privateJwk,
    kid,
    publicJwk: cert.jwk,
    certification: key.certification,
    notBefore: cert.notBefore,
    notAfter: cert.notAfter,
  };
}

/** Revoked kids from the configured root-signed revocation list (empty if none). */
export async function configuredRevocations(config: Config): Promise<ReadonlySet<string>> {
  if (config.keyRevocations === null || config.rootPublicJwk === null) {
    return new Set();
  }
  const payload = await verifyKeyRevocations(config.keyRevocations, {
    rootPublicJwk: config.rootPublicJwk,
  });
  return new Set(payload.revoked_kids);
}

/** The keys the Worker can sign with right now. */
export interface FeedKeys {
  readonly active: ActiveFeedKey;
  readonly next: ActiveFeedKey | null;
}

/**
 * Load and verify configured keys. Throws FeedKeyError when no usable active key exists — the
 * registry then stops publishing (verifiers keep their last good feed until it expires) rather than
 * publishing something unverifiable.
 */
export async function loadFeedKeys(config: Config, now: Date): Promise<FeedKeys> {
  if (config.feedKeys.active === null) {
    throw new FeedKeyError('no feed signing key configured');
  }
  const revoked = await configuredRevocations(config);
  const active = await verifyConfigured(config, config.feedKeys.active, revoked, now);
  let next: ActiveFeedKey | null = null;
  if (config.feedKeys.next !== null) {
    // The next key may be certified to start in the future; it only has to be bound, unrevoked and unexpired.
    const candidate = await verifyConfigured(config, config.feedKeys.next, revoked).catch(
      () => null,
    );
    next = candidate !== null && candidate.notAfter.getTime() > now.getTime() ? candidate : null;
  }
  return { active, next };
}

interface SigningKeyRow {
  readonly kid: string;
  readonly public_jwk: string;
  readonly status: KeyState;
  readonly not_before: string;
  readonly not_after: string;
  readonly root_certification: string;
}

/**
 * Mirror the configured keys into `signing_keys`: upsert active/next, retire anything else, and
 * log a `key_rotation` entry when the active key changes.
 */
export async function syncSigningKeys(
  db: D1Database,
  deps: AppDeps,
  keys: FeedKeys,
): Promise<void> {
  const { results } = await db
    .prepare('SELECT kid, status FROM signing_keys')
    .all<{ kid: string; status: KeyState }>();
  const previousActive = results.find((row) => row.status === 'active')?.kid ?? null;
  const desired = new Map<string, { key: ActiveFeedKey; status: KeyState }>([
    [keys.active.kid, { key: keys.active, status: 'active' }],
  ]);
  if (keys.next !== null && keys.next.kid !== keys.active.kid) {
    desired.set(keys.next.kid, { key: keys.next, status: 'next' });
  }
  const unchanged =
    results.filter((row) => row.status !== 'retired').length === desired.size &&
    results.every((row) => (desired.get(row.kid)?.status ?? 'retired') === row.status);
  if (unchanged && results.some((row) => row.kid === keys.active.kid)) {
    return;
  }
  const now = iso(deps.now());
  const statements = (): D1PreparedStatement[] => [
    db
      .prepare(
        "UPDATE signing_keys SET status = 'retired', updated_at = ?1 WHERE status != 'retired'",
      )
      .bind(now),
    ...[...desired.values()].map(({ key, status }) =>
      db
        .prepare(
          `INSERT INTO signing_keys (kid, public_jwk, status, not_before, not_after, root_certification, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
           ON CONFLICT (kid) DO UPDATE SET status = excluded.status, root_certification = excluded.root_certification,
             not_before = excluded.not_before, not_after = excluded.not_after, updated_at = excluded.updated_at`,
        )
        .bind(
          key.kid,
          JSON.stringify(key.publicJwk),
          status,
          iso(key.notBefore),
          iso(key.notAfter),
          key.certification,
          now,
        ),
    ),
    auditStatement(db, deps, {
      actorId: null,
      action: 'keys.sync',
      target: keys.active.kid,
      metadata: { previous_active: previousActive },
      ipHash: null,
    }),
  ];
  if (previousActive !== keys.active.kid) {
    await commitWithLog(db, deps, statements, [
      {
        type: 'key_rotation',
        subjectId: keys.active.kid,
        data: {
          kid: keys.active.kid,
          previous_kid: previousActive,
          not_after: iso(keys.active.notAfter),
        },
      },
    ]);
  } else {
    await db.batch(statements());
  }
}

/** Build the published JWKS: active, next, and retired keys whose certification has not expired. */
export async function buildJwks(
  db: D1Database,
  now: Date,
  keyRevocations: string | null,
): Promise<FeedJwks> {
  const { results } = await db
    .prepare(
      "SELECT kid, public_jwk, status, not_before, not_after, root_certification FROM signing_keys WHERE not_after > ?1 ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'next' THEN 1 ELSE 2 END, kid",
    )
    .bind(iso(now))
    .all<SigningKeyRow>();
  const keys: FeedJwks['keys'][number][] = [];
  const certifications: Record<string, string> = {};
  const status: Record<string, KeyState> = {};
  for (const row of results.slice(0, 16)) {
    const jwk = JSON.parse(row.public_jwk) as FeedJwks['keys'][number];
    keys.push({ kty: 'OKP', crv: 'Ed25519', x: jwk.x, kid: row.kid, use: 'sig', alg: 'EdDSA' });
    certifications[row.kid] = row.root_certification;
    status[row.kid] = row.status;
  }
  return {
    keys,
    certifications,
    status,
    ...(keyRevocations === null ? {} : { key_revocations: keyRevocations }),
  };
}
