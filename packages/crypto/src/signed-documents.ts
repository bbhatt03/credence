import {
  JWS_TYP,
  parseCheckpointPayload,
  parseFeedPayload,
  type CheckpointPayload,
  type Ed25519PrivateJwk,
  type Ed25519PublicJwk,
  type FeedPayload,
} from '@agent-registry/spec';

import { CryptoError } from './errors.ts';
import { signCanonicalJson, verifyCanonicalJson } from './jws.ts';

/** A feed signing key as held by the registry (private JWK from a Workers secret + its kid). */
export interface FeedSigningKey {
  readonly privateJwk: Ed25519PrivateJwk;
  readonly kid: string;
}

/**
 * Validate and sign a feed payload. Refuses to sign anything that would not pass verifier-side
 * validation, so a registry bug cannot publish a feed that verifiers reject.
 * @throws {CryptoError} `payload_invalid`
 */
export async function signFeed(payload: FeedPayload, key: FeedSigningKey): Promise<string> {
  const parsed = parseFeedPayload(payload);
  if (!parsed.ok) {
    throw new CryptoError('payload_invalid', `feed ${parsed.error.path} ${parsed.error.message}`);
  }
  return signCanonicalJson(parsed.value, {
    privateJwk: key.privateJwk,
    kid: key.kid,
    typ: JWS_TYP.feed,
  });
}

/** Verify a feed JWS under a known feed public key (used by tools and tests; the verifier package has its own path). */
export async function verifyFeed(
  jws: string,
  publicJwk: Ed25519PublicJwk & { readonly kid: string },
): Promise<FeedPayload> {
  const { value } = await verifyCanonicalJson(jws, {
    publicJwk,
    expectedTyp: JWS_TYP.feed,
    expectedKid: publicJwk.kid,
  });
  const parsed = parseFeedPayload(value);
  if (!parsed.ok) {
    throw new CryptoError('payload_invalid', `feed ${parsed.error.path} ${parsed.error.message}`);
  }
  return parsed.value;
}

/** Sign a transparency-log checkpoint with the feed key. */
export async function signCheckpoint(
  payload: CheckpointPayload,
  key: FeedSigningKey,
): Promise<string> {
  const parsed = parseCheckpointPayload(payload);
  if (!parsed.ok) {
    throw new CryptoError(
      'payload_invalid',
      `checkpoint ${parsed.error.path} ${parsed.error.message}`,
    );
  }
  return signCanonicalJson(parsed.value, {
    privateJwk: key.privateJwk,
    kid: key.kid,
    typ: JWS_TYP.checkpoint,
  });
}

/** Verify a checkpoint JWS under a known feed public key. */
export async function verifyCheckpoint(
  jws: string,
  publicJwk: Ed25519PublicJwk & { readonly kid: string },
): Promise<CheckpointPayload> {
  const { value } = await verifyCanonicalJson(jws, {
    publicJwk,
    expectedTyp: JWS_TYP.checkpoint,
    expectedKid: publicJwk.kid,
  });
  const parsed = parseCheckpointPayload(value);
  if (!parsed.ok) {
    throw new CryptoError(
      'payload_invalid',
      `checkpoint ${parsed.error.path} ${parsed.error.message}`,
    );
  }
  return parsed.value;
}
