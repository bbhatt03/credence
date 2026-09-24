import { readFileSync } from 'node:fs';

import {
  parsePublicJwk,
  verifyFeedKeyCertification,
  verifyKeyRevocations,
} from '@agent-registry/crypto';
import { describe, expect, it } from 'vitest';

import {
  certVerify,
  devSetup,
  feedCertify,
  feedGenerate,
  feedVerify,
  logFetch,
  logVerify,
  mergeDotenv,
  revokeKeys,
  rootGenerate,
} from './commands.ts';
import { FakeIo } from './fake-io.test-helpers.ts';
import { ToolError } from './io.ts';
import { decryptRootKey, encryptRootKey, MIN_PBES2_COUNT } from './root-key-file.ts';

const PASS = 'correct horse battery staple!';

function vector(name: string): string {
  return readFileSync(
    new URL(`../../../packages/spec/test-vectors/signed/${name}`, import.meta.url),
    'utf8',
  );
}

async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'resolved';
  } catch (error) {
    return error instanceof Error ? error.message : 'non-error';
  }
}

async function ceremony(io: FakeIo): Promise<{ feedPublic: string }> {
  await rootGenerate(io, { out: '/k' });
  await feedGenerate(io, { out: '/k' });
  const feedPublic = [...io.files.keys()].find(
    (path) => path.endsWith('.public.json') && path.includes('feed-'),
  );
  if (feedPublic === undefined) {
    throw new Error('feed key not written');
  }
  return { feedPublic };
}

describe('root key file', () => {
  it('round-trips and records ≥600k PBKDF2 iterations in the JWE header', async () => {
    const jwk = JSON.parse(vector('test-keys.json')) as {
      root: { kty: 'OKP'; crv: 'Ed25519'; x: string; d: string };
    };

    const jwe = await encryptRootKey(jwk.root, PASS);
    const header = JSON.parse(
      Buffer.from(jwe.split('.')[0] ?? '', 'base64url').toString('utf8'),
    ) as Record<string, unknown>;

    expect(header).toMatchObject({ alg: 'PBES2-HS512+A256KW', enc: 'A256GCM', p2c: 600_000 });
    expect(await decryptRootKey(jwe, PASS)).toEqual(jwk.root);
    expect(jwe).not.toContain(jwk.root.d);
  });

  it('refuses short passphrases, weak iteration counts, wrong passphrases and garbage', async () => {
    const { root } = JSON.parse(vector('test-keys.json')) as {
      root: { kty: 'OKP'; crv: 'Ed25519'; x: string; d: string };
    };
    const jwe = await encryptRootKey(root, PASS, MIN_PBES2_COUNT);

    expect(await rejection(encryptRootKey(root, 'short'))).toMatch(/at least 16/);
    expect(await rejection(encryptRootKey(root, PASS, 2048))).toMatch(/out of range/);
    expect(await rejection(decryptRootKey(jwe, 'wrong passphrase!!'))).toMatch(
      /wrong passphrase or corrupted/,
    );
    expect(await rejection(decryptRootKey('not-a-jwe', PASS))).toMatch(/not a compact JWE/);
  });

  it('refuses a file protected by too few iterations (e.g. a jose-default 2048 file)', async () => {
    const { CompactEncrypt } = await import('jose');
    const weak = await new CompactEncrypt(new TextEncoder().encode('{}'))
      .setProtectedHeader({ alg: 'PBES2-HS512+A256KW', enc: 'A256GCM' })
      .encrypt(new TextEncoder().encode(PASS));

    expect(await rejection(decryptRootKey(weak, PASS))).toMatch(/fewer than 100000/);
  });

  it('rejects a decryptable file that does not hold an Ed25519 private key', async () => {
    const { CompactEncrypt } = await import('jose');
    const notAKey = await new CompactEncrypt(new TextEncoder().encode('{"kty":"oct"}'))
      .setProtectedHeader({ alg: 'PBES2-HS512+A256KW', enc: 'A256GCM' })
      .setKeyManagementParameters({ p2c: MIN_PBES2_COUNT })
      .encrypt(new TextEncoder().encode(PASS));

    expect(await rejection(decryptRootKey(notAKey, PASS))).toMatch(/does not contain an Ed25519/);
  });
});

describe('key ceremony commands', () => {
  it('generates, certifies and verifies with private files written 0600', async () => {
    const io = new FakeIo({ env: { ROOT_KEY_PASSPHRASE: PASS } });

    const { feedPublic } = await ceremony(io);
    await feedCertify(io, {
      root: '/k/root.private.jwe',
      feedPublic,
      out: '/k/cert.jws',
      days: 30,
    });
    await certVerify(io, { rootPublic: '/k/root.public.json', cert: '/k/cert.jws' });

    for (const [path, file] of io.files) {
      expect(file.mode, path).toBe(path.includes('private') ? 0o600 : 0o644);
    }
    const cert = await verifyFeedKeyCertification(io.readText('/k/cert.jws').trim(), {
      rootPublicJwk: parsePublicJwk(JSON.parse(io.readText('/k/root.public.json'))),
      now: io.now(),
    });
    expect(cert.notAfter.getTime() - cert.notBefore.getTime()).toBe(30 * 24 * 3600 * 1000);
    expect(io.lines.at(-1)).toMatch(/^OK: feed key/);
    expect(io.lines.join('\n')).not.toMatch(/"d":/);
  });

  it('prompts for the passphrase twice when not in the environment', async () => {
    const io = new FakeIo({ secrets: [PASS, PASS] });

    await rootGenerate(io, { out: '/k/' });

    expect(io.exists('/k/root.private.jwe')).toBe(true);
  });

  it.each([
    ['mismatched confirmation', [PASS, `${PASS}x`], /do not match/],
    ['short passphrase', ['short', 'short'], /at least 16/],
  ])('rejects %s at root generation', async (_label, secrets, message) => {
    const io = new FakeIo({ secrets });

    expect(await rejection(rootGenerate(io, { out: '/k' }))).toMatch(message);
    expect(io.files.size).toBe(0);
  });

  it('refuses to overwrite an existing root key', async () => {
    const io = new FakeIo({ env: { ROOT_KEY_PASSPHRASE: PASS } });
    io.put('/k/root.public.json', '{}');

    expect(await rejection(rootGenerate(io, { out: '/k' }))).toMatch(/refusing to overwrite/);
  });

  it('validates certification options', async () => {
    const io = new FakeIo({ env: { ROOT_KEY_PASSPHRASE: PASS } });
    const { feedPublic } = await ceremony(io);
    const base = { root: '/k/root.private.jwe', feedPublic, out: '/k/c.jws' };

    expect(await rejection(feedCertify(io, { ...base, days: 0 }))).toMatch(/--days/);
    expect(await rejection(feedCertify(io, { ...base, days: 401 }))).toMatch(/--days/);
    expect(await rejection(feedCertify(io, { ...base, days: 1.5 }))).toMatch(/--days/);
    expect(await rejection(feedCertify(io, { ...base, notBefore: 'soon' }))).toMatch(
      /--not-before/,
    );
    expect(await rejection(feedCertify(io, { ...base, feedPublic: '/missing.json' }))).toMatch(
      /cannot read JSON/,
    );
  });

  it('honours --not-before and verifies at a chosen instant', async () => {
    const io = new FakeIo({ env: { ROOT_KEY_PASSPHRASE: PASS } });
    const { feedPublic } = await ceremony(io);

    await feedCertify(io, {
      root: '/k/root.private.jwe',
      feedPublic,
      out: '/k/c.jws',
      notBefore: '2027-01-01T00:00:00Z',
    });

    expect(
      await rejection(certVerify(io, { rootPublic: '/k/root.public.json', cert: '/k/c.jws' })),
    ).toMatch(/not yet valid/);
    await certVerify(io, {
      rootPublic: '/k/root.public.json',
      cert: '/k/c.jws',
      at: '2027-02-01T00:00:00Z',
    });
    expect(io.lines.at(-1)).toMatch(/certified 2027-01-01T00:00:00Z → 2027-04-01T00:00:00Z/);
  });

  it('signs a key revocation list', async () => {
    const io = new FakeIo({ env: { ROOT_KEY_PASSPHRASE: PASS } });
    await ceremony(io);
    const kid = 'FtIu-VbGrfe_KB6CH7GNwODB72MNxj_ml11dEvO-7kk';

    await revokeKeys(io, { root: '/k/root.private.jwe', kids: [kid], out: '/k/rev.jws' });

    const payload = await verifyKeyRevocations(io.readText('/k/rev.jws').trim(), {
      rootPublicJwk: parsePublicJwk(JSON.parse(io.readText('/k/root.public.json'))),
    });
    expect(payload.revoked_kids).toEqual([kid]);
    expect(
      await rejection(revokeKeys(io, { root: '/k/root.private.jwe', kids: [], out: '/k/r2.jws' })),
    ).toMatch(/--kid/);
  });
});

describe('log:verify', () => {
  function loadVectors(io: FakeIo): void {
    io.put('/v/records.json', vector('log-records.json'));
    io.put('/v/checkpoint.jws', vector('checkpoint.jws'));
    io.put('/v/jwks.json', vector('jwks.json'));
    io.put('/v/root.json', vector('root.public.json'));
  }
  const paths = {
    records: '/v/records.json',
    checkpoint: '/v/checkpoint.jws',
    jwks: '/v/jwks.json',
    rootPublic: '/v/root.json',
  };

  it('verifies the committed log against its signed checkpoint', async () => {
    const io = new FakeIo();
    loadVectors(io);

    await logVerify(io, paths);

    expect(io.lines[0]).toMatch(/^OK: 4 entries verified; head seq=4/);
  });

  it('reports entries newer than the checkpoint', async () => {
    const io = new FakeIo();
    loadVectors(io);
    const records = JSON.parse(vector('log-records.json')) as { entry: { seq: number } }[];
    records.push({ ...records[3], entry: { ...records[3]?.entry, seq: 5 } });
    io.put('/v/records.json', JSON.stringify(records));

    await logVerify(io, paths);

    expect(io.lines[1]).toMatch(/1 newer entries/);
  });

  it.each([
    [
      'a tampered record',
      (io: FakeIo) => {
        io.put(
          '/v/records.json',
          vector('log-records.json').replace('"L2"', '"L9"').replace('"to": "L1"', '"to": "L2"'),
        );
      },
      /entry_hash mismatch/,
    ],
    [
      'a checkpoint from an unknown key',
      (io: FakeIo) => {
        io.put('/v/checkpoint.jws', vector('feed-uncertified-key.jws'));
      },
      /not in the JWKS/,
    ],
    [
      'a non-JWS checkpoint',
      (io: FakeIo) => {
        io.put('/v/checkpoint.jws', 'garbage');
      },
      /not a protocol JWS/,
    ],
    [
      'an invalid JWKS',
      (io: FakeIo) => {
        io.put('/v/jwks.json', '{"keys":[]}');
      },
      /invalid JWKS/,
    ],
    [
      'records that are not an array',
      (io: FakeIo) => {
        io.put('/v/records.json', '{}');
      },
      /JSON array/,
    ],
    [
      'a different root',
      (io: FakeIo) => {
        io.put('/v/root.json', vector('attacker.public.json'));
      },
      /kid does not match/,
    ],
  ])('rejects %s', async (_label, mutate, message) => {
    const io = new FakeIo();
    loadVectors(io);
    mutate(io);

    expect(await rejection(logVerify(io, paths))).toMatch(message);
  });
});

describe('dev:setup and dotenv merging', () => {
  it('writes throwaway keys into .dev.vars, preserving unrelated lines', async () => {
    const io = new FakeIo();
    io.put('/api/.dev.vars', "SESSION_SECRET='keep-me'\nFEED_SIGNING_KEY='old'\n");

    await devSetup(io, { devVars: '/api/.dev.vars' });

    const content = io.readText('/api/.dev.vars');
    expect(content).toMatch(/^SESSION_SECRET='keep-me'$/m);
    expect(content.match(/^SESSION_SECRET=/gm)).toHaveLength(1);
    expect(content).not.toContain("'old'");
    expect(content).toMatch(/^ROOT_PUBLIC_JWK='\{"kty":"OKP"/m);
    expect(content).toMatch(/^FEED_KEY_CERTIFICATION='ey/m);
    expect(io.files.get('/api/.dev.vars')?.mode).toBe(0o600);
  });

  it('creates the file when missing', async () => {
    const io = new FakeIo();

    await devSetup(io, { devVars: '/new/.dev.vars' });

    const lines = io.readText('/new/.dev.vars').split('\n').filter(Boolean);
    expect(lines.map((line) => line.split('=')[0])).toEqual([
      'ROOT_PUBLIC_JWK',
      'FEED_SIGNING_KEY',
      'FEED_KEY_CERTIFICATION',
      'SESSION_SECRET',
      'IP_HASH_SECRET',
    ]);
    expect(lines.at(-1)).toMatch(/^IP_HASH_SECRET='[A-Za-z0-9_-]{43}'$/);
  });

  it('refuses values that would break dotenv quoting', () => {
    expect(() => mergeDotenv('', { A: "it's" })).toThrow(ToolError);
    expect(() => mergeDotenv('', { A: 'a\nb' })).toThrow(ToolError);
    expect(mergeDotenv('# comment\nA=1\n', { A: 'x', B: 'y' })).toBe("# comment\nA='x'\nB='y'\n");
  });
});

describe('log:fetch and feed:verify', () => {
  const API = 'http://127.0.0.1:8787';

  function serveVectors(io: FakeIo): void {
    const records = JSON.parse(vector('log-records.json')) as {
      entry: Record<string, unknown>;
      prev_hash: string;
      entry_hash: string;
    }[];
    const items = records.map((record) => ({
      ...record.entry,
      prev_hash: record.prev_hash,
      entry_hash: record.entry_hash,
    }));
    io.responses.set(`${API}/v1/log/entries?after_seq=0&limit=500`, () =>
      Response.json({ items: items.slice(0, 2), next_after_seq: 2 }),
    );
    io.responses.set(`${API}/v1/log/entries?after_seq=2&limit=500`, () =>
      Response.json({ items: items.slice(2), next_after_seq: null }),
    );
    io.responses.set(
      `${API}/log/v1/checkpoints/latest.jws`,
      () => new Response(vector('checkpoint.jws')),
    );
    io.responses.set(`${API}/.well-known/jwks.json`, () => new Response(vector('jwks.json')));
    io.responses.set(`${API}/feed/v1/agents.jws`, () => new Response(vector('feed-valid.jws')));
    io.put('/root.json', vector('root.public.json'));
  }

  it('downloads the paged log and verifies it end to end', async () => {
    const io = new FakeIo();
    serveVectors(io);

    await logFetch(io, { api: `${API}/`, out: '/audit' });
    await logVerify(io, {
      records: '/audit/records.json',
      checkpoint: '/audit/checkpoint.jws',
      jwks: '/audit/jwks.json',
      rootPublic: '/root.json',
    });

    expect(io.lines[0]).toMatch(/Fetched 4 log entries/);
    expect(io.lines[1]).toMatch(/^OK: 4 entries verified/);
  });

  it('verifies the live feed back to the pinned root', async () => {
    const io = new FakeIo();
    serveVectors(io);

    await feedVerify(io, { api: API, rootPublic: '/root.json' });

    expect(io.lines[0]).toMatch(
      /^OK: feed serial 42 signed by .* 4 agents \(2 active, 1 suspended, 1 revoked\)/,
    );
  });

  it.each([
    [
      'expired feed',
      (io: FakeIo) => {
        io.clock = new Date('2026-06-03T00:00:00Z');
      },
      /expired/,
    ],
    [
      'tampered feed',
      (io: FakeIo) =>
        io.responses.set(
          `${API}/feed/v1/agents.jws`,
          () => new Response(vector('feed-tampered.jws')),
        ),
      /signature verification failed/,
    ],
    [
      'uncertified key',
      (io: FakeIo) =>
        io.responses.set(
          `${API}/feed/v1/agents.jws`,
          () => new Response(vector('feed-uncertified-key.jws')),
        ),
      /not in the JWKS/,
    ],
    [
      'wrong root',
      (io: FakeIo) => {
        io.put('/root.json', vector('attacker.public.json'));
      },
      /kid does not match/,
    ],
    [
      'bad JWKS',
      (io: FakeIo) =>
        io.responses.set(`${API}/.well-known/jwks.json`, () => Response.json({ keys: [] })),
      /invalid JWKS/,
    ],
    ['HTTP error', (io: FakeIo) => io.responses.delete(`${API}/feed/v1/agents.jws`), /HTTP 404/],
  ])('feed:verify rejects %s', async (_label, mutate, message) => {
    const io = new FakeIo();
    serveVectors(io);
    mutate(io);

    expect(await rejection(feedVerify(io, { api: API, rootPublic: '/root.json' }))).toMatch(
      message,
    );
  });

  it('rejects non-origin API URLs', async () => {
    expect(
      await rejection(logFetch(new FakeIo(), { api: 'http://127.0.0.1:8787/v1', out: '/x' })),
    ).toMatch(/--api must be an origin/);
  });
});
