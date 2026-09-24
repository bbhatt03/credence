/**
 * Protocol constants. Everything here is public contract: changing a value is a breaking spec change.
 * @packageDocumentation
 */

/** Verification levels. `L2` is reserved and never issued in the MVP. */
export const LEVELS = ['L0', 'L1', 'L2'] as const;
/** A verification level. */
export type Level = (typeof LEVELS)[number];

/** Agent / organization statuses as they appear in the feed. */
export const STATUSES = ['active', 'suspended', 'revoked'] as const;
/** A feed status. */
export type Status = (typeof STATUSES)[number];

/** The only JWS algorithm accepted anywhere in the protocol (Ed25519, RFC 8037). */
export const JWS_ALG = 'EdDSA';

/** JWS `typ` header values; verifiers must check them to prevent cross-protocol confusion. */
export const JWS_TYP = {
  feed: 'agent-feed+jws',
  keyCertification: 'feed-key-cert+jws',
  keyRevocation: 'feed-key-revocation+jws',
  checkpoint: 'log-checkpoint+jws',
} as const;

/** Feed payload format version. */
export const FEED_VERSION = 1;

/** Purpose strings bound into root-signed statements. */
export const PURPOSE = {
  feedSigning: 'feed-signing',
  feedKeyRevocation: 'feed-key-revocation',
} as const;

/** Upper bound on a feed-key certification's validity window, enforced by verifiers. */
export const MAX_CERTIFICATION_LIFETIME_DAYS = 400;

/** Default feed lifetime (issued_at → expires_at). */
export const DEFAULT_FEED_LIFETIME_SECONDS = 24 * 60 * 60;

/** Domain-control challenge conventions (SPEC §4). */
export const DOMAIN_CHALLENGE = {
  dnsLabel: '_agent-registry-challenge',
  wellKnownPath: '/.well-known/agent-registry-challenge.txt',
  valuePrefix: 'agent-registry-verification=',
} as const;

/** Public object paths relative to the feed origin (SPEC §5.1). */
export const FEED_PATHS = {
  jws: '/feed/v1/agents.jws',
  json: '/feed/v1/agents.json',
  status: '/feed/v1/status.json',
  jwks: '/.well-known/jwks.json',
  checkpointLatest: '/log/v1/checkpoints/latest.jws',
  checkpointPrefix: '/log/v1/checkpoints/',
} as const;

/** Transparency-log entry types (SPEC §7). */
export const LOG_ENTRY_TYPES = [
  'agent_registered',
  'level_changed',
  'status_changed',
  'revocation',
  'key_rotation',
] as const;
/** A transparency-log entry type. */
export type LogEntryType = (typeof LOG_ENTRY_TYPES)[number];

/** Genesis `prev_hash` for the transparency log: 32 zero bytes, hex-encoded. */
export const GENESIS_PREV_HASH = '0'.repeat(64);

/** CIMD fetch limits (draft-ietf-oauth-client-id-metadata-document-02, SPEC §3.2). */
export const CIMD_LIMITS = {
  maxUrlLength: 2048,
  maxBodyBytes: 5 * 1024,
  timeoutMs: 5000,
} as const;

/** Public identifier prefixes. */
export const ID_PREFIXES = {
  organization: 'org',
  agent: 'agt',
  user: 'usr',
  domainVerification: 'dv',
  companyVerification: 'cv',
  revocation: 'rev',
  abuseReport: 'abr',
  auditEvent: 'aud',
} as const;
/** A public identifier prefix. */
export type IdPrefix = (typeof ID_PREFIXES)[keyof typeof ID_PREFIXES];
