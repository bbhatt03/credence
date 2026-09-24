import { parsePrivateJwk, parsePublicJwk } from '@agent-registry/crypto';
import {
  err,
  ok,
  type Ed25519PrivateJwk,
  type Ed25519PublicJwk,
  type Result,
} from '@agent-registry/spec';

import type { Env } from './env.ts';

export const ENVIRONMENTS = ['development', 'test', 'staging', 'production'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

/** A feed signing key as configured (not yet checked against the root). */
export interface ConfiguredFeedKey {
  readonly privateJwk: Ed25519PrivateJwk;
  readonly certification: string;
}

/** Validated, typed configuration. */
export interface Config {
  readonly environment: Environment;
  readonly appOrigin: string;
  readonly secureCookies: boolean;
  readonly feedLifetimeSeconds: number;
  readonly adminGithubIds: ReadonlySet<number>;
  readonly devLogin: boolean;
  readonly devSimulatedNetwork: boolean;
  readonly dohUrl: string;
  readonly github: { readonly clientId: string; readonly clientSecret: string } | null;
  readonly sessionSecret: string;
  readonly ipHashSecret: string;
  readonly rootPublicJwk: Ed25519PublicJwk | null;
  readonly feedKeys: {
    readonly active: ConfiguredFeedKey | null;
    readonly next: ConfiguredFeedKey | null;
  };
  readonly keyRevocations: string | null;
  readonly access: { readonly teamDomain: string; readonly aud: string } | null;
}

const MIN_SECRET_LENGTH = 32;

function flag(value: string | undefined): boolean {
  return value === 'true' || value === '1';
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === '' ? undefined : value.trim();
}

function parseOrigin(value: string | undefined, errors: string[]): string {
  const raw = nonEmpty(value);
  if (raw === undefined) {
    errors.push('APP_ORIGIN is required');
    return '';
  }
  try {
    const url = new URL(raw);
    if (url.origin !== raw) {
      errors.push('APP_ORIGIN must be a bare origin such as https://example.com');
    }
    return url.origin;
  } catch {
    errors.push('APP_ORIGIN is not a valid URL');
    return '';
  }
}

function parseJsonKey<T>(
  name: string,
  value: string | undefined,
  parse: (v: unknown) => T,
  errors: string[],
): T | null {
  const raw = nonEmpty(value);
  if (raw === undefined) {
    return null;
  }
  try {
    return parse(JSON.parse(raw));
  } catch {
    errors.push(`${name} is not a valid Ed25519 JWK`);
    return null;
  }
}

function feedKey(
  name: string,
  keyValue: string | undefined,
  certValue: string | undefined,
  errors: string[],
): ConfiguredFeedKey | null {
  const privateJwk = parseJsonKey(name, keyValue, parsePrivateJwk, errors);
  const certification = nonEmpty(certValue);
  if (privateJwk === null && certification === undefined) {
    return null;
  }
  if (privateJwk === null || certification === undefined) {
    errors.push(`${name} and its certification must be configured together`);
    return null;
  }
  return { privateJwk, certification };
}

/**
 * Validate bindings into a {@link Config}. Returns every problem at once; messages name variables
 * but never echo their values.
 */
export function parseConfig(env: Env): Result<Config, readonly string[]> {
  const errors: string[] = [];
  const environment = ENVIRONMENTS.find((candidate) => candidate === env.ENVIRONMENT);
  if (environment === undefined) {
    errors.push(`ENVIRONMENT must be one of ${ENVIRONMENTS.join(', ')}`);
  }
  const deployed = environment === 'staging' || environment === 'production';
  const appOrigin = parseOrigin(env.APP_ORIGIN, errors);
  if (deployed && !appOrigin.startsWith('https://')) {
    errors.push('APP_ORIGIN must use https outside development');
  }

  if (nonEmpty(env.ADMIN_GITHUB_LOGINS) !== undefined) {
    errors.push(
      'ADMIN_GITHUB_LOGINS is no longer supported (logins can be re-registered); use ADMIN_GITHUB_IDS',
    );
  }
  const adminGithubIds = new Set<number>();
  for (const raw of (env.ADMIN_GITHUB_IDS ?? '').split(',')) {
    const value = raw.trim();
    if (value === '') continue;
    if (!/^[1-9]\d{0,15}$/.test(value)) {
      errors.push('ADMIN_GITHUB_IDS must be a comma-separated list of numeric GitHub user ids');
      break;
    }
    adminGithubIds.add(Number(value));
  }

  const devLogin = flag(env.DEV_LOGIN_ENABLED);
  const devSimulatedNetwork = flag(env.DEV_SIMULATED_NETWORK);
  if (deployed && (devLogin || devSimulatedNetwork)) {
    errors.push('DEV_LOGIN_ENABLED and DEV_SIMULATED_NETWORK must be off outside development');
  }

  const lifetime = Number(env.FEED_LIFETIME_SECONDS ?? '86400');
  if (!Number.isInteger(lifetime) || lifetime < 300 || lifetime > 7 * 86400) {
    errors.push('FEED_LIFETIME_SECONDS must be an integer between 300 and 604800');
  }

  const dohUrl = nonEmpty(env.DOH_URL) ?? 'https://cloudflare-dns.com/dns-query';
  if (!dohUrl.startsWith('https://')) {
    errors.push('DOH_URL must be an https URL');
  }

  const sessionSecret = nonEmpty(env.SESSION_SECRET) ?? '';
  const ipHashSecret = nonEmpty(env.IP_HASH_SECRET) ?? '';
  if (sessionSecret.length < MIN_SECRET_LENGTH) {
    errors.push(`SESSION_SECRET must be at least ${String(MIN_SECRET_LENGTH)} characters`);
  }
  if (ipHashSecret.length < MIN_SECRET_LENGTH) {
    errors.push(`IP_HASH_SECRET must be at least ${String(MIN_SECRET_LENGTH)} characters`);
  }

  const clientId = nonEmpty(env.GITHUB_CLIENT_ID);
  const clientSecret = nonEmpty(env.GITHUB_CLIENT_SECRET);
  const github =
    clientId !== undefined && clientSecret !== undefined ? { clientId, clientSecret } : null;
  if ((clientId === undefined) !== (clientSecret === undefined)) {
    errors.push('GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must be configured together');
  }

  const teamDomain = nonEmpty(env.ACCESS_TEAM_DOMAIN);
  const aud = nonEmpty(env.ACCESS_AUD);
  const access = teamDomain !== undefined && aud !== undefined ? { teamDomain, aud } : null;
  if (access !== null && !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(access.teamDomain)) {
    errors.push('ACCESS_TEAM_DOMAIN must look like <team>.cloudflareaccess.com');
  }

  const rootPublicJwk = parseJsonKey(
    'ROOT_PUBLIC_JWK',
    env.ROOT_PUBLIC_JWK,
    parsePublicJwk,
    errors,
  );
  const active = feedKey(
    'FEED_SIGNING_KEY',
    env.FEED_SIGNING_KEY,
    env.FEED_KEY_CERTIFICATION,
    errors,
  );
  const next = feedKey(
    'FEED_SIGNING_KEY_NEXT',
    env.FEED_SIGNING_KEY_NEXT,
    env.FEED_KEY_CERTIFICATION_NEXT,
    errors,
  );
  if (active !== null && rootPublicJwk === null) {
    errors.push('ROOT_PUBLIC_JWK is required when a feed signing key is configured');
  }

  if (deployed) {
    if (github === null) errors.push('GitHub OAuth must be configured outside development');
    if (access === null)
      errors.push(
        'Cloudflare Access (ACCESS_TEAM_DOMAIN, ACCESS_AUD) must be configured outside development',
      );
    if (active === null) errors.push('FEED_SIGNING_KEY must be configured outside development');
  }

  if (errors.length > 0 || environment === undefined) {
    return err(errors);
  }
  return ok({
    environment,
    appOrigin,
    secureCookies: appOrigin.startsWith('https://'),
    feedLifetimeSeconds: lifetime,
    adminGithubIds,
    devLogin: devLogin && !deployed,
    devSimulatedNetwork: devSimulatedNetwork && !deployed,
    dohUrl,
    github,
    sessionSecret,
    ipHashSecret,
    rootPublicJwk,
    feedKeys: { active, next },
    keyRevocations: nonEmpty(env.KEY_REVOCATIONS) ?? null,
    access,
  });
}
