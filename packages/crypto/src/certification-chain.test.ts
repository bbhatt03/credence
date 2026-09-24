import { JWS_TYP, PURPOSE, type LogEntry } from '@agent-registry/spec';
import { describe, expect, it } from 'vitest';

import {
  certifyFeedKey,
  signKeyRevocations,
  verifyFeedKeyCertification,
  verifyKeyRevocations,
} from './certification.ts';
import { computeEntryHash, verifyChain, type ChainRecord } from './chain.ts';
import { isCryptoError, type CryptoErrorCode } from './errors.ts';
import { signCanonicalJson } from './jws.ts';
import { toKeyedPublicJwk } from './keys.ts';
import { TEST_KEYS } from './signed-vectors.test-helpers.ts';
import { readJws, readVectorJson } from './vectors.test-helpers.ts';

async function codeOf(promise: Promise<unknown>): Promise<CryptoErrorCode | 'no-error' | 'other'> {
  try {
    await promise;
    return 'no-error';
  } catch (error) {
    return isCryptoError(error) ? error.code : 'other';
  }
}

const rootPublicJwk = { kty: 'OKP', crv: 'Ed25519', x: TEST_KEYS.root.x } as const;
const JUNE = new Date('2026-06-01T00:00:00Z');

describe('feed-key certification', () => {
  it('verifies the committed certification vector and returns the certified key', async () => {
    const feed = await toKeyedPublicJwk(TEST_KEYS.feed);

    const cert = await verifyFeedKeyCertification(readJws('feed-key.cert.jws'), {
      rootPublicJwk,
      now: JUNE,
    });

    expect(cert.kid).toBe(feed.kid);
    expect(cert.jwk).toEqual(feed);
    expect(cert.notBefore.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(cert.notAfter.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('skips the window check when no clock is supplied', async () => {
    const cert = await verifyFeedKeyCertification(readJws('cert-expired.jws'), { rootPublicJwk });

    expect(cert.notAfter.toISOString()).toBe('2025-06-01T00:00:00.000Z');
  });

  it.each([
    ['expired', 'cert-expired.jws', JUNE, 'certification_expired'],
    [
      'not yet valid',
      'feed-key.cert.jws',
      new Date('2025-12-31T23:00:00Z'),
      'certification_not_yet_valid',
    ],
    ['signed by a different root', 'cert-by-attacker.jws', JUNE, 'kid_mismatch'],
    ['lifetime over maximum', 'cert-over-lifetime.jws', JUNE, 'certification_invalid'],
    ['a feed JWS instead of a certification', 'feed-valid.jws', JUNE, 'jws_header_invalid'],
  ])('rejects a certification that is %s', async (_label, file, now, code) => {
    expect(await codeOf(verifyFeedKeyCertification(readJws(file), { rootPublicJwk, now }))).toBe(
      code,
    );
  });

  it('tolerates clock skew at both edges of the window', async () => {
    const jws = readJws('feed-key.cert.jws');

    await expect(
      verifyFeedKeyCertification(jws, { rootPublicJwk, now: new Date('2025-12-31T23:56:00Z') }),
    ).resolves.toBeDefined();
    await expect(
      verifyFeedKeyCertification(jws, { rootPublicJwk, now: new Date('2027-01-01T00:04:00Z') }),
    ).resolves.toBeDefined();
    expect(
      await codeOf(
        verifyFeedKeyCertification(jws, {
          rootPublicJwk,
          now: new Date('2027-01-01T00:04:00Z'),
          clockSkewSeconds: 0,
        }),
      ),
    ).toBe('certification_expired');
  });

  it('rejects a root-signed statement whose kid is not the thumbprint of the certified key', async () => {
    const root = await toKeyedPublicJwk(TEST_KEYS.root);
    const feed = await toKeyedPublicJwk(TEST_KEYS.feed);
    const attacker = await toKeyedPublicJwk(TEST_KEYS.attacker);
    const jws = await signCanonicalJson(
      {
        purpose: PURPOSE.feedSigning,
        kid: feed.kid,
        jwk: { kty: 'OKP', crv: 'Ed25519', x: attacker.x },
        not_before: '2026-01-01T00:00:00Z',
        not_after: '2026-02-01T00:00:00Z',
      },
      { privateJwk: TEST_KEYS.root, kid: root.kid, typ: JWS_TYP.keyCertification },
    );

    expect(await codeOf(verifyFeedKeyCertification(jws, { rootPublicJwk }))).toBe('kid_mismatch');
  });

  it('rejects a root-signed payload that fails schema validation', async () => {
    const root = await toKeyedPublicJwk(TEST_KEYS.root);
    const jws = await signCanonicalJson(
      { purpose: 'something-else' },
      { privateJwk: TEST_KEYS.root, kid: root.kid, typ: JWS_TYP.keyCertification },
    );

    expect(await codeOf(verifyFeedKeyCertification(jws, { rootPublicJwk }))).toBe(
      'certification_invalid',
    );
  });

  it('refuses to issue empty or over-long certifications', async () => {
    const feedPublicJwk = await toKeyedPublicJwk(TEST_KEYS.feed);
    const t = new Date('2026-01-01T00:00:00Z');

    expect(
      await codeOf(
        certifyFeedKey({
          rootPrivateJwk: TEST_KEYS.root,
          feedPublicJwk,
          notBefore: t,
          notAfter: t,
        }),
      ),
    ).toBe('certification_invalid');
    expect(
      await codeOf(
        certifyFeedKey({
          rootPrivateJwk: TEST_KEYS.root,
          feedPublicJwk,
          notBefore: t,
          notAfter: new Date('2027-03-01T00:00:00Z'),
        }),
      ),
    ).toBe('certification_invalid');
    expect(
      await codeOf(
        certifyFeedKey({
          rootPrivateJwk: TEST_KEYS.root,
          feedPublicJwk,
          notBefore: t,
          notAfter: new Date(Number.NaN),
        }),
      ),
    ).toBe('certification_invalid');
  });
});

describe('key revocations', () => {
  it('verifies the committed revocation vector', async () => {
    const feed = await toKeyedPublicJwk(TEST_KEYS.feed);

    const revocations = await verifyKeyRevocations(readJws('key-revocations-feed.jws'), {
      rootPublicJwk,
    });

    expect(revocations.revoked_kids).toEqual([feed.kid]);
  });

  it('deduplicates and sorts revoked kids', async () => {
    const a = await toKeyedPublicJwk(TEST_KEYS.feed);
    const b = await toKeyedPublicJwk(TEST_KEYS.attacker);

    const jws = await signKeyRevocations({
      rootPrivateJwk: TEST_KEYS.root,
      revokedKids: [b.kid, a.kid, b.kid],
      issuedAt: JUNE,
    });

    expect((await verifyKeyRevocations(jws, { rootPublicJwk })).revoked_kids).toEqual(
      [a.kid, b.kid].sort(),
    );
  });

  it('rejects malformed kids at signing time and bad payloads at verification time', async () => {
    const root = await toKeyedPublicJwk(TEST_KEYS.root);
    const bad = await signCanonicalJson(
      { purpose: 'feed-key-revocation', revoked_kids: 'x', issued_at: '2026-01-01T00:00:00Z' },
      { privateJwk: TEST_KEYS.root, kid: root.kid, typ: JWS_TYP.keyRevocation },
    );

    expect(
      await codeOf(
        signKeyRevocations({
          rootPrivateJwk: TEST_KEYS.root,
          revokedKids: ['short'],
          issuedAt: JUNE,
        }),
      ),
    ).toBe('certification_invalid');
    expect(await codeOf(verifyKeyRevocations(bad, { rootPublicJwk }))).toBe(
      'certification_invalid',
    );
    expect(
      await codeOf(verifyKeyRevocations(readJws('feed-key.cert.jws'), { rootPublicJwk })),
    ).toBe('jws_header_invalid');
  });
});

describe('transparency-log hash chain', () => {
  const records = readVectorJson('signed/log-records.json') as ChainRecord[];

  it('verifies the committed chain and returns its head', async () => {
    const head = await verifyChain(records);

    expect(head).toEqual({ seq: 4, root_hash: records[3]?.entry_hash });
  });

  it('accepts a matching expected head and rejects a different one', async () => {
    const last = records[3];

    await expect(
      verifyChain(records, { expectedHead: { seq: 4, root_hash: last?.entry_hash ?? '' } }),
    ).resolves.toBeDefined();
    expect(
      await codeOf(
        verifyChain(records, { expectedHead: { seq: 3, root_hash: last?.entry_hash ?? '' } }),
      ),
    ).toBe('chain_invalid');
    expect(
      await codeOf(verifyChain([], { expectedHead: { seq: 1, root_hash: '0'.repeat(64) } })),
    ).toBe('chain_invalid');
  });

  it('returns null for an empty chain', async () => {
    expect(await verifyChain([])).toBeNull();
  });

  it('verifies a segment starting mid-chain', async () => {
    const segment = records.slice(2);

    const head = await verifyChain(segment, {
      startSeq: 3,
      startPrevHash: records[1]?.entry_hash ?? '',
    });

    expect(head?.seq).toBe(4);
  });

  function at(list: ChainRecord[], index: number): ChainRecord {
    const record = list[index];
    if (record === undefined) {
      throw new Error(`fixture has no record ${String(index)}`);
    }
    return record;
  }

  it.each([
    [
      'a modified entry',
      (r: ChainRecord[]) => {
        r[1] = {
          ...at(r, 1),
          entry: { ...(at(r, 1).entry as LogEntry), data: { from: 'L0', to: 'L2' } },
        };
      },
    ],
    ['a removed entry', (r: ChainRecord[]) => void r.splice(1, 1)],
    [
      'swapped entries',
      (r: ChainRecord[]) => {
        const [a, b] = [at(r, 1), at(r, 2)];
        r[1] = b;
        r[2] = a;
      },
    ],
    [
      'a broken prev_hash link',
      (r: ChainRecord[]) => void (r[2] = { ...at(r, 2), prev_hash: 'f'.repeat(64) }),
    ],
    [
      'a forged entry_hash',
      (r: ChainRecord[]) => void (r[3] = { ...at(r, 3), entry_hash: 'e'.repeat(64) }),
    ],
    [
      'an entry failing the schema',
      (r: ChainRecord[]) => void (r[0] = { ...at(r, 0), entry: { seq: 1 } }),
    ],
  ])('detects %s', async (_label, mutate) => {
    const copy = [...records];
    mutate(copy);

    expect(await codeOf(verifyChain(copy))).toBe('chain_invalid');
  });

  it('rejects a malformed prev_hash input', async () => {
    const entry = records[0]?.entry as LogEntry;

    expect(await codeOf(computeEntryHash('XYZ', entry))).toBe('chain_invalid');
  });
});
