/**
 * `@agent-registry/verifier` — check which verified company is behind an MCP client, locally,
 * against the registry's signed trust feed. Fails open: never throws, never blocks traffic.
 * @packageDocumentation
 */
export { createVerifier } from './verifier.ts';
export type {
  CheckInput,
  CheckReason,
  CheckResult,
  RootPublicJwk,
  Verifier,
  VerifierEvent,
  VerifierOptions,
  VerifierState,
  VerifiedOrg,
} from './types.ts';
export type { Level, Status } from '@agent-registry/spec';
