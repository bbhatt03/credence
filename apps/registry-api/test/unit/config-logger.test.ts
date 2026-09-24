import { describe, expect, it } from 'vitest';

import { parseConfig } from '../../src/config.ts';
import type { Env } from '../../src/env.ts';
import { createConsoleLogger, redact } from '../../src/lib/logger.ts';

const SECRET = 'x'.repeat(40);
const ROOT = '{"kty":"OKP","crv":"Ed25519","x":"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"}';
const FEED_KEY =
  '{"kty":"OKP","crv":"Ed25519","x":"PUAXw-hDiVqStwqnTRt-vJyYLM8uxJaMwM1V8Sr0Zgw","d":"TM0Imyj_ltqdtsNG7BFOD1uKMZ81q6Yk2oz27U-4pvs"}';

function baseEnv(
  overrides: Partial<Record<Exclude<keyof Env, 'DB' | 'FEED_BUCKET'>, string>> = {},
): Env {
  return {
    DB: {} as D1Database,
    FEED_BUCKET: {} as R2Bucket,
    ENVIRONMENT: 'development',
    APP_ORIGIN: 'http://localhost:5173',
    SESSION_SECRET: SECRET,
    IP_HASH_SECRET: SECRET,
    ...overrides,
  };
}

const PRODUCTION = {
  ENVIRONMENT: 'production',
  APP_ORIGIN: 'https://registry.example',
  GITHUB_CLIENT_ID: 'id',
  GITHUB_CLIENT_SECRET: 'secret',
  ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com',
  ACCESS_AUD: 'aud',
  ROOT_PUBLIC_JWK: ROOT,
  FEED_SIGNING_KEY: FEED_KEY,
  FEED_KEY_CERTIFICATION: 'a.b.c',
} as const;

describe('parseConfig', () => {
  it('accepts a minimal development config with defaults', () => {
    const result = parseConfig(
      baseEnv({ DEV_LOGIN_ENABLED: 'true', ADMIN_GITHUB_IDS: ' 583231, 9 ,' }),
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        environment: 'development',
        secureCookies: false,
        feedLifetimeSeconds: 86400,
        devLogin: true,
        github: null,
      });
      expect([...result.value.adminGithubIds]).toEqual([583231, 9]);
    }
  });

  it('accepts a complete production config', () => {
    const result = parseConfig(baseEnv(PRODUCTION));

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.secureCookies).toBe(true);
  });

  it.each([
    ['unknown environment', { ENVIRONMENT: 'prod' }, /ENVIRONMENT/],
    ['missing origin', { APP_ORIGIN: '' }, /APP_ORIGIN is required/],
    ['origin with path', { APP_ORIGIN: 'http://localhost:5173/app' }, /bare origin/],
    ['bad origin', { APP_ORIGIN: 'not a url' }, /not a valid URL/],
    ['short session secret', { SESSION_SECRET: 'short' }, /SESSION_SECRET/],
    ['short ip secret', { IP_HASH_SECRET: '' }, /IP_HASH_SECRET/],
    ['feed lifetime too short', { FEED_LIFETIME_SECONDS: '60' }, /FEED_LIFETIME_SECONDS/],
    ['http DoH', { DOH_URL: 'http://dns.example' }, /DOH_URL/],
    ['admin logins (removed)', { ADMIN_GITHUB_LOGINS: 'alice' }, /no longer supported/],
    ['non-numeric admin ids', { ADMIN_GITHUB_IDS: '12, alice' }, /numeric GitHub user ids/],
    ['half GitHub config', { GITHUB_CLIENT_ID: 'id' }, /configured together/],
    [
      'bad Access team',
      { ACCESS_TEAM_DOMAIN: 'evil.example', ACCESS_AUD: 'aud' },
      /cloudflareaccess/,
    ],
    ['invalid root key', { ROOT_PUBLIC_JWK: '{"kty":"RSA"}' }, /ROOT_PUBLIC_JWK/],
    [
      'feed key without certification',
      { FEED_SIGNING_KEY: FEED_KEY, ROOT_PUBLIC_JWK: ROOT },
      /configured together/,
    ],
    [
      'feed key without root',
      { FEED_SIGNING_KEY: FEED_KEY, FEED_KEY_CERTIFICATION: 'a.b.c' },
      /ROOT_PUBLIC_JWK is required/,
    ],
    [
      'public key as feed key',
      { FEED_SIGNING_KEY: ROOT, FEED_KEY_CERTIFICATION: 'a.b.c', ROOT_PUBLIC_JWK: ROOT },
      /FEED_SIGNING_KEY/,
    ],
    ['production over http', { ...PRODUCTION, APP_ORIGIN: 'http://registry.example' }, /https/],
    ['production with dev login', { ...PRODUCTION, DEV_LOGIN_ENABLED: 'true' }, /must be off/],
    [
      'production with simulated network',
      { ...PRODUCTION, DEV_SIMULATED_NETWORK: '1' },
      /must be off/,
    ],
    [
      'production without GitHub',
      { ...PRODUCTION, GITHUB_CLIENT_ID: '', GITHUB_CLIENT_SECRET: '' },
      /GitHub OAuth/,
    ],
    ['production without Access', { ...PRODUCTION, ACCESS_AUD: '' }, /Cloudflare Access/],
    [
      'production without feed key',
      { ...PRODUCTION, FEED_SIGNING_KEY: '', FEED_KEY_CERTIFICATION: '' },
      /FEED_SIGNING_KEY must be configured/,
    ],
  ])('rejects %s', (_label, overrides, message) => {
    const result = parseConfig(baseEnv(overrides));

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.join('\n')).toMatch(message);
  });

  it('never echoes secret values in errors', () => {
    const result = parseConfig(
      baseEnv({
        SESSION_SECRET: 'hunter2',
        FEED_SIGNING_KEY: '{"d":"supersecret"}',
        FEED_KEY_CERTIFICATION: 'x',
      }),
    );

    expect(JSON.stringify(result)).not.toMatch(/hunter2|supersecret/);
  });
});

describe('logger redaction', () => {
  it('redacts sensitive keys, masks emails and bounds size', () => {
    const redacted = redact({
      token: 'abc',
      sessionId: 'abc',
      nested: {
        client_secret: 'x',
        note: 'mail bob@example.com please',
        list: ['carol@example.org'],
      },
      authorization: 'Bearer x',
      long: 'y'.repeat(600),
      error: new Error('failed for dave@example.net'),
      count: 3,
    }) as Record<string, unknown>;

    expect(redacted['token']).toBe('[redacted]');
    expect(redacted['sessionId']).toBe('[redacted]');
    expect(redacted['authorization']).toBe('[redacted]');
    expect(redacted['nested']).toEqual({
      client_secret: '[redacted]',
      note: 'mail b***@example.com please',
      list: ['c***@example.org'],
    });
    expect((redacted['long'] as string).length).toBeLessThanOrEqual(501);
    expect(redacted['error']).toEqual({ name: 'Error', message: 'failed for d***@example.net' });
    expect(redacted['count']).toBe(3);
    expect(redact({ a: { b: { c: { d: { e: 1 } } } } })).toEqual({
      a: { b: { c: { d: '[depth]' } } },
    });
  });

  it('writes one JSON line per event', () => {
    const lines: string[] = [];
    const logger = createConsoleLogger(
      () => new Date('2026-01-01T00:00:00Z'),
      (line) => lines.push(line),
    );

    logger.log('info', 'test.event', { code: 'secret-code', ok: true });

    expect(JSON.parse(lines[0] ?? '')).toEqual({
      ts: '2026-01-01T00:00:00.000Z',
      level: 'info',
      event: 'test.event',
      code: '[redacted]',
      ok: true,
    });
  });
});
