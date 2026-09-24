import { err, ok, type Result } from './result.ts';

/** Why a domain name was rejected. */
export type DomainError = 'invalid_domain' | 'ip_literal' | 'too_long' | 'single_label';

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4_DOTTED = /^\d{1,3}(?:\.\d{1,3}){3}$/;
// Characters that would change how the string is parsed as a URL authority.
const FORBIDDEN_IN_DOMAIN = /[\s/\\?#@:[\]%]/u;

/** True if `hostname` (as produced by WHATWG URL) is an IP literal. */
export function isIpLiteral(hostname: string): boolean {
  return hostname.startsWith('[') || IPV4_DOTTED.test(hostname);
}

/**
 * Normalize a bare DNS domain name as entered by a builder (e.g. `Acme.COM.` → `acme.com`).
 * IDNs are converted to their ASCII (punycode) form. Rejects IP literals, single-label names,
 * ports, paths and anything else that is not a plain hostname.
 */
export function normalizeDomain(input: string): Result<string, DomainError> {
  if (input.length === 0 || input.length > 254 || FORBIDDEN_IN_DOMAIN.test(input)) {
    return err(input.length > 254 ? 'too_long' : 'invalid_domain');
  }
  let hostname: string;
  try {
    hostname = new URL(`https://${input}/`).hostname;
  } catch {
    return err('invalid_domain');
  }
  if (isIpLiteral(hostname)) {
    return err('ip_literal');
  }
  if (hostname.endsWith('.')) {
    hostname = hostname.slice(0, -1);
  }
  if (hostname.length > 253) {
    return err('too_long');
  }
  const labels = hostname.split('.');
  if (labels.length < 2) {
    return err('single_label');
  }
  // Numeric final labels (e.g. `acme.123`) never get here: WHATWG URL rejects them as bad IPv4.
  if (!labels.every((label) => LABEL.test(label))) {
    return err('invalid_domain');
  }
  return ok(hostname);
}

/** True if `host` equals `domain` or is a subdomain of it. Both must already be normalized. */
export function isHostWithinDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}
