/**
 * Dependency-free validators for every signed wire format. They are used by the verifier (which
 * must not depend on zod) and cross-checked against the zod schemas by shared fixtures.
 *
 * Each parser returns a *fresh* object containing only known fields, so unknown or hostile
 * properties (including `__proto__`) never reach callers.
 */
import {
  FEED_VERSION,
  LEVELS,
  LOG_ENTRY_TYPES,
  PURPOSE,
  STATUSES,
  type Level,
  type LogEntryType,
  type Status,
} from './constants.ts';
import { err, ok, type Result } from './result.ts';
import { isRfc3339UtcSeconds, parseRfc3339UtcSeconds } from './time.ts';
import type {
  CheckpointPayload,
  Ed25519PublicJwk,
  FeedAgent,
  FeedJwks,
  FeedOrg,
  FeedPayload,
  FeedStatus,
  JsonValue,
  KeyCertificationPayload,
  KeyRevocationPayload,
  KeyState,
  LogCheckpointRef,
  LogEntry,
} from './types.ts';

/** A validation failure with a JSON-pointer-like path to the offending field. */
export interface GuardError {
  readonly path: string;
  readonly message: string;
}

type Parsed<T> = Result<T, GuardError>;

/** Hard limits that bound memory use when parsing untrusted input. */
export const GUARD_LIMITS = {
  maxAgents: 200_000,
  maxStringLength: 2048,
  maxDisplayNameLength: 200,
  maxKeys: 16,
  maxRevokedKids: 256,
  maxJsonDepth: 16,
} as const;

const B64URL_32_BYTES = /^[A-Za-z0-9_-]{43}$/;
const HEX_SHA256 = /^[0-9a-f]{64}$/;
const AGENT_ID = /^agt_[0-9A-HJKMNP-TV-Z]{26}$/;
const COUNTRY = /^[A-Z]{2}$/;

function fail(path: string, message: string): { readonly ok: false; readonly error: GuardError } {
  return err({ path, message });
}

/** True for non-null, non-array objects. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getOwn(record: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

function str(
  record: Record<string, unknown>,
  key: string,
  path: string,
  maxLength: number = GUARD_LIMITS.maxStringLength,
): Parsed<string> {
  const value = getOwn(record, key);
  if (typeof value !== 'string') {
    return fail(`${path}/${key}`, 'expected string');
  }
  if (value.length === 0 || value.length > maxLength) {
    return fail(`${path}/${key}`, `expected 1..${String(maxLength)} characters`);
  }
  return ok(value);
}

function timestamp(record: Record<string, unknown>, key: string, path: string): Parsed<string> {
  const value = str(record, key, path, 20);
  if (!value.ok) {
    return value;
  }
  return isRfc3339UtcSeconds(value.value)
    ? value
    : fail(`${path}/${key}`, 'expected RFC 3339 UTC timestamp with second precision');
}

function positiveInt(record: Record<string, unknown>, key: string, path: string): Parsed<number> {
  const value = getOwn(record, key);
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    return fail(`${path}/${key}`, 'expected positive safe integer');
  }
  return ok(value);
}

function hexHash(record: Record<string, unknown>, key: string, path: string): Parsed<string> {
  const value = getOwn(record, key);
  return typeof value === 'string' && HEX_SHA256.test(value)
    ? ok(value)
    : fail(`${path}/${key}`, 'expected lowercase hex SHA-256');
}

function oneOf<T extends string>(
  record: Record<string, unknown>,
  key: string,
  path: string,
  allowed: readonly T[],
): Parsed<T> {
  const value = getOwn(record, key);
  const match = allowed.find((candidate) => candidate === value);
  return match === undefined
    ? fail(`${path}/${key}`, `expected one of ${allowed.join(', ')}`)
    : ok(match);
}

function httpsUrl(value: unknown, path: string): Parsed<string> {
  if (
    typeof value !== 'string' ||
    value.length > GUARD_LIMITS.maxStringLength ||
    !value.startsWith('https://')
  ) {
    return fail(path, 'expected https URL');
  }
  return ok(value);
}

/** Parse a public Ed25519 JWK. Rejects private keys (a `d` member) outright. */
export function parseEd25519PublicJwk(value: unknown, path = ''): Parsed<Ed25519PublicJwk> {
  if (!isRecord(value)) {
    return fail(path, 'expected object');
  }
  if (getOwn(value, 'd') !== undefined) {
    return fail(`${path}/d`, 'private key material is not allowed here');
  }
  if (getOwn(value, 'kty') !== 'OKP' || getOwn(value, 'crv') !== 'Ed25519') {
    return fail(path, 'expected kty=OKP, crv=Ed25519');
  }
  const x = getOwn(value, 'x');
  if (typeof x !== 'string' || !B64URL_32_BYTES.test(x)) {
    return fail(`${path}/x`, 'expected base64url 32-byte public key');
  }
  const kid = getOwn(value, 'kid');
  if (kid !== undefined && (typeof kid !== 'string' || !B64URL_32_BYTES.test(kid))) {
    return fail(`${path}/kid`, 'expected RFC 7638 SHA-256 thumbprint');
  }
  const use = getOwn(value, 'use');
  if (use !== undefined && use !== 'sig') {
    return fail(`${path}/use`, 'expected "sig"');
  }
  const alg = getOwn(value, 'alg');
  if (alg !== undefined && alg !== 'EdDSA') {
    return fail(`${path}/alg`, 'expected "EdDSA"');
  }
  const jwk: Ed25519PublicJwk = {
    kty: 'OKP',
    crv: 'Ed25519',
    x,
    ...(typeof kid === 'string' ? { kid } : {}),
    ...(use === 'sig' ? { use } : {}),
    ...(alg === 'EdDSA' ? { alg } : {}),
  };
  return ok(jwk);
}

function parseFeedOrg(value: unknown, path: string): Parsed<FeedOrg> {
  if (!isRecord(value)) {
    return fail(path, 'expected object');
  }
  const displayName = str(value, 'display_name', path, GUARD_LIMITS.maxDisplayNameLength);
  if (!displayName.ok) return displayName;
  const domain = str(value, 'domain', path, 253);
  if (!domain.ok) return domain;
  const country = getOwn(value, 'country');
  if (country !== null && (typeof country !== 'string' || !COUNTRY.test(country))) {
    return fail(`${path}/country`, 'expected ISO 3166-1 alpha-2 or null');
  }
  return ok({ display_name: displayName.value, domain: domain.value, country });
}

/** Parse one feed agent entry. */
export function parseFeedAgent(value: unknown, path = ''): Parsed<FeedAgent> {
  if (!isRecord(value)) {
    return fail(path, 'expected object');
  }
  const agentId = getOwn(value, 'agent_id');
  if (typeof agentId !== 'string' || !AGENT_ID.test(agentId)) {
    return fail(`${path}/agent_id`, 'expected agt_ + ULID');
  }
  const cimdUrl = httpsUrl(getOwn(value, 'cimd_url'), `${path}/cimd_url`);
  if (!cimdUrl.ok) return cimdUrl;
  const rawIssuer = getOwn(value, 'issuer_url');
  let issuerUrl: string | null = null;
  if (rawIssuer !== null) {
    const issuer = httpsUrl(rawIssuer, `${path}/issuer_url`);
    if (!issuer.ok) return issuer;
    issuerUrl = issuer.value;
  }
  const org = parseFeedOrg(getOwn(value, 'org'), `${path}/org`);
  if (!org.ok) return org;
  const level = oneOf<Level>(value, 'level', path, LEVELS);
  if (!level.ok) return level;
  const status = oneOf<Status>(value, 'status', path, STATUSES);
  if (!status.ok) return status;
  const updatedAt = timestamp(value, 'updated_at', path);
  if (!updatedAt.ok) return updatedAt;
  return ok({
    agent_id: agentId,
    cimd_url: cimdUrl.value,
    issuer_url: issuerUrl,
    org: org.value,
    level: level.value,
    status: status.value,
    updated_at: updatedAt.value,
  });
}

function parseCheckpointRef(value: unknown, path: string): Parsed<LogCheckpointRef | null> {
  if (value === null) {
    return ok(null);
  }
  if (!isRecord(value)) {
    return fail(path, 'expected object or null');
  }
  const seq = positiveInt(value, 'seq', path);
  if (!seq.ok) return seq;
  const rootHash = hexHash(value, 'root_hash', path);
  if (!rootHash.ok) return rootHash;
  return ok({ seq: seq.value, root_hash: rootHash.value });
}

/** Parse a feed payload (SPEC §5.2). Checks structure and `issued_at < expires_at`. */
export function parseFeedPayload(value: unknown): Parsed<FeedPayload> {
  if (!isRecord(value)) {
    return fail('', 'expected object');
  }
  if (getOwn(value, 'version') !== FEED_VERSION) {
    return fail('/version', `expected ${String(FEED_VERSION)}`);
  }
  const serial = positiveInt(value, 'serial', '');
  if (!serial.ok) return serial;
  const issuedAt = timestamp(value, 'issued_at', '');
  if (!issuedAt.ok) return issuedAt;
  const expiresAt = timestamp(value, 'expires_at', '');
  if (!expiresAt.ok) return expiresAt;
  if (
    (parseRfc3339UtcSeconds(expiresAt.value) ?? 0) <= (parseRfc3339UtcSeconds(issuedAt.value) ?? 0)
  ) {
    return fail('/expires_at', 'must be after issued_at');
  }
  const checkpoint = parseCheckpointRef(getOwn(value, 'log_checkpoint'), '/log_checkpoint');
  if (!checkpoint.ok) return checkpoint;
  const rawAgents = getOwn(value, 'agents');
  if (!Array.isArray(rawAgents)) {
    return fail('/agents', 'expected array');
  }
  if (rawAgents.length > GUARD_LIMITS.maxAgents) {
    return fail('/agents', `too many agents (max ${String(GUARD_LIMITS.maxAgents)})`);
  }
  const agents: FeedAgent[] = [];
  for (const [index, rawAgent] of rawAgents.entries()) {
    const agent = parseFeedAgent(rawAgent, `/agents/${String(index)}`);
    if (!agent.ok) return agent;
    agents.push(agent.value);
  }
  return ok({
    version: FEED_VERSION,
    serial: serial.value,
    issued_at: issuedAt.value,
    expires_at: expiresAt.value,
    log_checkpoint: checkpoint.value,
    agents,
  });
}

/** Parse a feed-key certification payload (SPEC §5.5). Does not check the validity window against a clock. */
export function parseKeyCertificationPayload(value: unknown): Parsed<KeyCertificationPayload> {
  if (!isRecord(value)) {
    return fail('', 'expected object');
  }
  if (getOwn(value, 'purpose') !== PURPOSE.feedSigning) {
    return fail('/purpose', `expected "${PURPOSE.feedSigning}"`);
  }
  const kid = getOwn(value, 'kid');
  if (typeof kid !== 'string' || !B64URL_32_BYTES.test(kid)) {
    return fail('/kid', 'expected RFC 7638 SHA-256 thumbprint');
  }
  const jwk = parseEd25519PublicJwk(getOwn(value, 'jwk'), '/jwk');
  if (!jwk.ok) return jwk;
  const notBefore = timestamp(value, 'not_before', '');
  if (!notBefore.ok) return notBefore;
  const notAfter = timestamp(value, 'not_after', '');
  if (!notAfter.ok) return notAfter;
  if (
    (parseRfc3339UtcSeconds(notAfter.value) ?? 0) <= (parseRfc3339UtcSeconds(notBefore.value) ?? 0)
  ) {
    return fail('/not_after', 'must be after not_before');
  }
  return ok({
    purpose: PURPOSE.feedSigning,
    kid,
    jwk: jwk.value,
    not_before: notBefore.value,
    not_after: notAfter.value,
  });
}

/** Parse a root-signed key-revocation payload. */
export function parseKeyRevocationPayload(value: unknown): Parsed<KeyRevocationPayload> {
  if (!isRecord(value)) {
    return fail('', 'expected object');
  }
  if (getOwn(value, 'purpose') !== PURPOSE.feedKeyRevocation) {
    return fail('/purpose', `expected "${PURPOSE.feedKeyRevocation}"`);
  }
  const kids = getOwn(value, 'revoked_kids');
  if (!Array.isArray(kids) || kids.length > GUARD_LIMITS.maxRevokedKids) {
    return fail('/revoked_kids', 'expected array of thumbprints');
  }
  const revoked: string[] = [];
  for (const [index, kid] of kids.entries()) {
    if (typeof kid !== 'string' || !B64URL_32_BYTES.test(kid)) {
      return fail(`/revoked_kids/${String(index)}`, 'expected RFC 7638 SHA-256 thumbprint');
    }
    revoked.push(kid);
  }
  const issuedAt = timestamp(value, 'issued_at', '');
  if (!issuedAt.ok) return issuedAt;
  return ok({
    purpose: PURPOSE.feedKeyRevocation,
    revoked_kids: revoked,
    issued_at: issuedAt.value,
  });
}

/** Parse a log checkpoint payload. */
export function parseCheckpointPayload(value: unknown): Parsed<CheckpointPayload> {
  if (!isRecord(value)) {
    return fail('', 'expected object');
  }
  const seq = positiveInt(value, 'seq', '');
  if (!seq.ok) return seq;
  const rootHash = hexHash(value, 'root_hash', '');
  if (!rootHash.ok) return rootHash;
  const issuedAt = timestamp(value, 'issued_at', '');
  if (!issuedAt.ok) return issuedAt;
  return ok({ seq: seq.value, root_hash: rootHash.value, issued_at: issuedAt.value });
}

/** Parse a JWKS document with certifications. Every key must carry a `kid` and a certification. */
export function parseFeedJwks(value: unknown): Parsed<FeedJwks> {
  if (!isRecord(value)) {
    return fail('', 'expected object');
  }
  const rawKeys = getOwn(value, 'keys');
  if (!Array.isArray(rawKeys) || rawKeys.length === 0 || rawKeys.length > GUARD_LIMITS.maxKeys) {
    return fail('/keys', `expected 1..${String(GUARD_LIMITS.maxKeys)} keys`);
  }
  const rawCerts = getOwn(value, 'certifications');
  if (!isRecord(rawCerts)) {
    return fail('/certifications', 'expected object');
  }
  const keys: (Ed25519PublicJwk & { readonly kid: string })[] = [];
  const certifications: Record<string, string> = {};
  for (const [index, rawKey] of rawKeys.entries()) {
    const jwk = parseEd25519PublicJwk(rawKey, `/keys/${String(index)}`);
    if (!jwk.ok) return jwk;
    const kid = jwk.value.kid;
    if (kid === undefined) {
      return fail(`/keys/${String(index)}/kid`, 'kid is required in JWKS');
    }
    const cert = getOwn(rawCerts, kid);
    if (typeof cert !== 'string' || cert.length > 4096) {
      return fail(`/certifications/${kid}`, 'missing certification for key');
    }
    keys.push({ ...jwk.value, kid });
    certifications[kid] = cert;
  }
  const rawStatus = getOwn(value, 'status');
  let status: Record<string, KeyState> | undefined;
  if (rawStatus !== undefined) {
    if (!isRecord(rawStatus)) {
      return fail('/status', 'expected object');
    }
    status = {};
    for (const key of keys) {
      const state = oneOf<KeyState>(rawStatus, key.kid, '/status', ['active', 'next', 'retired']);
      if (state.ok) {
        status[key.kid] = state.value;
      }
    }
  }
  const revocations = getOwn(value, 'key_revocations');
  if (
    revocations !== undefined &&
    (typeof revocations !== 'string' || revocations.length > 16_384)
  ) {
    return fail('/key_revocations', 'expected compact JWS string');
  }
  return ok({
    keys,
    certifications,
    ...(status === undefined ? {} : { status }),
    ...(typeof revocations === 'string' ? { key_revocations: revocations } : {}),
  });
}

/** Parse the unsigned feed status hint. */
export function parseFeedStatus(value: unknown): Parsed<FeedStatus> {
  if (!isRecord(value)) {
    return fail('', 'expected object');
  }
  const serial = positiveInt(value, 'serial', '');
  if (!serial.ok) return serial;
  const issuedAt = timestamp(value, 'issued_at', '');
  if (!issuedAt.ok) return issuedAt;
  const expiresAt = timestamp(value, 'expires_at', '');
  if (!expiresAt.ok) return expiresAt;
  const jwsSha256 = hexHash(value, 'jws_sha256', '');
  if (!jwsSha256.ok) return jwsSha256;
  return ok({
    serial: serial.value,
    issued_at: issuedAt.value,
    expires_at: expiresAt.value,
    jws_sha256: jwsSha256.value,
  });
}

function isJsonValue(value: unknown, depth: number): value is JsonValue {
  if (depth > GUARD_LIMITS.maxJsonDepth) {
    return false;
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (Array.isArray(value)) {
    return value.every((item) => isJsonValue(item, depth + 1));
  }
  if (isRecord(value)) {
    return Object.values(value).every((item) => isJsonValue(item, depth + 1));
  }
  return false;
}

function isJsonObject(value: unknown): value is Readonly<Record<string, JsonValue>> {
  return isRecord(value) && isJsonValue(value, 0);
}

/** Parse a transparency-log entry. */
export function parseLogEntry(value: unknown): Parsed<LogEntry> {
  if (!isRecord(value)) {
    return fail('', 'expected object');
  }
  const seq = positiveInt(value, 'seq', '');
  if (!seq.ok) return seq;
  const type = oneOf<LogEntryType>(value, 'type', '', LOG_ENTRY_TYPES);
  if (!type.ok) return type;
  const subjectId = str(value, 'subject_id', '', 128);
  if (!subjectId.ok) return subjectId;
  const data = getOwn(value, 'data');
  if (!isJsonObject(data)) {
    return fail('/data', 'expected JSON object');
  }
  const createdAt = timestamp(value, 'created_at', '');
  if (!createdAt.ok) return createdAt;
  return ok({
    seq: seq.value,
    type: type.value,
    subject_id: subjectId.value,
    data,
    created_at: createdAt.value,
  });
}
