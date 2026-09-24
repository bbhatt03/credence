import type { Level, Status } from '@agent-registry/spec';

/** Why a check came out the way it did. Only `ok` means verified. */
export type CheckReason =
  'ok' | 'not_found' | 'revoked' | 'suspended' | 'feed_unavailable' | 'feed_invalid';

/** Organization summary as published in the feed. */
export interface VerifiedOrg {
  readonly displayName: string;
  readonly domain: string;
  readonly country: string | null;
}

/** Result of {@link Verifier.check}. Never thrown; always returned. */
export interface CheckResult {
  /** True only when the client is listed, active, and the feed is valid and fresh. */
  readonly verified: boolean;
  readonly reason: CheckReason;
  readonly level?: Level;
  readonly status?: Status;
  readonly org?: VerifiedOrg;
  readonly agentId?: string;
  /** Serial of the feed the answer came from. */
  readonly feedSerial?: number;
}

/** What to look up: the OAuth `client_id` (a CIMD URL) or an agent-provider issuer URL. */
export type CheckInput = { readonly clientIdUrl: string } | { readonly issuerUrl: string };

/** Structured events for logging/metrics. Handlers must not throw (errors are swallowed). */
export type VerifierEvent =
  | { readonly type: 'feed_updated'; readonly serial: number; readonly agents: number }
  | { readonly type: 'feed_unchanged'; readonly serial: number }
  | {
      readonly type: 'refresh_failed';
      readonly reason: 'feed_unavailable' | 'feed_invalid';
      readonly detail: string;
    }
  | { readonly type: 'key_revoked'; readonly kid: string };

/** Minimal JWK shape for the pinned root key (Ed25519, public part only). */
export interface RootPublicJwk {
  readonly kty: 'OKP';
  readonly crv: 'Ed25519';
  readonly x: string;
  readonly [member: string]: unknown;
}

/** Options for {@link createVerifier}. */
export interface VerifierOptions {
  /** URL of the signed feed, e.g. `https://feed.example.com/feed/v1/agents.jws`. */
  readonly feedUrl: string;
  /** JWKS URL. Default: `<feed origin>/.well-known/jwks.json`. */
  readonly jwksUrl?: string;
  /** Status hint URL. Default: `<feed origin>/feed/v1/status.json`. */
  readonly statusUrl?: string;
  /** The registry root public key to pin (from the registry's published documentation). */
  readonly rootPublicJwk: RootPublicJwk;
  /** After this long, answers trigger a background refresh. Default 60 000 ms. */
  readonly cacheTtlMs?: number;
  /** If no refresh has succeeded for this long, answers become `feed_unavailable`. Default 24 h. */
  readonly maxStaleMs?: number;
  /** Accept a feed this long past its `expires_at`. Default 1 h. */
  readonly expiryGraceMs?: number;
  /** Tolerated clock difference for `issued_at` and certification windows. Default 5 min. */
  readonly clockSkewMs?: number;
  /** Reject feeds with a serial lower than this (e.g. the last serial you persisted). */
  readonly minSerial?: number;
  /** Largest feed accepted, in bytes. Default 16 MiB. */
  readonly maxFeedBytes?: number;
  /** Per-request timeout. Default 5 000 ms. */
  readonly requestTimeoutMs?: number;
  /** How long the first `check()` waits for the initial load. Default 5 000 ms. */
  readonly initialLoadTimeoutMs?: number;
  /** Custom fetch (tests, proxies, Workers service bindings). Default: global fetch. */
  readonly fetch?: typeof fetch;
  /** Clock in epoch ms (tests). Default: Date.now. */
  readonly now?: () => number;
  /** Observability hook. */
  readonly onEvent?: (event: VerifierEvent) => void;
}

/** Snapshot of the verifier's state (for health checks and persistence of `serial`). */
export interface VerifierState {
  readonly serial: number | null;
  readonly issuedAt: string | null;
  readonly expiresAt: string | null;
  readonly lastSuccessAt: number | null;
  readonly lastError: string | null;
  readonly agents: number;
}

/** A feed-backed verifier. All methods resolve; none throw. */
export interface Verifier {
  /** Look up a client. Answers from cache; refreshes in the background when stale. */
  check(input: CheckInput): Promise<CheckResult>;
  /** Refresh now if the cache is stale (use with `waitUntil` in Workers). */
  refreshIfStale(): Promise<void>;
  /** Force a refresh now. */
  refresh(): Promise<void>;
  state(): VerifierState;
}
