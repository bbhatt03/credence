/** Shared fixtures for guard/zod agreement tests. Test-only module. */

export const ROOT_X = '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo';
export const ROOT_KID = 'kPrK_qmxVWaYVA9wwBF6Iuo3vVzz7TxHCTwXBygrS4k';

export function validAgent(): Record<string, unknown> {
  return {
    agent_id: 'agt_01ARYZ6S410000000000000000',
    cimd_url: 'https://ai.acme.com/oauth/client.json',
    issuer_url: null,
    org: { display_name: 'Acme Inc', domain: 'acme.com', country: 'US' },
    level: 'L1',
    status: 'active',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

export function validFeed(): Record<string, unknown> {
  return {
    version: 1,
    serial: 42,
    issued_at: '2026-01-01T00:00:00Z',
    expires_at: '2026-01-02T00:00:00Z',
    log_checkpoint: { seq: 7, root_hash: 'a'.repeat(64) },
    agents: [validAgent()],
  };
}

export function validCertification(): Record<string, unknown> {
  return {
    purpose: 'feed-signing',
    kid: ROOT_KID,
    jwk: { kty: 'OKP', crv: 'Ed25519', x: ROOT_X },
    not_before: '2026-01-01T00:00:00Z',
    not_after: '2026-04-01T00:00:00Z',
  };
}

type Mutation = readonly [label: string, mutate: (value: Record<string, unknown>) => void];

function agentOf(feed: Record<string, unknown>): Record<string, unknown> {
  const agents = feed['agents'] as Record<string, unknown>[];
  const first = agents[0];
  if (first === undefined) {
    throw new Error('fixture has no agent');
  }
  return first;
}

/** Each mutation must make a valid feed invalid. */
export const INVALID_FEED_MUTATIONS: readonly Mutation[] = [
  [
    'version 2',
    (f) => {
      f['version'] = 2;
    },
  ],
  [
    'version string',
    (f) => {
      f['version'] = '1';
    },
  ],
  [
    'serial 0',
    (f) => {
      f['serial'] = 0;
    },
  ],
  [
    'serial float',
    (f) => {
      f['serial'] = 1.5;
    },
  ],
  [
    'serial unsafe',
    (f) => {
      f['serial'] = 2 ** 53;
    },
  ],
  [
    'serial missing',
    (f) => {
      delete f['serial'];
    },
  ],
  [
    'issued_at with millis',
    (f) => {
      f['issued_at'] = '2026-01-01T00:00:00.000Z';
    },
  ],
  [
    'expires_at not after issued_at',
    (f) => {
      f['expires_at'] = '2026-01-01T00:00:00Z';
    },
  ],
  [
    'expires_at impossible date',
    (f) => {
      f['expires_at'] = '2026-02-30T00:00:00Z';
    },
  ],
  [
    'checkpoint seq 0',
    (f) => {
      f['log_checkpoint'] = { seq: 0, root_hash: 'a'.repeat(64) };
    },
  ],
  [
    'checkpoint uppercase hash',
    (f) => {
      f['log_checkpoint'] = { seq: 1, root_hash: 'A'.repeat(64) };
    },
  ],
  [
    'checkpoint string',
    (f) => {
      f['log_checkpoint'] = 'x';
    },
  ],
  [
    'agents not array',
    (f) => {
      f['agents'] = {};
    },
  ],
  [
    'agent null',
    (f) => {
      f['agents'] = [null];
    },
  ],
  [
    'agent bad id',
    (f) => {
      agentOf(f)['agent_id'] = 'agt_123';
    },
  ],
  [
    'agent id wrong prefix',
    (f) => {
      agentOf(f)['agent_id'] = 'org_01ARYZ6S410000000000000000';
    },
  ],
  [
    'agent http cimd',
    (f) => {
      agentOf(f)['cimd_url'] = 'http://ai.acme.com/c.json';
    },
  ],
  [
    'agent cimd number',
    (f) => {
      agentOf(f)['cimd_url'] = 5;
    },
  ],
  [
    'agent http issuer',
    (f) => {
      agentOf(f)['issuer_url'] = 'http://issuer.acme.com';
    },
  ],
  [
    'agent issuer missing',
    (f) => {
      delete agentOf(f)['issuer_url'];
    },
  ],
  [
    'agent level L3',
    (f) => {
      agentOf(f)['level'] = 'L3';
    },
  ],
  [
    'agent status unknown',
    (f) => {
      agentOf(f)['status'] = 'pending';
    },
  ],
  [
    'agent updated_at invalid',
    (f) => {
      agentOf(f)['updated_at'] = 'now';
    },
  ],
  [
    'org missing',
    (f) => {
      delete agentOf(f)['org'];
    },
  ],
  [
    'org empty display name',
    (f) => {
      agentOf(f)['org'] = { display_name: '', domain: 'acme.com', country: null };
    },
  ],
  [
    'org long display name',
    (f) => {
      agentOf(f)['org'] = { display_name: 'x'.repeat(201), domain: 'acme.com', country: null };
    },
  ],
  [
    'org lowercase country',
    (f) => {
      agentOf(f)['org'] = { display_name: 'A', domain: 'acme.com', country: 'us' };
    },
  ],
  [
    'org country missing',
    (f) => {
      agentOf(f)['org'] = { display_name: 'A', domain: 'acme.com' };
    },
  ],
];

/** Each mutation must make a valid certification invalid. */
export const INVALID_CERT_MUTATIONS: readonly Mutation[] = [
  [
    'wrong purpose',
    (c) => {
      c['purpose'] = 'feed-signing-v2';
    },
  ],
  [
    'bad kid',
    (c) => {
      c['kid'] = 'short';
    },
  ],
  [
    'private jwk',
    (c) => {
      c['jwk'] = { kty: 'OKP', crv: 'Ed25519', x: ROOT_X, d: ROOT_X };
    },
  ],
  [
    'wrong curve',
    (c) => {
      c['jwk'] = { kty: 'OKP', crv: 'Ed448', x: ROOT_X };
    },
  ],
  [
    'wrong kty',
    (c) => {
      c['jwk'] = { kty: 'EC', crv: 'Ed25519', x: ROOT_X };
    },
  ],
  [
    'short x',
    (c) => {
      c['jwk'] = { kty: 'OKP', crv: 'Ed25519', x: 'abc' };
    },
  ],
  [
    'wrong alg',
    (c) => {
      c['jwk'] = { kty: 'OKP', crv: 'Ed25519', x: ROOT_X, alg: 'ES256' };
    },
  ],
  [
    'wrong use',
    (c) => {
      c['jwk'] = { kty: 'OKP', crv: 'Ed25519', x: ROOT_X, use: 'enc' };
    },
  ],
  [
    'not_after before not_before',
    (c) => {
      c['not_after'] = '2025-01-01T00:00:00Z';
    },
  ],
  [
    'not_before missing',
    (c) => {
      delete c['not_before'];
    },
  ],
];
