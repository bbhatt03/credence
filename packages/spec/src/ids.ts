import { type IdPrefix } from './constants.ts';

/** Crockford base32 alphabet used by ULID. */
const ULID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const MAX_ULID_TIME = 2 ** 48 - 1;
const ULID_BODY = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** Sources of time and randomness, injectable for deterministic tests. */
export interface IdSources {
  readonly nowMs: () => number;
  readonly randomBytes: (length: number) => Uint8Array;
}

/** Default sources: wall clock and Web Crypto CSPRNG. */
export const defaultIdSources: IdSources = {
  nowMs: () => Date.now(),
  randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
};

/**
 * Encode a ULID from a millisecond timestamp and 10 random bytes (https://github.com/ulid/spec).
 * Not a security token — public ids only need to be unguessable enough to avoid enumeration,
 * and 80 random bits from a CSPRNG satisfy that.
 */
export function encodeUlid(timeMs: number, random: Uint8Array): string {
  if (!Number.isSafeInteger(timeMs) || timeMs < 0 || timeMs > MAX_ULID_TIME) {
    throw new RangeError('ULID time out of range');
  }
  if (random.length !== 10) {
    throw new RangeError('ULID requires exactly 10 random bytes');
  }
  let time = timeMs;
  let timePart = '';
  for (let i = 0; i < 10; i += 1) {
    timePart = (ULID_ALPHABET[time % 32] ?? '0') + timePart;
    time = Math.floor(time / 32);
  }
  let bits = 0n;
  for (const byte of random) {
    bits = (bits << 8n) | BigInt(byte);
  }
  let randomPart = '';
  for (let i = 0; i < 16; i += 1) {
    randomPart = (ULID_ALPHABET[Number(bits & 31n)] ?? '0') + randomPart;
    bits >>= 5n;
  }
  return timePart + randomPart;
}

/** Create a prefixed public identifier such as `agt_01J…`. */
export function createId(prefix: IdPrefix, sources: IdSources = defaultIdSources): string {
  return `${prefix}_${encodeUlid(sources.nowMs(), sources.randomBytes(10))}`;
}

/** True if `value` is a well-formed identifier with the given prefix. */
export function isId(prefix: IdPrefix, value: string): boolean {
  const expected = `${prefix}_`;
  return value.startsWith(expected) && ULID_BODY.test(value.slice(expected.length));
}
