import { CIMD_LIMITS } from './constants.ts';
import { isIpLiteral, normalizeDomain } from './domain.ts';
import { err, ok, type Result } from './result.ts';

/** Why a CIMD URL was rejected at registration (SPEC §3.1). */
export type CimdUrlError =
  | 'invalid_url'
  | 'too_long'
  | 'not_https'
  | 'has_userinfo'
  | 'has_fragment'
  | 'non_default_port'
  | 'ip_literal'
  | 'invalid_host'
  | 'dot_segment'
  | 'missing_path'
  | 'not_canonical';

/** A CIMD URL that passed all structural checks. */
export interface ValidCimdUrl {
  /** The URL exactly as registered (already in canonical WHATWG form). */
  readonly url: string;
  /** Normalized hostname (lowercase, ASCII). */
  readonly host: string;
}

// Whitespace, ASCII control characters and backslashes are never valid in a registered URL.
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const UNSAFE_CHARS = /[\s\u0000-\u001f\u007f\\]/u;
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;
const HTTPS_PREFIX = 'https://';

function rawAuthority(input: string): string {
  const rest = input.slice(HTTPS_PREFIX.length);
  const end = rest.search(/[/?#]/);
  return end === -1 ? rest : rest.slice(0, end);
}

function rawPath(input: string): string {
  const rest = input.slice(HTTPS_PREFIX.length);
  const start = rest.indexOf('/');
  if (start === -1) {
    return '';
  }
  const path = rest.slice(start);
  const end = path.search(/[?#]/);
  return end === -1 ? path : path.slice(0, end);
}

interface IdentifierRules {
  readonly requirePath: boolean;
  readonly allowQuery: boolean;
}

function checkHttpsIdentifier(
  input: string,
  rules: IdentifierRules,
): Result<ValidCimdUrl, CimdUrlError | 'has_query'> {
  if (input.length > CIMD_LIMITS.maxUrlLength) {
    return err('too_long');
  }
  if (UNSAFE_CHARS.test(input)) {
    return err('invalid_url');
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return err('invalid_url');
  }
  if (url.protocol !== 'https:' || !input.startsWith(HTTPS_PREFIX)) {
    return err('not_https');
  }
  const authority = rawAuthority(input);
  if (authority.includes('@') || url.username !== '' || url.password !== '') {
    return err('has_userinfo');
  }
  if (input.includes('#')) {
    return err('has_fragment');
  }
  if (!rules.allowQuery && input.includes('?')) {
    return err('has_query');
  }
  if (authority.startsWith('[') || isIpLiteral(url.hostname)) {
    return err('ip_literal');
  }
  if (authority.includes(':')) {
    return err('non_default_port');
  }
  if (url.hostname.endsWith('.')) {
    return err('invalid_host');
  }
  const domain = normalizeDomain(url.hostname);
  if (!domain.ok) {
    return err(domain.error === 'ip_literal' ? 'ip_literal' : 'invalid_host');
  }
  if (
    rawPath(input)
      .split('/')
      .some((segment) => DOT_SEGMENT.test(segment))
  ) {
    return err('dot_segment');
  }
  const hasPath = url.pathname !== '/';
  if (rules.requirePath && !hasPath) {
    return err('missing_path');
  }
  // WHATWG serialization adds "/" to a bare origin; accept that one difference for issuers.
  const canonical = url.href === input || (!hasPath && url.search === '' && url.origin === input);
  if (!canonical) {
    return err('not_canonical');
  }
  return ok({ url: input, host: domain.value });
}

/**
 * Validate a CIMD `client_id` URL for registration (SPEC §3.1, CIMD draft-02 §3).
 * Structural checks only — DNS/SSRF checks happen at fetch time. The URL must already be in
 * canonical WHATWG form so that the exact-match `client_id` comparison is unambiguous.
 */
export function validateCimdUrl(input: string): Result<ValidCimdUrl, CimdUrlError> {
  const result = checkHttpsIdentifier(input, { requirePath: true, allowQuery: true });
  if (result.ok) {
    return result;
  }
  // `has_query` cannot occur when queries are allowed; map it defensively to narrow the type.
  return err(result.error === 'has_query' ? 'invalid_url' : result.error);
}

/** Why an issuer URL was rejected. */
export type IssuerUrlError = CimdUrlError | 'has_query';

/**
 * Validate an OAuth issuer URL (RFC 8414 §2: https, no query, no fragment; path optional).
 */
export function validateIssuerUrl(input: string): Result<ValidCimdUrl, IssuerUrlError> {
  return checkHttpsIdentifier(input, { requirePath: false, allowQuery: false });
}

/**
 * Normalize a client/issuer URL into the lookup key used by the feed index (SPEC §6).
 * Lowercases scheme and host, converts IDNs to ASCII, removes a trailing dot on the host and the
 * default port, keeps path and query exactly. Returns `invalid_url` for anything that cannot be a
 * registered identifier (non-https, userinfo, fragment, unparsable).
 */
export function normalizeLookupUrl(input: string): Result<string, 'invalid_url'> {
  if (input.length > CIMD_LIMITS.maxUrlLength || UNSAFE_CHARS.test(input)) {
    return err('invalid_url');
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return err('invalid_url');
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    return err('invalid_url');
  }
  if (input.includes('#')) {
    return err('invalid_url');
  }
  const host = url.hostname.endsWith('.') ? url.hostname.slice(0, -1) : url.hostname;
  if (host.length === 0) {
    return err('invalid_url');
  }
  const port = url.port === '' ? '' : `:${url.port}`;
  return ok(`https://${host}${port}${url.pathname}${url.search}`);
}
