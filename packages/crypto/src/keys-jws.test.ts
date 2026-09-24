import { JWS_TYP } from '@agent-registry/spec';
import { CompactSign } from 'jose';
import { describe, expect, it } from 'vitest';

import rfc8037 from '../../spec/test-vectors/ed25519-jws-rfc8037.json' with { type: 'json' };
import { base64urlEncode, utf8Encode } from './encoding.ts';
import { isCryptoError, type CryptoErrorCode } from './errors.ts';
import {
  decodeProtocolHeader,
  signCanonicalJson,
  signCompactJws,
  verifyCanonicalJson,
  verifyCompactJws,
} from './jws.ts';
import {
  assertKeyPairConsistent,
  computeKid,
  generateEd25519KeyPair,
  importSigningKey,
  importVerificationKey,
  parsePrivateJwk,
  parsePublicJwk,
  publicJwkFromPrivate,
} from './keys.ts';
import { TEST_KEYS } from './signed-vectors.test-helpers.ts';

async function codeOf(promise: Promise<unknown>): Promise<CryptoErrorCode | 'no-error' | 'other'> {
  try {
    await promise;
    return 'no-error';
  } catch (error) {
    return isCryptoError(error) ? error.code : 'other';
  }
}

function syncCodeOf(fn: () => unknown): CryptoErrorCode | 'no-error' | 'other' {
  try {
    fn();
    return 'no-error';
  } catch (error) {
    return isCryptoError(error) ? error.code : 'other';
  }
}

function header(value: Record<string, unknown>): string {
  return base64urlEncode(utf8Encode(JSON.stringify(value)));
}

describe('RFC 8037 known-answer vectors', () => {
  it('computes the A.3 JWK thumbprint', async () => {
    expect(await computeKid(parsePublicJwk(rfc8037.public_jwk))).toBe(rfc8037.thumbprint);
  });

  it('reproduces the A.4 compact JWS exactly (Ed25519 is deterministic)', async () => {
    const key = await importSigningKey(parsePrivateJwk(rfc8037.private_jwk));

    const jws = await new CompactSign(utf8Encode(rfc8037.payload_text))
      .setProtectedHeader({ alg: 'EdDSA' })
      .sign(key);

    expect(jws).toBe(rfc8037.compact_jws);
  });

  it('rejects the A.4 JWS at the protocol layer because it lacks kid and typ', () => {
    expect(syncCodeOf(() => decodeProtocolHeader(rfc8037.compact_jws))).toBe('jws_header_invalid');
  });
});

describe('key handling', () => {
  it('generates distinct key pairs whose kid is the RFC 7638 thumbprint', async () => {
    const a = await generateEd25519KeyPair();
    const b = await generateEd25519KeyPair();

    expect(a.kid).not.toBe(b.kid);
    expect(a.kid).toBe(await computeKid(a.publicJwk));
    expect(a.publicJwk).toEqual({
      kty: 'OKP',
      crv: 'Ed25519',
      x: a.privateJwk.x,
      kid: a.kid,
      use: 'sig',
      alg: 'EdDSA',
    });
    expect('d' in a.publicJwk).toBe(false);
  });

  it('derives the public key from a consistent private key', async () => {
    const pub = await publicJwkFromPrivate(TEST_KEYS.feed);

    expect(pub.x).toBe(TEST_KEYS.feed.x);
  });

  it('detects a private key whose d does not match x', async () => {
    const mismatched = { ...TEST_KEYS.feed, x: TEST_KEYS.attacker.x };

    expect(await codeOf(assertKeyPairConsistent(mismatched))).toBe('invalid_key');
  });

  it.each([
    ['null', null],
    ['string', 'jwk'],
    ['missing d', { ...TEST_KEYS.feed, d: undefined }],
    ['short d', { ...TEST_KEYS.feed, d: 'abc' }],
    ['wrong curve', { ...TEST_KEYS.feed, crv: 'X25519' }],
  ])('parsePrivateJwk rejects %s', (_label, value) => {
    expect(syncCodeOf(() => parsePrivateJwk(value))).toBe('invalid_key');
  });

  it('parsePublicJwk rejects private material', () => {
    expect(syncCodeOf(() => parsePublicJwk(TEST_KEYS.feed))).toBe('invalid_key');
  });

  it('reports import failures as invalid_key', async () => {
    // 32 bytes that are not a valid Ed25519 point encoding for many runtimes still import; use an
    // impossible length instead, which every runtime rejects.
    const badX = { kty: 'OKP', crv: 'Ed25519', x: 'AAAA' } as const;
    const badD = { ...TEST_KEYS.feed, d: 'AAAA' };

    expect(await codeOf(importVerificationKey(badX))).toBe('invalid_key');
    expect(await codeOf(importSigningKey(badD))).toBe('invalid_key');
  });
});

describe('decodeProtocolHeader', () => {
  const payload = base64urlEncode(utf8Encode('{}'));
  const sig = 'c2ln';

  it('accepts exactly alg/kid/typ', () => {
    expect(
      decodeProtocolHeader(`${header({ alg: 'EdDSA', kid: 'k', typ: 't' })}.${payload}.${sig}`),
    ).toEqual({ alg: 'EdDSA', kid: 'k', typ: 't' });
  });

  it.each([
    ['empty string', ''],
    ['two segments', `${header({ alg: 'EdDSA' })}.${payload}`],
    ['empty signature', `${header({ alg: 'EdDSA', kid: 'k', typ: 't' })}.${payload}.`],
    ['non-base64url chars', `a+b.${payload}.${sig}`],
    ['header not JSON', `${base64urlEncode(utf8Encode('nope'))}.${payload}.${sig}`],
  ])('rejects malformed input: %s', (_label, jws) => {
    expect(syncCodeOf(() => decodeProtocolHeader(jws))).toBe('jws_malformed');
  });

  it.each([
    ['array header', ['EdDSA']],
    ['alg none', { alg: 'none', kid: 'k', typ: 't' }],
    ['alg HS256', { alg: 'HS256', kid: 'k', typ: 't' }],
    ['alg Ed25519', { alg: 'Ed25519', kid: 'k', typ: 't' }],
    ['missing kid', { alg: 'EdDSA', typ: 't' }],
    ['empty kid', { alg: 'EdDSA', kid: '', typ: 't' }],
    ['long kid', { alg: 'EdDSA', kid: 'k'.repeat(129), typ: 't' }],
    ['missing typ', { alg: 'EdDSA', kid: 'k' }],
    ['numeric typ', { alg: 'EdDSA', kid: 'k', typ: 1 }],
    ['crit', { alg: 'EdDSA', kid: 'k', typ: 't', crit: ['b64'] }],
    ['b64', { alg: 'EdDSA', kid: 'k', typ: 't', b64: false }],
    ['embedded jwk', { alg: 'EdDSA', kid: 'k', typ: 't', jwk: TEST_KEYS.attacker }],
    ['jku', { alg: 'EdDSA', kid: 'k', typ: 't', jku: 'https://evil.example/jwks' }],
  ])('rejects header: %s', (_label, value) => {
    const jws = `${base64urlEncode(utf8Encode(JSON.stringify(value)))}.${payload}.${sig}`;

    expect(syncCodeOf(() => decodeProtocolHeader(jws))).toBe('jws_header_invalid');
  });

  it('rejects input longer than maxLength before parsing', () => {
    expect(
      syncCodeOf(() =>
        decodeProtocolHeader(
          `${header({ alg: 'EdDSA', kid: 'k', typ: 't' })}.${payload}.${sig}`,
          10,
        ),
      ),
    ).toBe('jws_malformed');
  });
});

describe('sign / verify', () => {
  const feedPublic = { kty: 'OKP', crv: 'Ed25519', x: TEST_KEYS.feed.x } as const;
  const options = { privateJwk: TEST_KEYS.feed, kid: 'feed', typ: JWS_TYP.feed };

  it('round-trips bytes', async () => {
    const jws = await signCompactJws(utf8Encode('hello'), options);

    const result = await verifyCompactJws(jws, {
      publicJwk: feedPublic,
      expectedTyp: JWS_TYP.feed,
      expectedKid: 'feed',
    });

    expect(new TextDecoder().decode(result.payload)).toBe('hello');
    expect(result.header).toEqual({ alg: 'EdDSA', kid: 'feed', typ: JWS_TYP.feed });
  });

  it('rejects a wrong typ, a wrong kid and a wrong key', async () => {
    const jws = await signCompactJws(utf8Encode('hello'), options);

    expect(
      await codeOf(
        verifyCompactJws(jws, { publicJwk: feedPublic, expectedTyp: JWS_TYP.checkpoint }),
      ),
    ).toBe('jws_header_invalid');
    expect(
      await codeOf(
        verifyCompactJws(jws, {
          publicJwk: feedPublic,
          expectedTyp: JWS_TYP.feed,
          expectedKid: 'other',
        }),
      ),
    ).toBe('kid_mismatch');
    expect(
      await codeOf(
        verifyCompactJws(jws, {
          publicJwk: { kty: 'OKP', crv: 'Ed25519', x: TEST_KEYS.attacker.x },
          expectedTyp: JWS_TYP.feed,
        }),
      ),
    ).toBe('jws_signature_invalid');
  });

  it('detects any single-character change in the signed input', async () => {
    const jws = await signCompactJws(utf8Encode('hello world'), options);
    const [h, p, s] = jws.split('.') as [string, string, string];
    const flipped = `${h}.${p.slice(0, -2)}${p.endsWith('Q') ? 'R' : 'Q'}${p.slice(-1)}.${s}`;

    expect(
      await codeOf(verifyCompactJws(flipped, { publicJwk: feedPublic, expectedTyp: JWS_TYP.feed })),
    ).toBe('jws_signature_invalid');
  });

  it('round-trips canonical JSON', async () => {
    const jws = await signCanonicalJson({ b: 2, a: 1 }, options);

    const { value } = await verifyCanonicalJson(jws, {
      publicJwk: feedPublic,
      expectedTyp: JWS_TYP.feed,
    });

    expect(value).toEqual({ a: 1, b: 2 });
  });

  it('rejects validly signed payloads that are not canonical, not JSON, or not canonicalizable', async () => {
    const pretty = await signCompactJws(utf8Encode('{ "a": 1 }'), options);
    const notJson = await signCompactJws(utf8Encode('not json'), options);
    const notUtf8 = await signCompactJws(new Uint8Array([0xff]), options);
    const hugeNumber = await signCompactJws(utf8Encode('{"a":1e999}'), options);
    const verify = (jws: string) =>
      verifyCanonicalJson(jws, { publicJwk: feedPublic, expectedTyp: JWS_TYP.feed });

    expect(await codeOf(verify(pretty))).toBe('payload_not_canonical');
    expect(await codeOf(verify(notJson))).toBe('payload_invalid');
    expect(await codeOf(verify(notUtf8))).toBe('payload_invalid');
    expect(await codeOf(verify(hugeNumber))).toBe('payload_invalid');
  });
});
