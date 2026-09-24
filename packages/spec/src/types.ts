import type { Level, LogEntryType, Status } from './constants.ts';

/** Any JSON value. */
export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** Public Ed25519 key in JWK form (RFC 8037). */
export interface Ed25519PublicJwk {
  readonly kty: 'OKP';
  readonly crv: 'Ed25519';
  /** base64url-encoded 32-byte public key. */
  readonly x: string;
  readonly kid?: string;
  readonly use?: 'sig';
  readonly alg?: 'EdDSA';
}

/** Private Ed25519 key in JWK form. Never published, never stored in D1. */
export interface Ed25519PrivateJwk extends Ed25519PublicJwk {
  /** base64url-encoded 32-byte private seed. */
  readonly d: string;
}

/** Organization summary embedded in each feed entry. */
export interface FeedOrg {
  readonly display_name: string;
  readonly domain: string;
  /** ISO 3166-1 alpha-2, or null when unknown. */
  readonly country: string | null;
}

/** One agent in the trust feed (SPEC §5.2). */
export interface FeedAgent {
  readonly agent_id: string;
  readonly cimd_url: string;
  readonly issuer_url: string | null;
  readonly org: FeedOrg;
  readonly level: Level;
  readonly status: Status;
  readonly updated_at: string;
}

/** Reference to the transparency-log head at feed issuance. */
export interface LogCheckpointRef {
  readonly seq: number;
  readonly root_hash: string;
}

/** Signed trust-feed payload (SPEC §5.2). */
export interface FeedPayload {
  readonly version: 1;
  readonly serial: number;
  readonly issued_at: string;
  readonly expires_at: string;
  readonly log_checkpoint: LogCheckpointRef | null;
  readonly agents: readonly FeedAgent[];
}

/** Root-signed certification of a feed signing key (SPEC §5.5). */
export interface KeyCertificationPayload {
  readonly purpose: 'feed-signing';
  readonly kid: string;
  readonly jwk: Ed25519PublicJwk;
  readonly not_before: string;
  readonly not_after: string;
}

/** Root-signed list of revoked feed-key ids. */
export interface KeyRevocationPayload {
  readonly purpose: 'feed-key-revocation';
  readonly revoked_kids: readonly string[];
  readonly issued_at: string;
}

/** Signed transparency-log checkpoint (SPEC §7). */
export interface CheckpointPayload {
  readonly seq: number;
  readonly root_hash: string;
  readonly issued_at: string;
}

/** Feed key lifecycle state published in JWKS. */
export type KeyState = 'active' | 'next' | 'retired';

/** JWKS document with root certifications (SPEC §5.5). */
export interface FeedJwks {
  readonly keys: readonly (Ed25519PublicJwk & { readonly kid: string })[];
  readonly certifications: Readonly<Record<string, string>>;
  readonly status?: Readonly<Record<string, KeyState>>;
  /** Optional root-signed key-revocation JWS. */
  readonly key_revocations?: string;
}

/** Unsigned status hint for cheap polling (SPEC §5.4). */
export interface FeedStatus {
  readonly serial: number;
  readonly issued_at: string;
  readonly expires_at: string;
  readonly jws_sha256: string;
}

/** Transparency-log entry (SPEC §7). */
export interface LogEntry {
  readonly seq: number;
  readonly type: LogEntryType;
  readonly subject_id: string;
  readonly data: Readonly<Record<string, JsonValue>>;
  readonly created_at: string;
}
