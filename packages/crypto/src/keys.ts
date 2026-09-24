import {
  parseEd25519PublicJwk,
  type Ed25519PrivateJwk,
  type Ed25519PublicJwk,
} from '@agent-registry/spec';
import { calculateJwkThumbprint, CompactSign, compactVerify, exportJWK, importJWK } from 'jose';

import { CryptoError } from './errors.ts';

/** A public JWK that is guaranteed to carry its RFC 7638 thumbprint as `kid`. */
export type KeyedPublicJwk = Ed25519PublicJwk & { readonly kid: string };

/** An Ed25519 key pair in JWK form plus its key id. */
export interface Ed25519KeyPair {
  readonly privateJwk: Ed25519PrivateJwk;
  readonly publicJwk: KeyedPublicJwk;
  readonly kid: string;
}

const B64URL_32_BYTES = /^[A-Za-z0-9_-]{43}$/;

/** RFC 7638 SHA-256 thumbprint of an Ed25519 public key (members crv, kty, x). */
export async function computeKid(jwk: Ed25519PublicJwk): Promise<string> {
  return calculateJwkThumbprint({ kty: jwk.kty, crv: jwk.crv, x: jwk.x }, 'sha256');
}

/** Return a minimal public JWK with `kid`, `use` and `alg` set. */
export async function toKeyedPublicJwk(jwk: Ed25519PublicJwk): Promise<KeyedPublicJwk> {
  const kid = await computeKid(jwk);
  return { kty: 'OKP', crv: 'Ed25519', x: jwk.x, kid, use: 'sig', alg: 'EdDSA' };
}

/**
 * Validate an untrusted value as an Ed25519 private JWK.
 * @throws {CryptoError} `invalid_key`
 */
export function parsePrivateJwk(value: unknown): Ed25519PrivateJwk {
  if (typeof value !== 'object' || value === null) {
    throw new CryptoError('invalid_key', 'private key must be a JWK object');
  }
  const d: unknown = (value as { d?: unknown }).d;
  if (typeof d !== 'string' || !B64URL_32_BYTES.test(d)) {
    throw new CryptoError('invalid_key', 'private key must be an Ed25519 JWK with d');
  }
  const publicPart = Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(([member]) => member !== 'd'),
  );
  const pub = parseEd25519PublicJwk(publicPart);
  if (!pub.ok) {
    throw new CryptoError(
      'invalid_key',
      `invalid Ed25519 JWK: ${pub.error.path} ${pub.error.message}`,
    );
  }
  return { ...pub.value, d };
}

/**
 * Validate an untrusted value as an Ed25519 public JWK.
 * @throws {CryptoError} `invalid_key`
 */
export function parsePublicJwk(value: unknown): Ed25519PublicJwk {
  const pub = parseEd25519PublicJwk(value);
  if (!pub.ok) {
    throw new CryptoError(
      'invalid_key',
      `invalid Ed25519 public JWK: ${pub.error.path} ${pub.error.message}`,
    );
  }
  return pub.value;
}

function asCryptoKey(key: CryptoKey | Uint8Array): CryptoKey {
  if (key instanceof Uint8Array) {
    throw new CryptoError('invalid_key', 'expected an asymmetric key');
  }
  return key;
}

/** Import a private JWK as a non-extractable signing key. */
export async function importSigningKey(jwk: Ed25519PrivateJwk): Promise<CryptoKey> {
  try {
    const key = await importJWK({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, d: jwk.d }, 'EdDSA', {
      extractable: false,
    });
    return asCryptoKey(key);
  } catch (error) {
    throw new CryptoError('invalid_key', 'cannot import Ed25519 private key', { cause: error });
  }
}

/** Import a public JWK as a verification key. */
export async function importVerificationKey(jwk: Ed25519PublicJwk): Promise<CryptoKey> {
  try {
    const key = await importJWK({ kty: jwk.kty, crv: jwk.crv, x: jwk.x }, 'EdDSA');
    return asCryptoKey(key);
  } catch (error) {
    throw new CryptoError('invalid_key', 'cannot import Ed25519 public key', { cause: error });
  }
}

/**
 * Check that the private key's `d` actually corresponds to its advertised `x` by signing and
 * verifying a probe. Web Crypto does not guarantee this check on import.
 * @throws {CryptoError} `invalid_key`
 */
export async function assertKeyPairConsistent(jwk: Ed25519PrivateJwk): Promise<void> {
  const probe = new TextEncoder().encode('agent-registry key consistency probe');
  const jws = await new CompactSign(probe)
    .setProtectedHeader({ alg: 'EdDSA' })
    .sign(await importSigningKey(jwk));
  try {
    await compactVerify(jws, await importVerificationKey(jwk), { algorithms: ['EdDSA'] });
  } catch (error) {
    throw new CryptoError('invalid_key', 'private key d does not match public key x', {
      cause: error,
    });
  }
}

/** Derive the keyed public JWK from a private JWK, verifying the pair is consistent. */
export async function publicJwkFromPrivate(jwk: Ed25519PrivateJwk): Promise<KeyedPublicJwk> {
  await assertKeyPairConsistent(jwk);
  return toKeyedPublicJwk(jwk);
}

/** Generate a fresh Ed25519 key pair with Web Crypto. */
export async function generateEd25519KeyPair(): Promise<Ed25519KeyPair> {
  const generated = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  if (!('privateKey' in generated)) {
    throw new CryptoError('invalid_key', 'Web Crypto did not return a key pair');
  }
  const privateJwk = parsePrivateJwk(await exportJWK(generated.privateKey));
  const publicJwk = await toKeyedPublicJwk(privateJwk);
  return { privateJwk, publicJwk, kid: publicJwk.kid };
}
