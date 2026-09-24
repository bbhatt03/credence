import {
  JWS_ALG,
  isRecord,
  type Ed25519PrivateJwk,
  type Ed25519PublicJwk,
} from '@agent-registry/spec';
import { CompactSign, compactVerify } from 'jose';

import { base64urlDecode, utf8Decode } from './encoding.ts';
import { CryptoError } from './errors.ts';
import { canonicalBytes, canonicalize } from './jcs.ts';
import { importSigningKey, importVerificationKey } from './keys.ts';

/** Protected header of every JWS in this protocol. */
export interface ProtocolJwsHeader {
  readonly alg: typeof JWS_ALG;
  readonly kid: string;
  readonly typ: string;
}

/** Default upper bound on a compact JWS we are willing to parse (32 MiB). */
export const DEFAULT_MAX_JWS_LENGTH = 32 * 1024 * 1024;

const COMPACT_JWS = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+$/;
const ALLOWED_HEADER_MEMBERS = new Set(['alg', 'kid', 'typ']);

/**
 * Decode and strictly validate the protected header of a compact JWS without verifying it.
 * Only `alg: EdDSA`, a string `kid` and a string `typ` are allowed; any other member (including
 * `crit`, `b64`, `jwk`, `jku`, `x5u`) is rejected so no header can change how verification works.
 * @throws {CryptoError} `jws_malformed` or `jws_header_invalid`
 */
export function decodeProtocolHeader(
  jws: string,
  maxLength = DEFAULT_MAX_JWS_LENGTH,
): ProtocolJwsHeader {
  if (jws.length > maxLength || !COMPACT_JWS.test(jws)) {
    throw new CryptoError('jws_malformed', 'not a compact JWS');
  }
  const encodedHeader = jws.slice(0, jws.indexOf('.'));
  let header: unknown;
  try {
    header = JSON.parse(utf8Decode(base64urlDecode(encodedHeader)));
  } catch (error) {
    throw new CryptoError('jws_malformed', 'protected header is not valid JSON', { cause: error });
  }
  if (!isRecord(header)) {
    throw new CryptoError('jws_header_invalid', 'protected header must be an object');
  }
  for (const member of Object.keys(header)) {
    if (!ALLOWED_HEADER_MEMBERS.has(member)) {
      throw new CryptoError('jws_header_invalid', `unsupported header member ${member}`);
    }
  }
  const { alg, kid, typ } = header;
  if (alg !== JWS_ALG) {
    throw new CryptoError('jws_header_invalid', 'alg must be EdDSA');
  }
  if (typeof kid !== 'string' || kid.length === 0 || kid.length > 128) {
    throw new CryptoError('jws_header_invalid', 'kid must be a non-empty string');
  }
  if (typeof typ !== 'string' || typ.length === 0 || typ.length > 64) {
    throw new CryptoError('jws_header_invalid', 'typ must be a non-empty string');
  }
  return { alg: JWS_ALG, kid, typ };
}

/** Sign bytes as a compact JWS with header `{alg: EdDSA, kid, typ}`. */
export async function signCompactJws(
  payload: Uint8Array,
  options: { readonly privateJwk: Ed25519PrivateJwk; readonly kid: string; readonly typ: string },
): Promise<string> {
  const key = await importSigningKey(options.privateJwk);
  return new CompactSign(payload)
    .setProtectedHeader({ alg: JWS_ALG, kid: options.kid, typ: options.typ })
    .sign(key);
}

/** Options for {@link verifyCompactJws}. */
export interface VerifyJwsOptions {
  readonly publicJwk: Ed25519PublicJwk;
  readonly expectedTyp: string;
  /** When set, the header `kid` must equal this value. */
  readonly expectedKid?: string;
  readonly maxLength?: number;
}

/**
 * Verify a compact JWS: strict header checks, then an EdDSA signature check under `publicJwk`.
 * @returns the verified header and raw payload bytes
 * @throws {CryptoError} `jws_malformed`, `jws_header_invalid`, `kid_mismatch`, `jws_signature_invalid`
 */
export async function verifyCompactJws(
  jws: string,
  options: VerifyJwsOptions,
): Promise<{ readonly header: ProtocolJwsHeader; readonly payload: Uint8Array }> {
  const header = decodeProtocolHeader(jws, options.maxLength);
  if (header.typ !== options.expectedTyp) {
    throw new CryptoError('jws_header_invalid', `typ must be ${options.expectedTyp}`);
  }
  if (options.expectedKid !== undefined && header.kid !== options.expectedKid) {
    throw new CryptoError('kid_mismatch', 'kid does not match the expected key');
  }
  const key = await importVerificationKey(options.publicJwk);
  try {
    const { payload } = await compactVerify(jws, key, { algorithms: [JWS_ALG] });
    return { header, payload };
  } catch (error) {
    throw new CryptoError('jws_signature_invalid', 'signature verification failed', {
      cause: error,
    });
  }
}

/** Sign a JSON value: payload is its RFC 8785 canonical UTF-8 form. */
export async function signCanonicalJson(
  value: unknown,
  options: { readonly privateJwk: Ed25519PrivateJwk; readonly kid: string; readonly typ: string },
): Promise<string> {
  return signCompactJws(canonicalBytes(value), options);
}

/**
 * Verify a JWS whose payload must be canonical JSON. Rejects payloads that are validly signed but
 * not in RFC 8785 form, so every signed document has exactly one byte representation.
 * @throws {CryptoError} as {@link verifyCompactJws}, plus `payload_invalid`, `payload_not_canonical`
 */
export async function verifyCanonicalJson(
  jws: string,
  options: VerifyJwsOptions,
): Promise<{ readonly header: ProtocolJwsHeader; readonly value: unknown }> {
  const { header, payload } = await verifyCompactJws(jws, options);
  let text: string;
  let value: unknown;
  try {
    text = utf8Decode(payload);
    value = JSON.parse(text);
  } catch (error) {
    throw new CryptoError('payload_invalid', 'payload is not UTF-8 JSON', { cause: error });
  }
  let canonical: string;
  try {
    canonical = canonicalize(value);
  } catch (error) {
    throw new CryptoError('payload_invalid', 'payload cannot be canonicalized', { cause: error });
  }
  if (canonical !== text) {
    throw new CryptoError('payload_not_canonical', 'payload is not RFC 8785 canonical JSON');
  }
  return { header, value };
}
