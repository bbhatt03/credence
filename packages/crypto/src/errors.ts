/** Stable error codes for every failure in this package. */
export type CryptoErrorCode =
  | 'jcs_invalid_value'
  | 'invalid_key'
  | 'jws_malformed'
  | 'jws_header_invalid'
  | 'jws_signature_invalid'
  | 'payload_not_canonical'
  | 'payload_invalid'
  | 'kid_mismatch'
  | 'certification_invalid'
  | 'certification_not_yet_valid'
  | 'certification_expired'
  | 'chain_invalid';

/** Error thrown by `@agent-registry/crypto`. Messages never contain key material. */
export class CryptoError extends Error {
  override readonly name = 'CryptoError';
  readonly code: CryptoErrorCode;

  constructor(code: CryptoErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}

/** True if `error` is a CryptoError with the given code. */
export function isCryptoError(error: unknown, code?: CryptoErrorCode): error is CryptoError {
  return error instanceof CryptoError && (code === undefined || error.code === code);
}
