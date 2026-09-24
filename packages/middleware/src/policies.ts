import type { CheckResult, Level } from '@agent-registry/verifier';

/** Decides whether a request may proceed given the verification result. */
export type Policy<Req = unknown> = (
  result: CheckResult,
  request: Req,
) => boolean | Promise<boolean>;

const LEVEL_RANK: Record<Level, number> = { L0: 0, L1: 1, L2: 2 };

/** Allow everything (observe-only mode: the result is attached but nothing is blocked). */
export const allowAll: Policy = () => true;

/** Allow only verified (listed, active) clients. */
export const requireVerified: Policy = (result) => result.verified;

/** Allow only verified clients at or above `level` (e.g. `requireLevel('L1')` = verified company). */
export function requireLevel(level: Level): Policy {
  return (result) =>
    result.verified && result.level !== undefined && LEVEL_RANK[result.level] >= LEVEL_RANK[level];
}

/**
 * Block clients the registry says are suspended or revoked, allow everything else (including
 * unknown clients and feed outages). The gentlest useful policy.
 */
export const denyRevokedOrSuspended: Policy = (result) =>
  result.reason !== 'revoked' && result.reason !== 'suspended';

/** Problem body returned when a policy denies a request. */
export function deniedProblem(result: CheckResult): {
  type: string;
  title: string;
  status: number;
  reason: string;
} {
  return {
    type: 'urn:agent-registry:problem:agent_not_allowed',
    title: 'This agent is not allowed by the server policy',
    status: 403,
    reason: result.reason,
  };
}

/** Result used when the request carries no client identifier at all. */
export const NO_CLIENT_ID: CheckResult = { verified: false, reason: 'not_found' };
