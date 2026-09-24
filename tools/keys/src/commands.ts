import {
  base64urlEncode,
  certifyFeedKey,
  decodeProtocolHeader,
  generateEd25519KeyPair,
  parsePrivateJwk,
  parsePublicJwk,
  publicJwkFromPrivate,
  signKeyRevocations,
  toKeyedPublicJwk,
  verifyChain,
  verifyCheckpoint,
  verifyFeed,
  verifyFeedKeyCertification,
  type ChainRecord,
} from '@agent-registry/crypto';
import {
  MAX_CERTIFICATION_LIFETIME_DAYS,
  parseFeedJwks,
  toRfc3339UtcSeconds,
} from '@agent-registry/spec';

import { ToolError, type Io } from './io.ts';
import { decryptRootKey, encryptRootKey, MIN_PASSPHRASE_LENGTH } from './root-key-file.ts';

const PRIVATE_FILE_MODE = 0o600;
const PUBLIC_FILE_MODE = 0o644;
const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_CERT_DAYS = 90;

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function readJson(io: Io, path: string): unknown {
  try {
    return JSON.parse(io.readText(path));
  } catch {
    throw new ToolError(`cannot read JSON from ${path}`);
  }
}

function joinPath(dir: string, name: string): string {
  return dir.endsWith('/') ? `${dir}${name}` : `${dir}/${name}`;
}

async function obtainPassphrase(io: Io, confirm: boolean): Promise<string> {
  const fromEnv = io.env('ROOT_KEY_PASSPHRASE');
  if (fromEnv !== undefined && fromEnv !== '') {
    return fromEnv;
  }
  const first = await io.readSecret('Root key passphrase: ');
  if (confirm) {
    if (first.length < MIN_PASSPHRASE_LENGTH) {
      throw new ToolError(
        `passphrase must be at least ${String(MIN_PASSPHRASE_LENGTH)} characters`,
      );
    }
    const second = await io.readSecret('Repeat passphrase: ');
    if (first !== second) {
      throw new ToolError('passphrases do not match');
    }
  }
  return first;
}

/** Generate the offline root key: encrypted private key file + public JWK. */
export async function rootGenerate(
  io: Io,
  options: { out: string; pbes2Count?: number },
): Promise<void> {
  const privatePath = joinPath(options.out, 'root.private.jwe');
  const publicPath = joinPath(options.out, 'root.public.json');
  if (io.exists(privatePath) || io.exists(publicPath)) {
    throw new ToolError(`refusing to overwrite an existing root key in ${options.out}`);
  }
  const passphrase = await obtainPassphrase(io, true);
  const pair = await generateEd25519KeyPair();
  io.writeNew(
    privatePath,
    `${await encryptRootKey(pair.privateJwk, passphrase, options.pbes2Count)}\n`,
    PRIVATE_FILE_MODE,
  );
  io.writeNew(publicPath, json(pair.publicJwk), PUBLIC_FILE_MODE);
  io.out(`Root key generated. kid=${pair.kid}`);
  io.out(`  encrypted private key: ${privatePath}  (keep OFFLINE; back up to two encrypted media)`);
  io.out(`  public key (pin this in verifiers and ROOT_PUBLIC_JWK): ${publicPath}`);
}

/** Generate a feed signing key pair (private JWK goes into a Workers secret, never into D1 or git). */
export async function feedGenerate(io: Io, options: { out: string }): Promise<void> {
  const pair = await generateEd25519KeyPair();
  const stem = `feed-${pair.kid.slice(0, 8)}`;
  const privatePath = joinPath(options.out, `${stem}.private.json`);
  const publicPath = joinPath(options.out, `${stem}.public.json`);
  io.writeNew(privatePath, json(pair.privateJwk), PRIVATE_FILE_MODE);
  io.writeNew(publicPath, json(pair.publicJwk), PUBLIC_FILE_MODE);
  io.out(`Feed key generated. kid=${pair.kid}`);
  io.out(
    `  private key: ${privatePath}  → wrangler secret put FEED_SIGNING_KEY < ${privatePath}; then delete it`,
  );
  io.out(`  public key:  ${publicPath}  → certify with: feed:certify`);
}

/** Root-certify a feed public key for a validity window. */
export async function feedCertify(
  io: Io,
  options: { root: string; feedPublic: string; out: string; days?: number; notBefore?: string },
): Promise<void> {
  const days = options.days ?? DEFAULT_CERT_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > MAX_CERTIFICATION_LIFETIME_DAYS) {
    throw new ToolError(
      `--days must be an integer between 1 and ${String(MAX_CERTIFICATION_LIFETIME_DAYS)}`,
    );
  }
  const notBefore = options.notBefore === undefined ? io.now() : new Date(options.notBefore);
  if (Number.isNaN(notBefore.getTime())) {
    throw new ToolError('--not-before must be an ISO-8601 timestamp');
  }
  const feedPublicJwk = parsePublicJwk(readJson(io, options.feedPublic));
  const rootPrivateJwk = await decryptRootKey(
    io.readText(options.root),
    await obtainPassphrase(io, false),
  );
  const cert = await certifyFeedKey({
    rootPrivateJwk,
    feedPublicJwk,
    notBefore,
    notAfter: new Date(notBefore.getTime() + days * DAY_MS),
  });
  io.writeNew(options.out, `${cert}\n`, PUBLIC_FILE_MODE);
  const feed = await toKeyedPublicJwk(feedPublicJwk);
  io.out(
    `Certified feed key ${feed.kid} from ${toRfc3339UtcSeconds(notBefore)} for ${String(days)} days → ${options.out}`,
  );
}

/** Verify a certification against a root public key, optionally at a given instant. */
export async function certVerify(
  io: Io,
  options: { rootPublic: string; cert: string; at?: string },
): Promise<void> {
  const rootPublicJwk = parsePublicJwk(readJson(io, options.rootPublic));
  const now = options.at === undefined ? io.now() : new Date(options.at);
  const result = await verifyFeedKeyCertification(io.readText(options.cert).trim(), {
    rootPublicJwk,
    now,
  });
  io.out(
    `OK: feed key ${result.kid} certified ${toRfc3339UtcSeconds(result.notBefore)} → ${toRfc3339UtcSeconds(result.notAfter)}`,
  );
}

/** Produce a root-signed revocation list for compromised feed keys. */
export async function revokeKeys(
  io: Io,
  options: { root: string; kids: readonly string[]; out: string },
): Promise<void> {
  if (options.kids.length === 0) {
    throw new ToolError('at least one --kid is required');
  }
  const rootPrivateJwk = await decryptRootKey(
    io.readText(options.root),
    await obtainPassphrase(io, false),
  );
  const jws = await signKeyRevocations({
    rootPrivateJwk,
    revokedKids: options.kids,
    issuedAt: io.now(),
  });
  io.writeNew(options.out, `${jws}\n`, PUBLIC_FILE_MODE);
  io.out(`Revocation list for ${String(options.kids.length)} key(s) → ${options.out}`);
}

/** Verify an exported transparency log against a signed checkpoint and the JWKS/root chain. */
export async function logVerify(
  io: Io,
  options: { records: string; checkpoint: string; jwks: string; rootPublic: string },
): Promise<void> {
  const rootPublicJwk = parsePublicJwk(readJson(io, options.rootPublic));
  const jwks = parseFeedJwks(readJson(io, options.jwks));
  if (!jwks.ok) {
    throw new ToolError(`invalid JWKS: ${jwks.error.path} ${jwks.error.message}`);
  }
  const checkpointJws = io.readText(options.checkpoint).trim();
  const kid = checkpointKid(checkpointJws);
  const key = jwks.value.keys.find((candidate) => candidate.kid === kid);
  const certification = jwks.value.certifications[kid];
  if (key === undefined || certification === undefined) {
    throw new ToolError(`checkpoint key ${kid} is not in the JWKS`);
  }
  const cert = await verifyFeedKeyCertification(certification, { rootPublicJwk });
  const checkpoint = await verifyCheckpoint(checkpointJws, cert.jwk);
  const issuedAt = new Date(checkpoint.issued_at).getTime();
  if (issuedAt < cert.notBefore.getTime() || issuedAt >= cert.notAfter.getTime()) {
    throw new ToolError('checkpoint was issued outside its key certification window');
  }
  const records = readJson(io, options.records);
  if (!Array.isArray(records)) {
    throw new ToolError('records file must contain a JSON array');
  }
  const covered = (records as ChainRecord[]).filter((record) => entrySeq(record) <= checkpoint.seq);
  await verifyChain(covered, {
    expectedHead: { seq: checkpoint.seq, root_hash: checkpoint.root_hash },
  });
  io.out(
    `OK: ${String(covered.length)} entries verified; head seq=${String(checkpoint.seq)} root_hash=${checkpoint.root_hash}`,
  );
  if (records.length > covered.length) {
    io.out(
      `Note: ${String(records.length - covered.length)} newer entries are not covered by this checkpoint.`,
    );
  }
}

function entrySeq(record: ChainRecord): number {
  const entry = record.entry as { seq?: unknown } | null;
  return typeof entry?.seq === 'number' ? entry.seq : Number.POSITIVE_INFINITY;
}

function checkpointKid(jws: string): string {
  try {
    return decodeProtocolHeader(jws).kid;
  } catch {
    throw new ToolError('checkpoint is not a protocol JWS with a kid');
  }
}

/** Write a development .dev.vars with a throwaway root, feed key and certification. */
export async function devSetup(io: Io, options: { devVars: string }): Promise<void> {
  const root = await generateEd25519KeyPair();
  const feed = await generateEd25519KeyPair();
  const now = io.now();
  const cert = await certifyFeedKey({
    rootPrivateJwk: root.privateJwk,
    feedPublicJwk: feed.publicJwk,
    notBefore: new Date(now.getTime() - DAY_MS),
    notAfter: new Date(now.getTime() + 365 * DAY_MS),
  });
  const existing = io.exists(options.devVars) ? io.readText(options.devVars) : '';
  const values: Record<string, string> = {
    ROOT_PUBLIC_JWK: JSON.stringify(root.publicJwk),
    FEED_SIGNING_KEY: JSON.stringify(feed.privateJwk),
    FEED_KEY_CERTIFICATION: cert,
  };
  // Keep existing session/IP secrets so local sessions survive re-running dev:setup.
  for (const name of ['SESSION_SECRET', 'IP_HASH_SECRET']) {
    if (!new RegExp(`^${name}=`, 'm').test(existing)) {
      values[name] = base64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
    }
  }
  io.writeReplace(options.devVars, mergeDotenv(existing, values), PRIVATE_FILE_MODE);
  // Sanity check what we just wrote round-trips.
  await publicJwkFromPrivate(parsePrivateJwk(JSON.parse(values['FEED_SIGNING_KEY'] ?? '')));
  io.out(`DEV keys written to ${options.devVars} (root kid ${root.kid}, feed kid ${feed.kid}).`);
  io.out('These are throwaway development keys. Never use them for staging or production.');
}

/** Replace or append `KEY='value'` lines in a dotenv file, preserving other lines. */
export function mergeDotenv(existing: string, values: Readonly<Record<string, string>>): string {
  const remaining = new Map(Object.entries(values));
  const lines = existing === '' ? [] : existing.replace(/\n$/, '').split('\n');
  const merged = lines.map((line) => {
    const key = /^([A-Z0-9_]+)=/.exec(line)?.[1];
    if (key !== undefined && remaining.has(key)) {
      const replaced = `${key}=${quote(remaining.get(key) ?? '')}`;
      remaining.delete(key);
      return replaced;
    }
    return line;
  });
  for (const [key, value] of remaining) {
    merged.push(`${key}=${quote(value)}`);
  }
  return `${merged.join('\n')}\n`;
}

function quote(value: string): string {
  if (value.includes("'") || value.includes('\n')) {
    throw new ToolError('dotenv values must not contain single quotes or newlines');
  }
  return `'${value}'`;
}

async function getOk(io: Io, url: string): Promise<Response> {
  const response = await io.fetch(url);
  if (!response.ok) {
    throw new ToolError(`GET ${url} → HTTP ${String(response.status)}`);
  }
  return response;
}

function apiBase(api: string): string {
  const base = api.replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+$/.test(base)) {
    throw new ToolError(
      '--api must be an origin such as https://registry.example or http://127.0.0.1:8787',
    );
  }
  return base;
}

/** Download the public transparency log (as ChainRecords), the latest checkpoint and the JWKS. */
export async function logFetch(io: Io, options: { api: string; out: string }): Promise<void> {
  const base = apiBase(options.api);
  const records: ChainRecord[] = [];
  let after = 0;
  for (let page = 0; page < 10_000; page += 1) {
    const body = (await (
      await getOk(io, `${base}/v1/log/entries?after_seq=${String(after)}&limit=500`)
    ).json()) as {
      items: (Record<string, unknown> & { prev_hash: string; entry_hash: string })[];
      next_after_seq: number | null;
    };
    for (const { prev_hash: prevHash, entry_hash: entryHash, ...entry } of body.items) {
      records.push({ entry, prev_hash: prevHash, entry_hash: entryHash });
    }
    if (body.next_after_seq === null) {
      break;
    }
    after = body.next_after_seq;
  }
  const checkpoint = await (await getOk(io, `${base}/log/v1/checkpoints/latest.jws`)).text();
  const jwks = await (await getOk(io, `${base}/.well-known/jwks.json`)).text();
  io.writeReplace(joinPath(options.out, 'records.json'), json(records), PUBLIC_FILE_MODE);
  io.writeReplace(
    joinPath(options.out, 'checkpoint.jws'),
    `${checkpoint.trim()}\n`,
    PUBLIC_FILE_MODE,
  );
  io.writeReplace(joinPath(options.out, 'jwks.json'), `${jwks.trim()}\n`, PUBLIC_FILE_MODE);
  io.out(
    `Fetched ${String(records.length)} log entries, latest checkpoint and JWKS into ${options.out}`,
  );
}

/** Fetch the live feed and verify it: root → JWKS certification → feed signature → schema → freshness. */
export async function feedVerify(
  io: Io,
  options: { api: string; rootPublic: string },
): Promise<void> {
  const base = apiBase(options.api);
  const rootPublicJwk = parsePublicJwk(readJson(io, options.rootPublic));
  const jws = (await (await getOk(io, `${base}/feed/v1/agents.jws`)).text()).trim();
  const jwks = parseFeedJwks(await (await getOk(io, `${base}/.well-known/jwks.json`)).json());
  if (!jwks.ok) {
    throw new ToolError(`invalid JWKS: ${jwks.error.path} ${jwks.error.message}`);
  }
  const kid = decodeProtocolHeader(jws).kid;
  const certification = jwks.value.certifications[kid];
  if (certification === undefined) {
    throw new ToolError(`feed key ${kid} is not in the JWKS`);
  }
  const now = io.now();
  const cert = await verifyFeedKeyCertification(certification, { rootPublicJwk, now });
  const feed = await verifyFeed(jws, cert.jwk);
  if (Date.parse(feed.expires_at) <= now.getTime()) {
    throw new ToolError(`feed serial ${String(feed.serial)} expired at ${feed.expires_at}`);
  }
  const counts = { active: 0, suspended: 0, revoked: 0 };
  for (const agent of feed.agents) {
    counts[agent.status] += 1;
  }
  io.out(
    `OK: feed serial ${String(feed.serial)} signed by ${kid}, issued ${feed.issued_at}, expires ${feed.expires_at}; ` +
      `${String(feed.agents.length)} agents (${String(counts.active)} active, ${String(counts.suspended)} suspended, ${String(counts.revoked)} revoked)`,
  );
}
