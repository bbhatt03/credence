/**
 * `@agent-registry/middleware` — framework adapters for `@agent-registry/verifier`.
 *  - `@agent-registry/middleware/hono`
 *  - `@agent-registry/middleware/express`
 * @packageDocumentation
 */
export {
  allowAll,
  deniedProblem,
  denyRevokedOrSuspended,
  NO_CLIENT_ID,
  requireLevel,
  requireVerified,
  type Policy,
} from './policies.ts';
