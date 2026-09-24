import {
  JWS_TYP,
  MAX_CERTIFICATION_LIFETIME_DAYS,
  PURPOSE,
  parseKeyCertificationPayload,
  parseKeyRevocationPayload,
  toRfc3339UtcSeconds,
  type Ed25519PrivateJwk,
  type Ed25519PublicJwk,
  type KeyCertificationPayload,
  type KeyRevocationPayload,
} from '@agent-registry/spec';

import { CryptoError } from './errors.ts';
import { signCanonicalJson, verifyCanonicalJson } from './jws.ts';
import { computeKid, publicJwkFromPrivate, type KeyedPublicJwk } from './keys.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Tolerated clock difference when checking certification validity windows. */
export const DEFAULT_CLOCK_SKEW_SECONDS = 300;

/** Input for {@link certifyFeedKey}. */
export interface CertifyFeedKeyInput {
  readonly rootPrivateJwk: Ed25519PrivateJwk;
  readonly feedPublicJwk: Ed25519PublicJwk;
  readonly notBefore: Date;
  readonly notAfter: Date;
}

/**
 * Root-sign a certification binding a feed signing key to a validity window (SPEC §5.5).
 * @throws {CryptoError} `certification_invalid` for an empty or over-long window, `invalid_key`
 */
export async function certifyFeedKey(input: CertifyFeedKeyInput): Promise<string> {
  const lifetimeMs = input.notAfter.getTime() - input.notBefore.getTime();
  if (!(lifetimeMs > 0)) {
    throw new CryptoError('certification_invalid', 'not_after must be after not_before');
  }
  if (lifetimeMs > MAX_CERTIFICATION_LIFETIME_DAYS * DAY_MS) {
    throw new CryptoError(
      'certification_invalid',
      `lifetime exceeds ${String(MAX_CERTIFICATION_LIFETIME_DAYS)} days`,
    );
  }
  const root = await publicJwkFromPrivate(input.rootPrivateJwk);
  const kid = await computeKid(input.feedPublicJwk);
  const payload: KeyCertificationPayload = {
    purpose: PURPOSE.feedSigning,
    kid,
    jwk: { kty: 'OKP', crv: 'Ed25519', x: input.feedPublicJwk.x },
    not_before: toRfc3339UtcSeconds(input.notBefore),
    not_after: toRfc3339UtcSeconds(input.notAfter),
  };
  return signCanonicalJson(payload, {
    privateJwk: input.rootPrivateJwk,
    kid: root.kid,
    typ: JWS_TYP.keyCertification,
  });
}

/** A certification whose signature, binding and lifetime have been checked. */
export interface VerifiedCertification {
  readonly kid: string;
  readonly jwk: KeyedPublicJwk;
  readonly notBefore: Date;
  readonly notAfter: Date;
}

/** Options for {@link verifyFeedKeyCertification}. */
export interface VerifyCertificationOptions {
  readonly rootPublicJwk: Ed25519PublicJwk;
  /** When set, the validity window is checked against this instant. */
  readonly now?: Date;
  readonly clockSkewSeconds?: number;
}

/**
 * Verify a feed-key certification against the pinned root key.
 * Checks: root `kid`, signature, canonical payload, schema, `kid` = RFC 7638 thumbprint of the
 * certified key, lifetime ≤ max, and (if `now` is given) the validity window.
 * @throws {CryptoError}
 */
export async function verifyFeedKeyCertification(
  jws: string,
  options: VerifyCertificationOptions,
): Promise<VerifiedCertification> {
  const rootKid = await computeKid(options.rootPublicJwk);
  const { value } = await verifyCanonicalJson(jws, {
    publicJwk: options.rootPublicJwk,
    expectedTyp: JWS_TYP.keyCertification,
    expectedKid: rootKid,
  });
  const parsed = parseKeyCertificationPayload(value);
  if (!parsed.ok) {
    throw new CryptoError('certification_invalid', `${parsed.error.path} ${parsed.error.message}`);
  }
  const cert = parsed.value;
  const actualKid = await computeKid(cert.jwk);
  if (actualKid !== cert.kid) {
    throw new CryptoError(
      'kid_mismatch',
      'certified kid is not the thumbprint of the certified key',
    );
  }
  const notBefore = new Date(cert.not_before);
  const notAfter = new Date(cert.not_after);
  if (notAfter.getTime() - notBefore.getTime() > MAX_CERTIFICATION_LIFETIME_DAYS * DAY_MS) {
    throw new CryptoError('certification_invalid', 'certification lifetime exceeds maximum');
  }
  if (options.now !== undefined) {
    const skewMs = (options.clockSkewSeconds ?? DEFAULT_CLOCK_SKEW_SECONDS) * 1000;
    if (options.now.getTime() + skewMs < notBefore.getTime()) {
      throw new CryptoError('certification_not_yet_valid', 'certification is not yet valid');
    }
    if (options.now.getTime() - skewMs >= notAfter.getTime()) {
      throw new CryptoError('certification_expired', 'certification has expired');
    }
  }
  return {
    kid: cert.kid,
    jwk: { kty: 'OKP', crv: 'Ed25519', x: cert.jwk.x, kid: cert.kid, use: 'sig', alg: 'EdDSA' },
    notBefore,
    notAfter,
  };
}

/** Root-sign a list of revoked feed-key ids. */
export async function signKeyRevocations(input: {
  readonly rootPrivateJwk: Ed25519PrivateJwk;
  readonly revokedKids: readonly string[];
  readonly issuedAt: Date;
}): Promise<string> {
  const root = await publicJwkFromPrivate(input.rootPrivateJwk);
  const payload: KeyRevocationPayload = {
    purpose: PURPOSE.feedKeyRevocation,
    revoked_kids: [...new Set(input.revokedKids)].sort(),
    issued_at: toRfc3339UtcSeconds(input.issuedAt),
  };
  const parsed = parseKeyRevocationPayload(payload);
  if (!parsed.ok) {
    throw new CryptoError('certification_invalid', `${parsed.error.path} ${parsed.error.message}`);
  }
  return signCanonicalJson(parsed.value, {
    privateJwk: input.rootPrivateJwk,
    kid: root.kid,
    typ: JWS_TYP.keyRevocation,
  });
}

/** Verify a root-signed key-revocation list. */
export async function verifyKeyRevocations(
  jws: string,
  options: { readonly rootPublicJwk: Ed25519PublicJwk },
): Promise<KeyRevocationPayload> {
  const { value } = await verifyCanonicalJson(jws, {
    publicJwk: options.rootPublicJwk,
    expectedTyp: JWS_TYP.keyRevocation,
    expectedKid: await computeKid(options.rootPublicJwk),
  });
  const parsed = parseKeyRevocationPayload(value);
  if (!parsed.ok) {
    throw new CryptoError('certification_invalid', `${parsed.error.path} ${parsed.error.message}`);
  }
  return parsed.value;
}
