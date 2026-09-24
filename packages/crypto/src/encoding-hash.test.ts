import { describe, expect, it } from 'vitest';

import {
  base64urlDecode,
  base64urlEncode,
  concatBytes,
  fromHex,
  toHex,
  utf8Decode,
  utf8Encode,
} from './encoding.ts';
import { isCryptoError } from './errors.ts';
import { sha256, sha256CanonicalHex, sha256Hex } from './hash.ts';

describe('encoding', () => {
  it('round-trips hex', () => {
    const bytes = new Uint8Array([0, 1, 127, 128, 255]);

    expect(toHex(bytes)).toBe('00017f80ff');
    expect(fromHex('00017F80ff')).toEqual(bytes);
  });

  it.each(['abc', 'zz', '0g'])('rejects malformed hex %s', (hex) => {
    expect(() => fromHex(hex)).toThrow(RangeError);
  });

  it('round-trips base64url without padding', () => {
    const bytes = utf8Encode('Example of Ed25519 signing');

    expect(base64urlEncode(bytes)).toBe('RXhhbXBsZSBvZiBFZDI1NTE5IHNpZ25pbmc');
    expect(base64urlDecode('RXhhbXBsZSBvZiBFZDI1NTE5IHNpZ25pbmc')).toEqual(bytes);
  });

  it('decodes UTF-8 strictly', () => {
    expect(utf8Decode(utf8Encode('héllo'))).toBe('héllo');
    expect(() => utf8Decode(new Uint8Array([0xff, 0xfe]))).toThrow(TypeError);
  });

  it('concatenates byte arrays', () => {
    expect(concatBytes(new Uint8Array([1]), new Uint8Array([]), new Uint8Array([2, 3]))).toEqual(
      new Uint8Array([1, 2, 3]),
    );
  });
});

describe('sha256 (FIPS 180-2 known answers)', () => {
  it('hashes the empty string', async () => {
    expect(await sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('hashes "abc"', async () => {
    expect(await sha256Hex(utf8Encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect((await sha256(utf8Encode('abc'))).length).toBe(32);
  });

  it('hashes the canonical form of JSON regardless of key order', async () => {
    const a = await sha256CanonicalHex({ b: 1, a: [true, null] });
    const b = await sha256CanonicalHex({ a: [true, null], b: 1 });

    expect(a).toBe(b);
    expect(a).toBe(await sha256Hex('{"a":[true,null],"b":1}'));
  });

  it('propagates canonicalization errors', async () => {
    const error: unknown = await sha256CanonicalHex({ a: Number.NaN }).catch((e: unknown) => e);

    expect(isCryptoError(error, 'jcs_invalid_value')).toBe(true);
  });
});
