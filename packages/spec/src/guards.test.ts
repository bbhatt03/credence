import { describe, expect, it } from 'vitest';

import {
  INVALID_CERT_MUTATIONS,
  INVALID_FEED_MUTATIONS,
  ROOT_KID,
  ROOT_X,
  validAgent,
  validCertification,
  validFeed,
} from './fixtures.test-helpers.ts';
import {
  GUARD_LIMITS,
  isRecord,
  parseCheckpointPayload,
  parseEd25519PublicJwk,
  parseFeedAgent,
  parseFeedJwks,
  parseFeedPayload,
  parseFeedStatus,
  parseKeyCertificationPayload,
  parseKeyRevocationPayload,
  parseLogEntry,
} from './guards.ts';
import {
  CheckpointPayloadSchema,
  FeedPayloadSchema,
  FeedStatusSchema,
  KeyCertificationPayloadSchema,
  KeyRevocationPayloadSchema,
  LogEntrySchema,
} from './zod.ts';

describe('parseFeedPayload', () => {
  it('accepts a valid feed and returns a fresh object with only known fields', () => {
    const input = { ...validFeed(), extra: 'ignored' };

    const result = parseFeedPayload(input);

    expect(result.ok).toBe(true);
    expect(result.ok && result.value).toEqual(validFeed());
    expect(result.ok && result.value).not.toBe(input);
  });

  it('accepts a null checkpoint, issuer URLs and an empty agent list', () => {
    const feed = validFeed();
    feed['log_checkpoint'] = null;
    feed['agents'] = [
      {
        ...validAgent(),
        issuer_url: 'https://issuer.acme.com',
        org: { display_name: 'A', domain: 'a.com', country: null },
      },
    ];

    expect(parseFeedPayload(feed).ok).toBe(true);
    expect(parseFeedPayload({ ...validFeed(), agents: [] }).ok).toBe(true);
  });

  it('agrees with the zod schema on the valid fixture', () => {
    expect(FeedPayloadSchema.safeParse(validFeed()).success).toBe(true);
  });

  it.each(INVALID_FEED_MUTATIONS)('rejects: %s (and zod agrees)', (_label, mutate) => {
    const feed = validFeed();
    mutate(feed);

    const result = parseFeedPayload(feed);

    expect(result.ok).toBe(false);
    expect(FeedPayloadSchema.safeParse(feed).success).toBe(false);
  });

  it.each([null, [], 'feed', 42])('rejects non-object %j', (value) => {
    expect(parseFeedPayload(value).ok).toBe(false);
  });

  it('reports a JSON path for nested errors', () => {
    const feed = validFeed();
    feed['agents'] = [validAgent(), { ...validAgent(), level: 'L9' }];

    const result = parseFeedPayload(feed);

    expect(result).toEqual({
      ok: false,
      error: { path: '/agents/1/level', message: 'expected one of L0, L1, L2' },
    });
  });

  it('rejects feeds with more agents than the limit before parsing entries', () => {
    const feed = validFeed();
    feed['agents'] = new Array<unknown>(GUARD_LIMITS.maxAgents + 1);

    const result = parseFeedPayload(feed);

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.path).toBe('/agents');
  });

  it('does not treat inherited properties as fields', () => {
    const proto = { version: 1 };
    const feed = Object.assign(Object.create(proto) as Record<string, unknown>, validFeed());
    delete feed['version'];

    expect(parseFeedPayload(feed).ok).toBe(false);
  });
});

describe('parseFeedAgent', () => {
  it('uses an empty base path by default', () => {
    expect(parseFeedAgent({})).toEqual({
      ok: false,
      error: { path: '/agent_id', message: 'expected agt_ + ULID' },
    });
  });
});

describe('parseEd25519PublicJwk', () => {
  it('accepts optional kid/use/alg and drops unknown members', () => {
    const result = parseEd25519PublicJwk({
      kty: 'OKP',
      crv: 'Ed25519',
      x: ROOT_X,
      kid: ROOT_KID,
      use: 'sig',
      alg: 'EdDSA',
      ext: true,
    });

    expect(result).toEqual({
      ok: true,
      value: { kty: 'OKP', crv: 'Ed25519', x: ROOT_X, kid: ROOT_KID, use: 'sig', alg: 'EdDSA' },
    });
  });

  it('rejects a malformed kid', () => {
    expect(parseEd25519PublicJwk({ kty: 'OKP', crv: 'Ed25519', x: ROOT_X, kid: 'x' }).ok).toBe(
      false,
    );
  });

  it('rejects private keys even when otherwise valid', () => {
    const result = parseEd25519PublicJwk({ kty: 'OKP', crv: 'Ed25519', x: ROOT_X, d: ROOT_X });

    expect(result).toEqual({
      ok: false,
      error: { path: '/d', message: 'private key material is not allowed here' },
    });
  });

  it('rejects non-objects', () => {
    expect(parseEd25519PublicJwk('jwk').ok).toBe(false);
  });
});

describe('parseKeyCertificationPayload', () => {
  it('accepts a valid certification (zod agrees)', () => {
    expect(parseKeyCertificationPayload(validCertification()).ok).toBe(true);
    expect(KeyCertificationPayloadSchema.safeParse(validCertification()).success).toBe(true);
  });

  it.each(INVALID_CERT_MUTATIONS)('rejects: %s (and zod agrees)', (_label, mutate) => {
    const cert = validCertification();
    mutate(cert);

    expect(parseKeyCertificationPayload(cert).ok).toBe(false);
    expect(KeyCertificationPayloadSchema.safeParse(cert).success).toBe(false);
  });

  it('rejects non-objects', () => {
    expect(parseKeyCertificationPayload([]).ok).toBe(false);
  });
});

describe('parseKeyRevocationPayload', () => {
  const valid = {
    purpose: 'feed-key-revocation',
    revoked_kids: [ROOT_KID],
    issued_at: '2026-01-01T00:00:00Z',
  };

  it('accepts a valid revocation list (zod agrees)', () => {
    expect(parseKeyRevocationPayload(valid)).toEqual({ ok: true, value: valid });
    expect(KeyRevocationPayloadSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    ['wrong purpose', { ...valid, purpose: 'feed-signing' }],
    ['kids not array', { ...valid, revoked_kids: ROOT_KID }],
    ['bad kid', { ...valid, revoked_kids: ['nope'] }],
    ['too many kids', { ...valid, revoked_kids: new Array<string>(257).fill(ROOT_KID) }],
    ['bad time', { ...valid, issued_at: 'x' }],
  ])('rejects %s (and zod agrees)', (_label, value) => {
    expect(parseKeyRevocationPayload(value).ok).toBe(false);
    expect(KeyRevocationPayloadSchema.safeParse(value).success).toBe(false);
  });

  it('rejects non-objects', () => {
    expect(parseKeyRevocationPayload(null).ok).toBe(false);
  });
});

describe('parseCheckpointPayload', () => {
  const valid = { seq: 3, root_hash: 'b'.repeat(64), issued_at: '2026-01-01T00:00:00Z' };

  it('accepts a valid checkpoint (zod agrees)', () => {
    expect(parseCheckpointPayload(valid)).toEqual({ ok: true, value: valid });
    expect(CheckpointPayloadSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    ['seq 0', { ...valid, seq: 0 }],
    ['short hash', { ...valid, root_hash: 'b' }],
    ['bad time', { ...valid, issued_at: '2026' }],
  ])('rejects %s (and zod agrees)', (_label, value) => {
    expect(parseCheckpointPayload(value).ok).toBe(false);
    expect(CheckpointPayloadSchema.safeParse(value).success).toBe(false);
  });

  it('rejects non-objects', () => {
    expect(parseCheckpointPayload('x').ok).toBe(false);
  });
});

describe('parseFeedStatus', () => {
  const valid = {
    serial: 9,
    issued_at: '2026-01-01T00:00:00Z',
    expires_at: '2026-01-02T00:00:00Z',
    jws_sha256: 'c'.repeat(64),
  };

  it('accepts a valid status (zod agrees)', () => {
    expect(parseFeedStatus(valid)).toEqual({ ok: true, value: valid });
    expect(FeedStatusSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    ['serial missing', { ...valid, serial: undefined }],
    ['bad issued_at', { ...valid, issued_at: '' }],
    ['bad expires_at', { ...valid, expires_at: 1 }],
    ['bad hash', { ...valid, jws_sha256: 'zz' }],
  ])('rejects %s (and zod agrees)', (_label, value) => {
    expect(parseFeedStatus(value).ok).toBe(false);
    expect(FeedStatusSchema.safeParse(value).success).toBe(false);
  });

  it('rejects non-objects', () => {
    expect(parseFeedStatus(undefined).ok).toBe(false);
  });
});

describe('parseFeedJwks', () => {
  const key = { kty: 'OKP', crv: 'Ed25519', x: ROOT_X, kid: ROOT_KID, use: 'sig', alg: 'EdDSA' };
  const valid = {
    keys: [key],
    certifications: { [ROOT_KID]: 'a.b.c' },
    status: { [ROOT_KID]: 'active' },
    key_revocations: 'x.y.z',
  };

  it('accepts a valid JWKS', () => {
    expect(parseFeedJwks(valid)).toEqual({ ok: true, value: valid });
  });

  it('accepts a JWKS without status or revocations and ignores unknown status values', () => {
    const result = parseFeedJwks({
      keys: [key],
      certifications: { [ROOT_KID]: 'a.b.c' },
      status: { [ROOT_KID]: 'weird' },
    });

    expect(result).toEqual({
      ok: true,
      value: { keys: [key], certifications: { [ROOT_KID]: 'a.b.c' }, status: {} },
    });
  });

  it.each([
    ['non-object', 'jwks'],
    ['no keys', { ...valid, keys: [] }],
    ['keys not array', { ...valid, keys: key }],
    ['too many keys', { ...valid, keys: new Array<unknown>(17).fill(key) }],
    ['certifications not object', { ...valid, certifications: [] }],
    ['bad key', { ...valid, keys: [{ ...key, crv: 'P-256' }] }],
    ['key without kid', { ...valid, keys: [{ kty: 'OKP', crv: 'Ed25519', x: ROOT_X }] }],
    ['missing certification', { ...valid, certifications: {} }],
    ['status not object', { ...valid, status: 'active' }],
    ['revocations not string', { ...valid, key_revocations: 5 }],
  ])('rejects %s', (_label, value) => {
    expect(parseFeedJwks(value).ok).toBe(false);
  });
});

describe('parseLogEntry', () => {
  const valid = {
    seq: 1,
    type: 'agent_registered',
    subject_id: 'agt_01ARYZ6S410000000000000000',
    data: { level: 'L0', n: 1, nested: { list: [true, null] } },
    created_at: '2026-01-01T00:00:00Z',
  };

  it('accepts a valid entry (zod agrees)', () => {
    expect(parseLogEntry(valid)).toEqual({ ok: true, value: valid });
    expect(LogEntrySchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    ['non-object', 5],
    ['seq 0', { ...valid, seq: 0 }],
    ['bad type', { ...valid, type: 'deleted' }],
    ['empty subject', { ...valid, subject_id: '' }],
    ['data array', { ...valid, data: [] }],
    ['data with non-finite number', { ...valid, data: { x: Number.POSITIVE_INFINITY } }],
    ['data with function', { ...valid, data: { x: () => 1 } }],
    ['bad created_at', { ...valid, created_at: 'x' }],
  ])('rejects %s', (_label, value) => {
    expect(parseLogEntry(value).ok).toBe(false);
  });

  it('rejects data nested deeper than the limit', () => {
    let deep: unknown = 1;
    for (let i = 0; i < GUARD_LIMITS.maxJsonDepth + 2; i += 1) {
      deep = { d: deep };
    }

    expect(parseLogEntry({ ...valid, data: deep }).ok).toBe(false);
  });
});

describe('isRecord', () => {
  it('distinguishes plain objects from arrays and null', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
  });
});
