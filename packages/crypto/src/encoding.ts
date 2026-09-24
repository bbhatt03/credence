import { base64url } from 'jose';

const encoder = new TextEncoder();
const strictDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

/** UTF-8 encode a string. */
export function utf8Encode(value: string): Uint8Array {
  return encoder.encode(value);
}

/** Strict UTF-8 decode; throws TypeError on invalid sequences. */
export function utf8Decode(bytes: Uint8Array): string {
  return strictDecoder.decode(bytes);
}

/** base64url (no padding) encode. */
export function base64urlEncode(bytes: Uint8Array): string {
  return base64url.encode(bytes);
}

/** base64url decode; throws on invalid input. */
export function base64urlDecode(value: string): Uint8Array {
  return base64url.decode(value);
}

/** Lowercase hex encode. */
export function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

/** Decode lowercase or uppercase hex; throws RangeError on malformed input. */
export function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new RangeError('invalid hex string');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** Concatenate byte arrays. */
export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
