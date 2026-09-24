import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  alreadyExists,
  applyProductionConfig,
  findD1Id,
  isValidAccessAud,
  isValidAccessTeamDomain,
  isValidGithubClientId,
  isValidHost,
  isValidProjectName,
  parseD1Id,
  parsePagesHost,
  productionConfigured,
  secretsBundle,
  setPagesProjectName,
} from './deploy-lib.ts';

const API_CONFIG = readFileSync(
  new URL('../../apps/registry-api/wrangler.jsonc', import.meta.url),
  'utf8',
);
const WEB_CONFIG = readFileSync(new URL('../../apps/web/wrangler.jsonc', import.meta.url), 'utf8');

const VALUES = {
  host: 'agent-registry.pages.dev',
  adminGithubId: 1234567,
  githubClientId: 'Ov23liAbCdEfGhIjKlMn',
  accessTeamDomain: 'acme.cloudflareaccess.com',
  accessAud: 'a'.repeat(64),
  rootPublicJwk: '{"kty":"OKP","crv":"Ed25519","x":"abc"}',
  d1DatabaseId: '0b9c1f3e-1111-2222-3333-444455556666',
};

function parseJsonc(text: string): Record<string, unknown> {
  return JSON.parse(text.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1')) as Record<
    string,
    unknown
  >;
}

describe('applyProductionConfig', () => {
  it('fills every production placeholder and leaves staging alone', () => {
    const out = applyProductionConfig(API_CONFIG, VALUES);
    expect(productionConfigured(out)).toBe(true);
    const config = parseJsonc(out) as {
      env: Record<
        string,
        { vars: Record<string, string>; d1_databases: { database_id: string }[] }
      >;
    };
    const production = config.env['production'];
    expect(production?.vars['APP_ORIGIN']).toBe('https://agent-registry.pages.dev');
    expect(production?.vars['ADMIN_GITHUB_IDS']).toBe('1234567');
    expect(production?.vars['GITHUB_CLIENT_ID']).toBe(VALUES.githubClientId);
    expect(production?.vars['ACCESS_TEAM_DOMAIN']).toBe(VALUES.accessTeamDomain);
    expect(production?.vars['ACCESS_AUD']).toBe(VALUES.accessAud);
    expect(JSON.parse(production?.vars['ROOT_PUBLIC_JWK'] ?? '')).toEqual(
      JSON.parse(VALUES.rootPublicJwk),
    );
    expect(production?.d1_databases[0]?.database_id).toBe(VALUES.d1DatabaseId);
    expect(config.env['staging']?.vars['APP_ORIGIN']).toContain('REPLACE_ME');
    // Comments survive.
    expect(out).toContain('// Deployed environments.');
  });

  it('refuses to run twice (never half-edits a configured file)', () => {
    const once = applyProductionConfig(API_CONFIG, VALUES);
    expect(() => applyProductionConfig(once, VALUES)).toThrow(/placeholder/);
  });
});

describe('setPagesProjectName', () => {
  it('renames the Pages project and keeps the bindings', () => {
    const out = setPagesProjectName(WEB_CONFIG, 'my-registry');
    const config = parseJsonc(out) as { name: string; env: { production: unknown } };
    expect(config.name).toBe('my-registry');
    expect(JSON.stringify(config.env.production)).toContain('registry-api-production');
  });
});

describe('wrangler output parsing', () => {
  it.each([
    [
      '[[d1_databases]]\nbinding = "DB"\ndatabase_name = "registry-prod"\ndatabase_id = "0b9c1f3e-1111-2222-3333-444455556666"',
    ],
    [
      '{ "d1_databases": [ { "binding": "DB", "database_id": "0b9c1f3e-1111-2222-3333-444455556666" } ] }',
    ],
  ])('reads the new D1 id', (output) => {
    expect(parseD1Id(output)).toBe('0b9c1f3e-1111-2222-3333-444455556666');
  });

  it('finds an existing D1 id by name', () => {
    const list = JSON.stringify([
      { name: 'other', uuid: 'x' },
      { name: 'registry-prod', uuid: '0b9c1f3e-1111-2222-3333-444455556666' },
    ]);
    expect(findD1Id(list, 'registry-prod')).toBe('0b9c1f3e-1111-2222-3333-444455556666');
    expect(findD1Id('not json', 'registry-prod')).toBeNull();
  });

  it('reads the pages.dev host, including a random suffix', () => {
    expect(
      parsePagesHost(
        "Successfully created the 'agent-registry' project. It will be available at https://agent-registry-4xk.pages.dev/ once you create your first deployment.",
        'agent-registry',
      ),
    ).toBe('agent-registry-4xk.pages.dev');
    expect(parsePagesHost('│ agent-registry │ agent-registry.pages.dev │', 'agent-registry')).toBe(
      'agent-registry.pages.dev',
    );
    expect(parsePagesHost('nothing here', 'agent-registry')).toBeNull();
  });

  it('recognises "already exists" errors', () => {
    expect(alreadyExists('✘ [ERROR] A bucket with this name already exists')).toBe(true);
    expect(alreadyExists('everything fine')).toBe(false);
  });
});

describe('validation', () => {
  it.each([
    ['agent-registry', true],
    ['a', false],
    ['Agent', false],
    ['-agent', false],
    ['agent--registry', false],
  ])('project name %s → %s', (name, ok) => {
    expect(isValidProjectName(name)).toBe(ok);
  });

  it('validates hosts, Access values and client ids', () => {
    expect(isValidHost('agent-registry.pages.dev')).toBe(true);
    expect(isValidHost('https://x.pages.dev')).toBe(false);
    expect(isValidAccessTeamDomain('acme.cloudflareaccess.com')).toBe(true);
    expect(isValidAccessTeamDomain('acme.example.com')).toBe(false);
    expect(isValidAccessAud('f'.repeat(64))).toBe(true);
    expect(isValidAccessAud('nope')).toBe(false);
    expect(isValidGithubClientId('Ov23liAbCdEfGhIjKlMn')).toBe(true);
    expect(isValidGithubClientId('short')).toBe(false);
  });
});

describe('secretsBundle', () => {
  it('names exactly the secrets the Worker reads', () => {
    const bundle = JSON.parse(
      secretsBundle({
        sessionSecret: 's',
        ipHashSecret: 'i',
        githubClientSecret: 'g',
        feedSigningKey: 'k',
        feedKeyCertification: 'c',
      }),
    ) as Record<string, string>;
    expect(Object.keys(bundle).sort()).toEqual([
      'FEED_KEY_CERTIFICATION',
      'FEED_SIGNING_KEY',
      'GITHUB_CLIENT_SECRET',
      'IP_HASH_SECRET',
      'SESSION_SECRET',
    ]);
  });
});
