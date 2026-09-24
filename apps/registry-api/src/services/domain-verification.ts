/**
 * Domain-control verification (SPEC §4): DNS TXT at `_agent-registry-challenge.<domain>` or an HTTPS
 * file at `/.well-known/agent-registry-challenge.txt`. Tokens are 256-bit, stored hashed, and bound
 * to one verification record. The record must stay published: daily re-checks compare against it.
 */
import { utf8Decode } from '@agent-registry/crypto';
import { DOMAIN_CHALLENGE } from '@agent-registry/spec';

import { hashToken, timingSafeEqual } from '../lib/crypto-utils.ts';
import type { DnsResolver } from '../net/dns.ts';
import { SafeFetchError, type SafeFetcher } from '../net/safe-fetch.ts';

export type DomainMethod = 'dns_txt' | 'well_known';

/** Where and what the builder must publish. */
export interface ChallengeInstructions {
  readonly method: DomainMethod;
  readonly record_name?: string;
  readonly record_type?: 'TXT';
  readonly url?: string;
  readonly value: string;
}

export function challengeValue(token: string): string {
  return `${DOMAIN_CHALLENGE.valuePrefix}${token}`;
}

export function challengeInstructions(
  domain: string,
  method: DomainMethod,
  token: string,
): ChallengeInstructions {
  const value = challengeValue(token);
  return method === 'dns_txt'
    ? { method, record_name: `${DOMAIN_CHALLENGE.dnsLabel}.${domain}`, record_type: 'TXT', value }
    : { method, url: `https://${domain}${DOMAIN_CHALLENGE.wellKnownPath}`, value };
}

/** Outcome of one check. `found` = the expected token is published. */
export type CheckOutcome =
  | { readonly found: true }
  | { readonly found: false; readonly reason: 'not_published' | 'lookup_failed' };

async function candidatesFromDns(domain: string, resolver: DnsResolver): Promise<string[] | null> {
  try {
    return await resolver.resolve(`${DOMAIN_CHALLENGE.dnsLabel}.${domain}`, 'TXT');
  } catch {
    return null;
  }
}

async function candidatesFromWellKnown(
  domain: string,
  safeFetch: SafeFetcher,
): Promise<string[] | null> {
  try {
    const { body } = await safeFetch(`https://${domain}${DOMAIN_CHALLENGE.wellKnownPath}`, {
      maxBytes: 1024,
      timeoutMs: 5000,
      acceptContentTypes: ['text/plain'],
      accept: 'text/plain',
    });
    return utf8Decode(body).split(/\r?\n/);
  } catch (error) {
    if (error instanceof SafeFetchError && error.code === 'bad_status') {
      return [];
    }
    return null;
  }
}

/** Check whether the token whose hash is `tokenHash` is currently published for `domain`. */
export async function checkDomainChallenge(
  domain: string,
  method: DomainMethod,
  tokenHash: string,
  net: { readonly resolver: DnsResolver; readonly safeFetch: SafeFetcher },
): Promise<CheckOutcome> {
  const candidates =
    method === 'dns_txt'
      ? await candidatesFromDns(domain, net.resolver)
      : await candidatesFromWellKnown(domain, net.safeFetch);
  if (candidates === null) {
    return { found: false, reason: 'lookup_failed' };
  }
  for (const candidate of candidates.slice(0, 50)) {
    const value = candidate.trim();
    if (!value.startsWith(DOMAIN_CHALLENGE.valuePrefix)) {
      continue;
    }
    const token = value.slice(DOMAIN_CHALLENGE.valuePrefix.length);
    if (/^[A-Za-z0-9_-]{43}$/.test(token) && timingSafeEqual(await hashToken(token), tokenHash)) {
      return { found: true };
    }
  }
  return { found: false, reason: 'not_published' };
}
