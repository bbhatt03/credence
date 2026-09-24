/**
 * Feed verification (SPEC §8). Independent of the registry's internal crypto package on purpose:
 * relying parties get a small, auditable implementation on top of `jose` and Web Crypto.
 */
import {
  JWS_ALG,
  JWS_TYP,
  MAX_CERTIFICATION_LIFETIME_DAYS,
  isRecord,
  parseEd25519PublicJwk,
  parseFeedJwks,
  parseFeedPayload,
  parseKeyCertificationPayload,
  parseKeyRevocationPayload,
  type FeedJwks,
  type FeedPayload,
} from '@agent-registry/spec';
import { base64url, calculateJwkThumbprint, compactVerify, importJWK } from 'jose';

import type { RootPublicJwk } from './types.ts';

/** A verification failure. Always mapped to `feed_invalid`; `message` is for logs only. */
export class InvalidFeed extends Error {
  override readonly name = 'InvalidFeed';
}

const DAY_MS = 24 * 60 * 60 * 1000;
const COMPACT_JWS = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const ALLOWED_HEADER = new Set(['alg', 'kid', 'typ']);
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

interface Header {
  readonly kid: string;
  readonly typ: string;
}

/** Strictly decode a protected header: only alg=EdDSA, kid, typ. */
export function decodeHeader(jws: string, expectedTyp: string): Header {
  if (!COMPACT_JWS.test(jws)) {
    throw new InvalidFeed('not a compact JWS');
  }
  let header: unknown;
  try {
    header = JSON.parse(decoder.decode(base64url.decode(jws.slice(0, jws.indexOf('.')))));
  } catch {
    throw new InvalidFeed('protected header is not JSON');
  }
  if (!isRecord(header) || Object.keys(header).some((key) => !ALLOWED_HEADER.has(key))) {
    throw new InvalidFeed('protected header has unexpected members');
  }
  if (
    header['alg'] !== JWS_ALG ||
    header['typ'] !== expectedTyp ||
    typeof header['kid'] !== 'string' ||
    header['kid'] === ''
  ) {
    throw new InvalidFeed(`protected header must be alg=${JWS_ALG}, typ=${expectedTyp} with a kid`);
  }
  return { kid: header['kid'], typ: expectedTyp };
}

async function ed25519Key(x: string): Promise<CryptoKey> {
  const key = await importJWK({ kty: 'OKP', crv: 'Ed25519', x }, JWS_ALG);
  if (key instanceof Uint8Array) {
    throw new InvalidFeed('unexpected key type');
  }
  return key;
}

async function thumbprint(x: string): Promise<string> {
  return calculateJwkThumbprint({ kty: 'OKP', crv: 'Ed25519', x }, 'sha256');
}

/** Verify signature and return the parsed JSON payload. */
async function verifyJson(jws: string, x: string): Promise<unknown> {
  let payload: Uint8Array;
  try {
    ({ payload } = await compactVerify(jws, await ed25519Key(x), { algorithms: [JWS_ALG] }));
  } catch {
    throw new InvalidFeed('signature verification failed');
  }
  try {
    return JSON.parse(decoder.decode(payload));
  } catch {
    throw new InvalidFeed('payload is not UTF-8 JSON');
  }
}

/** A pinned root, pre-processed once. */
export interface PinnedRoot {
  readonly x: string;
  readonly kid: string;
}

export async function pinRoot(root: RootPublicJwk): Promise<PinnedRoot> {
  // Callers may be plain JavaScript: validate the runtime value, not the static type.
  const parsed = parseEd25519PublicJwk(root);
  if (!parsed.ok) {
    throw new InvalidFeed('rootPublicJwk must be a public Ed25519 JWK');
  }
  return { x: parsed.value.x, kid: await thumbprint(parsed.value.x) };
}

/** Parse JWKS text. */
export function parseJwksText(text: string): FeedJwks {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new InvalidFeed('JWKS is not JSON');
  }
  const parsed = parseFeedJwks(value);
  if (!parsed.ok) {
    throw new InvalidFeed(`JWKS invalid at ${parsed.error.path}`);
  }
  return parsed.value;
}

/** Verify the optional root-signed revocation list; returns revoked kids (empty if absent). */
export async function revokedKids(jwks: FeedJwks, root: PinnedRoot): Promise<string[]> {
  if (jwks.key_revocations === undefined) {
    return [];
  }
  const header = decodeHeader(jwks.key_revocations, JWS_TYP.keyRevocation);
  if (header.kid !== root.kid) {
    throw new InvalidFeed('key revocation list not signed by the pinned root');
  }
  const parsed = parseKeyRevocationPayload(await verifyJson(jwks.key_revocations, root.x));
  if (!parsed.ok) {
    throw new InvalidFeed('key revocation list payload invalid');
  }
  return [...parsed.value.revoked_kids];
}

/** A feed key whose certification chains to the pinned root. */
export interface CertifiedKey {
  readonly kid: string;
  readonly x: string;
  readonly notBefore: number;
  readonly notAfter: number;
}

/** Verify a key certification against the pinned root and check it is valid at `now` (± skew). */
export async function certifiedKey(
  certification: string,
  root: PinnedRoot,
  now: number,
  skewMs: number,
): Promise<CertifiedKey> {
  const header = decodeHeader(certification, JWS_TYP.keyCertification);
  if (header.kid !== root.kid) {
    throw new InvalidFeed('feed key certification not signed by the pinned root');
  }
  const parsed = parseKeyCertificationPayload(await verifyJson(certification, root.x));
  if (!parsed.ok) {
    throw new InvalidFeed('feed key certification payload invalid');
  }
  const cert = parsed.value;
  if ((await thumbprint(cert.jwk.x)) !== cert.kid) {
    throw new InvalidFeed('certified kid is not the thumbprint of the certified key');
  }
  const notBefore = Date.parse(cert.not_before);
  const notAfter = Date.parse(cert.not_after);
  if (notAfter - notBefore > MAX_CERTIFICATION_LIFETIME_DAYS * DAY_MS) {
    throw new InvalidFeed('feed key certification lifetime exceeds maximum');
  }
  if (now + skewMs < notBefore || now - skewMs >= notAfter) {
    throw new InvalidFeed('feed key certification is not valid now');
  }
  return { kid: cert.kid, x: cert.jwk.x, notBefore, notAfter };
}

export interface FeedVerifyContext {
  readonly root: PinnedRoot;
  readonly jwks: FeedJwks;
  readonly revoked: ReadonlySet<string>;
  readonly now: number;
  readonly skewMs: number;
  readonly expiryGraceMs: number;
}

/**
 * Verify a feed JWS end to end. Rollback/equivocation checks happen in the verifier, which knows
 * the history of serials it has accepted.
 */
export async function verifyFeedJws(
  jws: string,
  context: FeedVerifyContext,
): Promise<{ readonly payload: FeedPayload; readonly kid: string }> {
  const { kid } = decodeHeader(jws, JWS_TYP.feed);
  if (context.revoked.has(kid)) {
    throw new InvalidFeed(`feed key ${kid} has been revoked by the root`);
  }
  const certification = context.jwks.certifications[kid];
  if (certification === undefined || !context.jwks.keys.some((key) => key.kid === kid)) {
    throw new InvalidFeed(`feed key ${kid} is not in the JWKS`);
  }
  const key = await certifiedKey(certification, context.root, context.now, context.skewMs);
  if (key.kid !== kid) {
    throw new InvalidFeed('JWKS certification is for a different key');
  }
  const parsed = parseFeedPayload(await verifyJson(jws, key.x));
  if (!parsed.ok) {
    throw new InvalidFeed(`feed payload invalid at ${parsed.error.path}`);
  }
  const payload = parsed.value;
  const issuedAt = Date.parse(payload.issued_at);
  if (issuedAt < key.notBefore - context.skewMs || issuedAt >= key.notAfter) {
    throw new InvalidFeed('feed issued outside its key certification window');
  }
  if (issuedAt > context.now + context.skewMs) {
    throw new InvalidFeed('feed issued in the future');
  }
  if (Date.parse(payload.expires_at) + context.expiryGraceMs < context.now) {
    throw new InvalidFeed('feed expired');
  }
  return { payload, kid };
}
