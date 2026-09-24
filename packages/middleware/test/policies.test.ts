import { describe, expect, it } from 'vitest';

import {
  allowAll,
  deniedProblem,
  denyRevokedOrSuspended,
  requireLevel,
  requireVerified,
} from '../src/index.ts';
import { L0_CLIENT, L1_CLIENT, RESULTS, REVOKED_CLIENT } from './stub.ts';

const l1 = RESULTS[L1_CLIENT] ?? { verified: false, reason: 'not_found' as const };
const l0 = RESULTS[L0_CLIENT] ?? { verified: false, reason: 'not_found' as const };
const revoked = RESULTS[REVOKED_CLIENT] ?? { verified: false, reason: 'not_found' as const };
const unknown = { verified: false, reason: 'not_found' as const };
const outage = { verified: false, reason: 'feed_unavailable' as const };
const suspended = { verified: false, reason: 'suspended' as const, level: 'L1' as const };

describe('policies', () => {
  it.each([
    ['allowAll', allowAll, [true, true, true, true, true, true]],
    ['requireVerified', requireVerified, [true, true, false, false, false, false]],
    ['requireLevel(L1)', requireLevel('L1'), [true, false, false, false, false, false]],
    ['requireLevel(L0)', requireLevel('L0'), [true, true, false, false, false, false]],
    ['requireLevel(L2)', requireLevel('L2'), [false, false, false, false, false, false]],
    ['denyRevokedOrSuspended', denyRevokedOrSuspended, [true, true, false, true, true, false]],
  ])('%s', async (_name, policy, expected) => {
    const outcomes = await Promise.all(
      [l1, l0, revoked, unknown, outage, suspended].map((result) =>
        Promise.resolve(policy(result, {})),
      ),
    );

    expect(outcomes).toEqual(expected);
  });

  it('builds a problem body without leaking anything but the reason', () => {
    expect(deniedProblem(revoked)).toEqual({
      type: 'urn:agent-registry:problem:agent_not_allowed',
      title: 'This agent is not allowed by the server policy',
      status: 403,
      reason: 'revoked',
    });
  });
});
