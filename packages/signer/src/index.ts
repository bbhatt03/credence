/**
 * `@agent-registry/signer` — DESIGN ONLY (M8). Interfaces for a future Web Bot Auth / RFC 9421
 * request-signing SDK backed by the registry. Nothing here is implemented yet; see README.md.
 * @packageDocumentation
 */
import type { CheckResult } from '@agent-registry/verifier';

/** `tag` parameter value that marks a signature as Web Bot Auth (draft-meunier-webbotauth-httpsig-protocol). */
export const WEB_BOT_AUTH_TAG = 'web-bot-auth';

/** Well-known path of a signature key directory (draft-meunier-http-message-signatures-directory). */
export const SIGNATURE_DIRECTORY_PATH = '/.well-known/http-message-signatures-directory';

/** Components every signature covers (RFC 9421 §2). `signature-agent` is covered whenever the header is sent. */
export const COVERED_COMPONENTS = ['@authority', 'signature-agent'] as const;

/**
 * A signing key the SDK never extracts: signing is delegated so keys can live in Web Crypto
 * (non-extractable), a KMS or an HSM.
 */
export interface AgentSigningKey {
  /** RFC 7638 thumbprint of the public key (the `keyid` signature parameter). */
  readonly kid: string;
  readonly alg: 'ed25519';
  sign(data: Uint8Array): Promise<Uint8Array>;
}

/** Options for a future `createRequestSigner()`. */
export interface RequestSignerOptions {
  readonly key: AgentSigningKey;
  /**
   * URL of the key directory advertised in `Signature-Agent`. Either the builder's own
   * `https://<agent-domain>/.well-known/http-message-signatures-directory`, or a registry-hosted
   * directory (see README: "Registry-hosted directories").
   */
  readonly signatureAgent: string;
  /** Signature lifetime (`expires - created`). Default 60 s. */
  readonly validitySeconds?: number;
  readonly now?: () => Date;
  /** Nonce source for replay protection. */
  readonly nonce?: () => string;
}

/** Adds `Signature-Input`, `Signature` and `Signature-Agent` headers to an outbound request. */
export interface RequestSigner {
  sign(request: Request): Promise<Request>;
}

/** Why a signed-request check came out the way it did. */
export type SignatureCheckReason =
  | 'ok'
  | 'unsigned'
  | 'malformed'
  | 'invalid_signature'
  | 'expired'
  | 'replayed'
  | 'unknown_key'
  | 'directory_unavailable'
  | 'agent_not_verified';

/** Result of verifying a signed request against the registry feed. Never thrown. */
export interface SignatureCheckResult {
  readonly verified: boolean;
  readonly reason: SignatureCheckReason;
  /** The signing key (`keyid`). */
  readonly keyid?: string;
  /** The registry's view of the agent that owns the key (same shape as the verifier's CheckResult). */
  readonly registry?: CheckResult;
}

/** Relying-party side: verifies RFC 9421 signatures and maps keys to verified agents. */
export interface RequestSignatureVerifier {
  verify(request: Request): Promise<SignatureCheckResult>;
}

/**
 * Proposed feed v2 addition: the keys an agent may sign requests with, so relying parties can map a
 * `keyid` to a verified company without fetching the builder's directory on the hot path.
 */
export interface FeedAgentSigningKeysV2 {
  readonly agent_id: string;
  /** Directory URL the agent advertises in `Signature-Agent`, if any. */
  readonly signature_agent: string | null;
  /** RFC 7638 thumbprints of Ed25519 keys currently in that directory (checked by the registry). */
  readonly key_thumbprints: readonly string[];
}
