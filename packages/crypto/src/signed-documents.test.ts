import { JWS_TYP, type FeedPayload } from '@agent-registry/spec';
import { describe, expect, it } from 'vitest';

import { isCryptoError, type CryptoErrorCode } from './errors.ts';
import { signCanonicalJson } from './jws.ts';
import { toKeyedPublicJwk } from './keys.ts';
import { signCheckpoint, signFeed, verifyCheckpoint, verifyFeed } from './signed-documents.ts';
import { buildSignedVectors, TEST_KEYS } from './signed-vectors.test-helpers.ts';
import { readJws, readVectorJson, readVectorText } from './vectors.test-helpers.ts';

async function codeOf(promise: Promise<unknown>): Promise<CryptoErrorCode | 'no-error' | 'other'> {
  try {
    await promise;
    return 'no-error';
  } catch (error) {
    return isCryptoError(error) ? error.code : 'other';
  }
}

describe('committed signed vectors', () => {
  it('are reproduced byte for byte by the generator (run vectors:generate if this fails)', async () => {
    const files = await buildSignedVectors();

    for (const [name, content] of Object.entries(files)) {
      expect(readVectorText(`signed/${name}`), name).toBe(content);
    }
  });
});

describe('verifyFeed', () => {
  it('verifies the valid feed vector', async () => {
    const feed = await toKeyedPublicJwk(TEST_KEYS.feed);

    const payload = await verifyFeed(readJws('feed-valid.jws'), feed);

    expect(payload).toEqual(readVectorJson('signed/feed-valid.payload.json'));
  });

  it.each([
    ['tampered payload', 'feed-tampered.jws', 'jws_signature_invalid'],
    ['uncertified key (different kid)', 'feed-uncertified-key.jws', 'kid_mismatch'],
    ['attacker key claiming the feed kid', 'feed-kid-spoof.jws', 'jws_signature_invalid'],
    ['wrong typ', 'feed-wrong-typ.jws', 'jws_header_invalid'],
    ['non-canonical payload', 'feed-non-canonical.jws', 'payload_not_canonical'],
    ['schema-invalid payload', 'feed-invalid-schema.jws', 'payload_invalid'],
    ['HS256 algorithm confusion', 'feed-hs256.jws', 'jws_header_invalid'],
    ['alg none', 'feed-alg-none.jws', 'jws_malformed'],
    ['a certification', 'feed-key.cert.jws', 'jws_header_invalid'],
  ])('rejects %s', async (_label, file, code) => {
    const feed = await toKeyedPublicJwk(TEST_KEYS.feed);

    expect(await codeOf(verifyFeed(readJws(file), feed))).toBe(code);
  });
});

describe('signFeed', () => {
  it('refuses to sign a payload the verifier would reject', async () => {
    const feed = await toKeyedPublicJwk(TEST_KEYS.feed);
    const payload = readVectorJson('signed/feed-valid.payload.json') as FeedPayload;

    const code = await codeOf(
      signFeed({ ...payload, serial: 0 }, { privateJwk: TEST_KEYS.feed, kid: feed.kid }),
    );

    expect(code).toBe('payload_invalid');
  });
});

describe('checkpoints', () => {
  it('verifies the committed checkpoint vector against the log head', async () => {
    const feed = await toKeyedPublicJwk(TEST_KEYS.feed);
    const records = readVectorJson('signed/log-records.json') as { entry_hash: string }[];

    const checkpoint = await verifyCheckpoint(readJws('checkpoint.jws'), feed);

    expect(checkpoint).toEqual({
      seq: 4,
      root_hash: records[3]?.entry_hash,
      issued_at: '2026-06-01T00:00:00Z',
    });
  });

  it('refuses invalid checkpoints and rejects schema-invalid signed ones', async () => {
    const feed = await toKeyedPublicJwk(TEST_KEYS.feed);
    const key = { privateJwk: TEST_KEYS.feed, kid: feed.kid };

    expect(
      await codeOf(
        signCheckpoint(
          { seq: 0, root_hash: 'a'.repeat(64), issued_at: '2026-01-01T00:00:00Z' },
          key,
        ),
      ),
    ).toBe('payload_invalid');
    expect(await codeOf(verifyCheckpoint(readJws('feed-valid.jws'), feed))).toBe(
      'jws_header_invalid',
    );
    const schemaInvalid = await signCanonicalJson(
      { seq: 'one' },
      { ...key, typ: JWS_TYP.checkpoint },
    );
    expect(await codeOf(verifyCheckpoint(schemaInvalid, feed))).toBe('payload_invalid');
  });
});
