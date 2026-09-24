/**
 * RFC 8785 JSON Canonicalization Scheme (JCS).
 *
 * This is serialization, not a cryptographic primitive: ECMAScript's own `JSON.stringify` rules for
 * strings and numbers are exactly the ones RFC 8785 mandates (RFC 8785 §3.2.2), and default
 * `Array.prototype.sort` compares UTF-16 code units as §3.2.3 requires. On top of that we enforce the
 * RFC's MUST-fail cases (NaN/Infinity, lone surrogates) and reject anything that is not plain JSON
 * data, so a value can never be signed in a form another implementation would serialize differently.
 */
import { utf8Encode } from './encoding.ts';
import { CryptoError } from './errors.ts';

const MAX_DEPTH = 64;
// In `u` mode a well-formed surrogate pair is one code point, so this matches only lone surrogates.
const LONE_SURROGATE = /\p{Cs}/u;

function fail(message: string): never {
  throw new CryptoError('jcs_invalid_value', message);
}

function serializeString(value: string): string {
  if (LONE_SURROGATE.test(value)) {
    fail('string contains a lone surrogate');
  }
  return JSON.stringify(value);
}

function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function serialize(value: unknown, depth: number): string {
  if (depth > MAX_DEPTH) {
    fail(`nesting deeper than ${String(MAX_DEPTH)}`);
  }
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      fail('NaN and Infinity are not valid JSON numbers');
    }
    return JSON.stringify(value);
  }
  if (typeof value === 'string') {
    return serializeString(value);
  }
  if (Array.isArray(value)) {
    return serializeArray(value, depth);
  }
  if (typeof value === 'object') {
    return serializeObject(value, depth);
  }
  return fail(`${typeof value} is not a JSON value`);
}

function serializeArray(value: readonly unknown[], depth: number): string {
  const parts: string[] = [];
  for (let i = 0; i < value.length; i += 1) {
    if (!(i in value)) {
      fail('sparse arrays are not JSON');
    }
    parts.push(serialize(value[i], depth + 1));
  }
  return `[${parts.join(',')}]`;
}

function serializeObject(value: object, depth: number): string {
  if (!isPlainObject(value)) {
    fail('only plain objects can be canonicalized');
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const parts: string[] = [];
  for (const key of keys) {
    const member = record[key];
    if (member === undefined) {
      fail(`property ${JSON.stringify(key)} is undefined`);
    }
    parts.push(`${serializeString(key)}:${serialize(member, depth + 1)}`);
  }
  return `{${parts.join(',')}}`;
}

/**
 * Canonicalize a JSON value per RFC 8785.
 * @throws {CryptoError} `jcs_invalid_value` for NaN/Infinity, lone surrogates, non-JSON values,
 *   sparse arrays, non-plain objects, `undefined` members, or nesting deeper than 64.
 */
export function canonicalize(value: unknown): string {
  return serialize(value, 0);
}

/** Canonicalize and UTF-8 encode (RFC 8785 §3.2.4). */
export function canonicalBytes(value: unknown): Uint8Array {
  return utf8Encode(canonicalize(value));
}
