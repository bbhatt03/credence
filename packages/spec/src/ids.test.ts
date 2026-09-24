import { describe, expect, it } from 'vitest';

import { createId, defaultIdSources, encodeUlid, isId } from './ids.ts';

describe('encodeUlid', () => {
  it('encodes the time component big-endian in Crockford base32', () => {
    // 1469918176385 ms is the timestamp used in the ULID spec README → "01ARYZ6S41".
    const id = encodeUlid(1469918176385, new Uint8Array(10));

    expect(id).toBe('01ARYZ6S410000000000000000');
  });

  it('encodes all-ones randomness as the max symbol', () => {
    const id = encodeUlid(0, new Uint8Array(10).fill(0xff));

    expect(id).toBe('0000000000ZZZZZZZZZZZZZZZZ');
  });

  it('rejects out-of-range time and wrong randomness length', () => {
    expect(() => encodeUlid(-1, new Uint8Array(10))).toThrow(RangeError);
    expect(() => encodeUlid(2 ** 48, new Uint8Array(10))).toThrow(RangeError);
    expect(() => encodeUlid(1.5, new Uint8Array(10))).toThrow(RangeError);
    expect(() => encodeUlid(0, new Uint8Array(9))).toThrow(RangeError);
  });
});

describe('createId / isId', () => {
  it('creates deterministic ids from injected sources', () => {
    const id = createId('agt', {
      nowMs: () => 1469918176385,
      randomBytes: (n) => new Uint8Array(n),
    });

    expect(id).toBe('agt_01ARYZ6S410000000000000000');
    expect(isId('agt', id)).toBe(true);
    expect(isId('org', id)).toBe(false);
  });

  it('creates unique ids with default sources', () => {
    const ids = new Set(Array.from({ length: 100 }, () => createId('org', defaultIdSources)));

    expect(ids.size).toBe(100);
    for (const id of ids) {
      expect(isId('org', id)).toBe(true);
    }
  });

  it.each([
    'agt_',
    'agt_01ARYZ6S41000000000000000',
    'agt_01ARYZ6S41000000000000000I',
    'AGT_01ARYZ6S410000000000000000',
  ])('rejects malformed %s', (value) => {
    expect(isId('agt', value)).toBe(false);
  });
});
