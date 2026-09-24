/**
 * Passphrase protection for the offline root private key, using standard JWE (RFC 7516/7518):
 * `alg: PBES2-HS512+A256KW` (PBKDF2-SHA512 key wrap) and `enc: A256GCM`. No custom crypto.
 */
import { parsePrivateJwk, utf8Decode, utf8Encode } from '@agent-registry/crypto';
import type { Ed25519PrivateJwk } from '@agent-registry/spec';
import {
  CompactEncrypt,
  compactDecrypt,
  decodeProtectedHeader,
  type ProtectedHeaderParameters,
} from 'jose';

import { ToolError } from './io.ts';

/** PBKDF2 iteration count for new root key files (OWASP 2023 guidance for PBKDF2-HMAC-SHA512: ≥210k). */
export const DEFAULT_PBES2_COUNT = 600_000;
/** Minimum passphrase length accepted when creating a root key file. */
export const MIN_PASSPHRASE_LENGTH = 16;
const MAX_PBES2_COUNT = 10_000_000;
/** Files protected by fewer iterations are refused rather than silently trusted. */
export const MIN_PBES2_COUNT = 100_000;
const KEY_WRAP_ALG = 'PBES2-HS512+A256KW';
const CONTENT_ENC = 'A256GCM';

/** Encrypt a root private JWK under a passphrase. */
export async function encryptRootKey(
  privateJwk: Ed25519PrivateJwk,
  passphrase: string,
  pbes2Count: number = DEFAULT_PBES2_COUNT,
): Promise<string> {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new ToolError(`passphrase must be at least ${String(MIN_PASSPHRASE_LENGTH)} characters`);
  }
  if (
    !Number.isSafeInteger(pbes2Count) ||
    pbes2Count < MIN_PBES2_COUNT ||
    pbes2Count > MAX_PBES2_COUNT
  ) {
    throw new ToolError('PBES2 iteration count out of range');
  }
  // jose ignores a `p2c` placed in the protected header; it must be set as a key-management
  // parameter, otherwise the library default (2048 iterations) is silently used.
  return new CompactEncrypt(utf8Encode(JSON.stringify(privateJwk)))
    .setProtectedHeader({ alg: KEY_WRAP_ALG, enc: CONTENT_ENC, cty: 'jwk+json' })
    .setKeyManagementParameters({ p2c: pbes2Count })
    .encrypt(utf8Encode(passphrase));
}

/** Decrypt a root key file; errors never reveal whether the passphrase or the file is at fault. */
export async function decryptRootKey(jwe: string, passphrase: string): Promise<Ed25519PrivateJwk> {
  let header: ProtectedHeaderParameters;
  try {
    header = decodeProtectedHeader(jwe.trim());
  } catch {
    throw new ToolError('root key file is not a compact JWE');
  }
  const iterations = header['p2c'];
  if (typeof iterations !== 'number' || iterations < MIN_PBES2_COUNT) {
    throw new ToolError(
      `root key file uses fewer than ${String(MIN_PBES2_COUNT)} PBKDF2 iterations; re-encrypt it`,
    );
  }
  let plaintext: Uint8Array;
  try {
    ({ plaintext } = await compactDecrypt(jwe.trim(), utf8Encode(passphrase), {
      keyManagementAlgorithms: [KEY_WRAP_ALG],
      contentEncryptionAlgorithms: [CONTENT_ENC],
      maxPBES2Count: MAX_PBES2_COUNT,
    }));
  } catch {
    throw new ToolError('cannot decrypt root key: wrong passphrase or corrupted file');
  }
  try {
    return parsePrivateJwk(JSON.parse(utf8Decode(plaintext)));
  } catch {
    throw new ToolError('root key file does not contain an Ed25519 private JWK');
  }
}
