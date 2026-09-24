import { toHex, utf8Encode } from './encoding.ts';
import { canonicalBytes } from './jcs.ts';

/** SHA-256 via Web Crypto. */
export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  // Copy into a fresh ArrayBuffer-backed view: Web Crypto rejects SharedArrayBuffer-backed input.
  return new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(data)));
}

/** SHA-256 of bytes or a UTF-8 string, as lowercase hex. */
export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  return toHex(await sha256(typeof data === 'string' ? utf8Encode(data) : data));
}

/** SHA-256 of the JCS canonical form of a JSON value, as lowercase hex. */
export async function sha256CanonicalHex(value: unknown): Promise<string> {
  return toHex(await sha256(canonicalBytes(value)));
}
