/**
 * Deterministic generator for the signed test vectors in `packages/spec/test-vectors/signed/`.
 * Ed25519 signatures are deterministic (RFC 8032), so regenerating must reproduce the committed
 * files byte for byte — a test enforces that.
 *
 * Keys are PUBLISHED RFC TEST KEYS and must never be used outside tests:
 *  - root:     RFC 8037 Appendix A.1
 *  - feed:     RFC 8032 §7.1 TEST 2
 *  - attacker: RFC 8032 §7.1 TEST 3 (plays an uncertified key)
 */
import {
  FEED_VERSION,
  JWS_TYP,
  PURPOSE,
  type Ed25519PrivateJwk,
  type FeedAgent,
  type FeedPayload,
  type LogEntry,
} from '@agent-registry/spec';
import { CompactSign } from 'jose';

import { certifyFeedKey, signKeyRevocations } from './certification.ts';
import { computeEntryHash } from './chain.ts';
import { base64urlDecode, base64urlEncode, utf8Decode, utf8Encode } from './encoding.ts';
import { canonicalize } from './jcs.ts';
import { signCanonicalJson, signCompactJws } from './jws.ts';
import { toKeyedPublicJwk } from './keys.ts';
import { signCheckpoint, signFeed } from './signed-documents.ts';

export const TEST_KEYS = {
  root: {
    kty: 'OKP',
    crv: 'Ed25519',
    d: 'nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A',
    x: '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo',
  },
  feed: {
    kty: 'OKP',
    crv: 'Ed25519',
    d: 'TM0Imyj_ltqdtsNG7BFOD1uKMZ81q6Yk2oz27U-4pvs',
    x: 'PUAXw-hDiVqStwqnTRt-vJyYLM8uxJaMwM1V8Sr0Zgw',
  },
  attacker: {
    kty: 'OKP',
    crv: 'Ed25519',
    d: 'xaqN9D-fg3vtt0QvMdy3sWbThTUHbwlLhc46LgtEWPc',
    x: '_FHNjmIYoaONpH7QAjDwWAgW7RO6MwOsXeuRFUiQgCU',
  },
} as const satisfies Record<string, Ed25519PrivateJwk>;

/** Deterministic, well-formed agent ids: `agt_01J` + zero padding + a readable suffix. */
const vectorAgentId = (suffix: string): string => `agt_01J${suffix.padStart(23, '0')}`;

const org = (display_name: string, domain: string, country: string | null) => ({
  display_name,
  domain,
  country,
});

export const VECTOR_AGENTS: readonly FeedAgent[] = [
  {
    agent_id: vectorAgentId('ACME'),
    cimd_url: 'https://ai.acme.example/oauth/client.json',
    issuer_url: null,
    org: org('Acme Inc', 'acme.example', 'US'),
    level: 'L1',
    status: 'active',
    updated_at: '2026-05-01T00:00:00Z',
  },
  {
    agent_id: vectorAgentId('BETA'),
    cimd_url: 'https://agent.beta.example/cimd.json',
    issuer_url: 'https://issuer.beta.example',
    org: org('Beta Labs', 'beta.example', null),
    level: 'L0',
    status: 'active',
    updated_at: '2026-05-02T00:00:00Z',
  },
  {
    agent_id: vectorAgentId('GAMMA'),
    cimd_url: 'https://bot.gamma.example/client.json',
    issuer_url: null,
    org: org('Gamma GmbH', 'gamma.example', 'DE'),
    level: 'L1',
    status: 'suspended',
    updated_at: '2026-05-03T00:00:00Z',
  },
  {
    agent_id: vectorAgentId('DE1TA'),
    cimd_url: 'https://delta.example/client.json',
    issuer_url: null,
    org: org('Delta Ltd', 'delta.example', 'GB'),
    level: 'L0',
    status: 'revoked',
    updated_at: '2026-05-04T00:00:00Z',
  },
];

function logEntries(): LogEntry[] {
  const [acme, beta, gamma, delta] = VECTOR_AGENTS.map((agent) => agent.agent_id);
  return [
    {
      seq: 1,
      type: 'agent_registered',
      subject_id: acme ?? '',
      data: { level: 'L0' },
      created_at: '2026-04-01T00:00:00Z',
    },
    {
      seq: 2,
      type: 'level_changed',
      subject_id: acme ?? '',
      data: { from: 'L0', to: 'L1' },
      created_at: '2026-04-02T00:00:00Z',
    },
    {
      seq: 3,
      type: 'status_changed',
      subject_id: gamma ?? '',
      data: { from: 'active', to: 'suspended' },
      created_at: '2026-04-03T00:00:00Z',
    },
    {
      seq: 4,
      type: 'revocation',
      subject_id: delta ?? beta ?? '',
      data: { reason_code: 'key_compromise' },
      created_at: '2026-04-04T00:00:00Z',
    },
  ];
}

function feedPayload(
  overrides: Partial<FeedPayload>,
  head: { seq: number; root_hash: string },
): FeedPayload {
  return {
    version: FEED_VERSION,
    serial: 42,
    issued_at: '2026-06-01T00:00:00Z',
    expires_at: '2026-06-02T00:00:00Z',
    log_checkpoint: head,
    agents: VECTOR_AGENTS,
    ...overrides,
  };
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Build every signed vector file. Keys are file names, values are exact file contents. */
export async function buildSignedVectors(): Promise<Record<string, string>> {
  const root = await toKeyedPublicJwk(TEST_KEYS.root);
  const feed = await toKeyedPublicJwk(TEST_KEYS.feed);
  const attacker = await toKeyedPublicJwk(TEST_KEYS.attacker);
  const feedKey = { privateJwk: TEST_KEYS.feed, kid: feed.kid };
  const attackerKey = { privateJwk: TEST_KEYS.attacker, kid: attacker.kid };

  // Transparency log: 4 chained entries.
  const records: { entry: LogEntry; prev_hash: string; entry_hash: string }[] = [];
  let prev = '0'.repeat(64);
  for (const entry of logEntries()) {
    const hash = await computeEntryHash(prev, entry);
    records.push({ entry, prev_hash: prev, entry_hash: hash });
    prev = hash;
  }
  const head = { seq: 4, root_hash: prev };

  const cert = await certifyFeedKey({
    rootPrivateJwk: TEST_KEYS.root,
    feedPublicJwk: feed,
    notBefore: new Date('2026-01-01T00:00:00Z'),
    notAfter: new Date('2027-01-01T00:00:00Z'),
  });
  const jwks = {
    keys: [feed],
    certifications: { [feed.kid]: cert },
    status: { [feed.kid]: 'active' },
  };

  const validPayload = feedPayload({}, head);
  const valid = await signFeed(validPayload, feedKey);

  // Tamper: flip the revoked agent to active but keep the original signature.
  const [h, p, s] = valid.split('.') as [string, string, string];
  const tamperedPayload = JSON.parse(utf8Decode(base64urlDecode(p))) as {
    agents: { status: string }[];
  };
  const revokedEntry = tamperedPayload.agents[3];
  if (revokedEntry !== undefined) {
    revokedEntry.status = 'active';
  }
  const tampered = `${h}.${base64urlEncode(utf8Encode(canonicalize(tamperedPayload)))}.${s}`;

  // Attacker signs with their own key but claims the feed kid.
  const kidSpoof = await signCanonicalJson(validPayload, {
    privateJwk: TEST_KEYS.attacker,
    kid: feed.kid,
    typ: JWS_TYP.feed,
  });

  // Algorithm-confusion attempt: HS256 keyed with the public key bytes.
  const hs256 = await new CompactSign(utf8Encode(canonicalize(validPayload)))
    .setProtectedHeader({ alg: 'HS256', kid: feed.kid, typ: JWS_TYP.feed })
    .sign(base64urlDecode(feed.x));

  const unsignedHeader = base64urlEncode(
    utf8Encode(JSON.stringify({ alg: 'none', kid: feed.kid, typ: JWS_TYP.feed })),
  );
  const algNone = `${unsignedHeader}.${base64urlEncode(utf8Encode(canonicalize(validPayload)))}.`;

  // Over-long certification crafted directly (certifyFeedKey refuses to create it).
  const overLifetimeCert = await signCanonicalJson(
    {
      purpose: PURPOSE.feedSigning,
      kid: feed.kid,
      jwk: { kty: 'OKP', crv: 'Ed25519', x: feed.x },
      not_before: '2026-01-01T00:00:00Z',
      not_after: '2027-06-01T00:00:00Z',
    },
    { privateJwk: TEST_KEYS.root, kid: root.kid, typ: JWS_TYP.keyCertification },
  );

  const files: Record<string, string> = {
    'README.md': [
      '# Signed test vectors (generated — do not edit)',
      '',
      'Regenerate: `pnpm --filter @agent-registry/crypto vectors:generate`. A test fails if these drift.',
      '',
      'All keys are **published RFC test keys** (RFC 8037 A.1, RFC 8032 TEST 2/3). Never use them outside tests.',
      'Validity instants: certification 2026-01-01 → 2027-01-01; valid feed issued 2026-06-01T00:00:00Z, expires +24 h.',
      '',
    ].join('\n'),
    'test-keys.json': json({
      warning: 'PUBLISHED RFC TEST KEYS - NEVER USE OUTSIDE TESTS',
      ...TEST_KEYS,
    }),
    'root.public.json': json(root),
    'feed.public.json': json(feed),
    'attacker.public.json': json(attacker),
    'jwks.json': json(jwks),
    'feed-key.cert.jws': `${cert}\n`,
    'log-records.json': json(records),
    'checkpoint.jws': `${await signCheckpoint({ seq: head.seq, root_hash: head.root_hash, issued_at: '2026-06-01T00:00:00Z' }, feedKey)}\n`,
    'feed-valid.payload.json': json(validPayload),
    'feed-valid.jws': `${valid}\n`,
    'feed-serial-41.jws': `${await signFeed(feedPayload({ serial: 41, issued_at: '2026-05-31T00:00:00Z', expires_at: '2026-06-01T00:00:00Z' }, head), feedKey)}\n`,
    'feed-serial-43.jws': `${await signFeed(feedPayload({ serial: 43, issued_at: '2026-06-01T01:00:00Z', expires_at: '2026-06-02T01:00:00Z', agents: VECTOR_AGENTS.slice(0, 3) }, head), feedKey)}\n`,
    'feed-expired.jws': `${await signFeed(feedPayload({ serial: 7, issued_at: '2026-02-01T00:00:00Z', expires_at: '2026-02-02T00:00:00Z' }, head), feedKey)}\n`,
    'feed-uncertified-key.jws': `${await signFeed(validPayload, attackerKey)}\n`,
    'feed-kid-spoof.jws': `${kidSpoof}\n`,
    'feed-tampered.jws': `${tampered}\n`,
    'feed-wrong-typ.jws': `${await signCanonicalJson(validPayload, { privateJwk: TEST_KEYS.feed, kid: feed.kid, typ: 'JWT' })}\n`,
    'feed-non-canonical.jws': `${await signCompactJws(utf8Encode(JSON.stringify(validPayload, null, 1)), { privateJwk: TEST_KEYS.feed, kid: feed.kid, typ: JWS_TYP.feed })}\n`,
    'feed-invalid-schema.jws': `${await signCanonicalJson({ ...validPayload, version: 2 }, { privateJwk: TEST_KEYS.feed, kid: feed.kid, typ: JWS_TYP.feed })}\n`,
    'feed-hs256.jws': `${hs256}\n`,
    'feed-alg-none.jws': `${algNone}\n`,
    'cert-expired.jws': `${await certifyFeedKey({ rootPrivateJwk: TEST_KEYS.root, feedPublicJwk: feed, notBefore: new Date('2025-01-01T00:00:00Z'), notAfter: new Date('2025-06-01T00:00:00Z') })}\n`,
    'cert-by-attacker.jws': `${await certifyFeedKey({ rootPrivateJwk: TEST_KEYS.attacker, feedPublicJwk: attacker, notBefore: new Date('2026-01-01T00:00:00Z'), notAfter: new Date('2027-01-01T00:00:00Z') })}\n`,
    'cert-over-lifetime.jws': `${overLifetimeCert}\n`,
    'key-revocations-feed.jws': `${await signKeyRevocations({ rootPrivateJwk: TEST_KEYS.root, revokedKids: [feed.kid], issuedAt: new Date('2026-06-01T12:00:00Z') })}\n`,
  };
  return files;
}
