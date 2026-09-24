import { base64urlEncode, sha256Hex, toHex, utf8Encode } from '@agent-registry/crypto';

/** 256-bit random token, base64url (43 chars). */
export function randomToken(randomBytes: (n: number) => Uint8Array): string {
  return base64urlEncode(randomBytes(32));
}

/** SHA-256 hex of a UTF-8 string (for storing tokens and session ids). */
export async function hashToken(token: string): Promise<string> {
  return sha256Hex(token);
}

/** HMAC-SHA256 hex. */
export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    utf8Encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8Encode(message))));
}

/** Constant-time string comparison (for secrets of equal expected length). */
export function timingSafeEqual(a: string, b: string): boolean {
  const left = utf8Encode(a);
  const right = utf8Encode(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

/** Keyed hash of an IP address (brief §8: IPs hashed with a secret salt). Truncated to 32 hex chars. */
export async function hashIp(secret: string, ip: string | null): Promise<string | null> {
  return ip === null ? null : (await hmacHex(secret, `ip:${ip}`)).slice(0, 32);
}
