/**
 * CIMD document validation (SPEC §3, draft-ietf-oauth-client-id-metadata-document-02).
 */
import { sha256CanonicalHex, utf8Decode } from '@agent-registry/crypto';
import { CIMD_LIMITS, isHostWithinDomain, validateCimdUrl } from '@agent-registry/spec';

import { ApiError } from '../lib/problem.ts';
import { SafeFetchError, type SafeFetcher } from '../net/safe-fetch.ts';

/** Why a CIMD document was rejected (stable codes shown to builders). */
export type CimdProblem =
  | 'url_invalid'
  | 'host_not_verified'
  | 'fetch_failed'
  | 'not_json'
  | 'not_object'
  | 'client_id_mismatch'
  | 'client_name_invalid'
  | 'redirect_uris_invalid'
  | 'client_secret_present'
  | 'private_key_present'
  | 'auth_method_invalid'
  | 'jwks_uri_invalid';

export interface CimdCheck {
  readonly clientName: string;
  readonly documentSha256: string;
}

const PRIVATE_JWK_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'k', 'oth'];
const SECRET_AUTH_METHODS = new Set([
  'client_secret_basic',
  'client_secret_post',
  'client_secret_jwt',
]);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function fail(problem: CimdProblem, detail: string): never {
  throw new ApiError('cimd_invalid', `${problem}: ${detail}`);
}

function isValidRedirectUri(value: unknown): boolean {
  if (typeof value !== 'string' || value.length > CIMD_LIMITS.maxUrlLength) {
    return false;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash !== '' || value.includes('#')) {
    return false;
  }
  return (
    url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))
  );
}

function containsPrivateKey(jwks: unknown): boolean {
  const keys = (jwks as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(keys)) {
    return false;
  }
  return keys.some(
    (key) =>
      typeof key === 'object' &&
      key !== null &&
      PRIVATE_JWK_MEMBERS.some((member) => member in key),
  );
}

/** Validate an already-parsed CIMD document against its URL. Exported for unit tests. */
export async function validateCimdDocument(cimdUrl: string, document: unknown): Promise<CimdCheck> {
  if (typeof document !== 'object' || document === null || Array.isArray(document)) {
    fail('not_object', 'document must be a JSON object');
  }
  const doc = document as Record<string, unknown>;
  if (doc['client_id'] !== cimdUrl) {
    fail('client_id_mismatch', 'client_id must exactly equal the document URL');
  }
  const clientName = doc['client_name'];
  if (typeof clientName !== 'string' || clientName.trim() === '' || clientName.length > 200) {
    fail('client_name_invalid', 'client_name must be a non-empty string of at most 200 characters');
  }
  const redirectUris = doc['redirect_uris'];
  if (
    !Array.isArray(redirectUris) ||
    redirectUris.length === 0 ||
    redirectUris.length > 50 ||
    !redirectUris.every(isValidRedirectUri)
  ) {
    fail(
      'redirect_uris_invalid',
      'redirect_uris must be 1-50 https or loopback http URLs without fragments',
    );
  }
  if ('client_secret' in doc || 'client_secret_expires_at' in doc) {
    fail('client_secret_present', 'client_secret must not appear in a public metadata document');
  }
  const authMethod = doc['token_endpoint_auth_method'];
  if (typeof authMethod === 'string' && SECRET_AUTH_METHODS.has(authMethod)) {
    fail('auth_method_invalid', 'shared-secret client authentication methods are not allowed');
  }
  if (containsPrivateKey(doc['jwks'])) {
    fail('private_key_present', 'jwks must contain public keys only');
  }
  const jwksUri = doc['jwks_uri'];
  if (jwksUri !== undefined && (typeof jwksUri !== 'string' || !jwksUri.startsWith('https://'))) {
    fail('jwks_uri_invalid', 'jwks_uri must be an https URL');
  }
  let documentSha256: string;
  try {
    documentSha256 = await sha256CanonicalHex(doc);
  } catch {
    fail('not_json', 'document contains values that are not valid JSON (e.g. lone surrogates)');
  }
  return { clientName: clientName.trim(), documentSha256 };
}

function describeFetchError(error: SafeFetchError): string {
  switch (error.code) {
    case 'redirect_not_allowed':
      return 'the URL redirected; CIMD documents must be served directly (no redirects)';
    case 'too_large':
      return `the document exceeds ${String(CIMD_LIMITS.maxBodyBytes)} bytes`;
    case 'bad_content_type':
      return 'the response Content-Type must be application/json';
    case 'blocked_address':
      return 'the host resolves to a private or reserved address';
    case 'timeout':
      return 'the request timed out';
    case 'bad_status':
      return error.message;
    case 'dns_failed':
    case 'no_address':
      return 'the host could not be resolved';
    case 'invalid_url':
    case 'network_error':
      return 'the document could not be fetched';
  }
}

/**
 * Validate the URL, check the host is inside one of the organization's verified domains, fetch the
 * document safely and validate it.
 */
export async function checkCimd(
  cimdUrl: string,
  verifiedDomains: readonly string[],
  safeFetch: SafeFetcher,
): Promise<CimdCheck> {
  const url = validateCimdUrl(cimdUrl);
  if (!url.ok) {
    fail('url_invalid', url.error);
  }
  if (!verifiedDomains.some((domain) => isHostWithinDomain(url.value.host, domain))) {
    fail(
      'host_not_verified',
      'the URL host must be a verified domain of this organization (or a subdomain of one)',
    );
  }
  let body: Uint8Array;
  try {
    ({ body } = await safeFetch(cimdUrl, {
      maxBytes: CIMD_LIMITS.maxBodyBytes,
      timeoutMs: CIMD_LIMITS.timeoutMs,
      acceptContentTypes: ['application/json'],
      accept: 'application/json',
    }));
  } catch (error) {
    if (error instanceof SafeFetchError) {
      fail('fetch_failed', describeFetchError(error));
    }
    throw error;
  }
  let document: unknown;
  try {
    document = JSON.parse(utf8Decode(body));
  } catch {
    fail('not_json', 'the response is not valid UTF-8 JSON');
  }
  return validateCimdDocument(cimdUrl, document);
}
