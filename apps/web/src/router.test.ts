import { describe, expect, it } from 'vitest';

import { matchPath } from './router.tsx';

describe('matchPath', () => {
  it.each([
    ['/', '/', {}],
    ['/orgs/:orgId', '/orgs/org_123', { orgId: 'org_123' }],
    ['/admin/orgs/:orgId', '/admin/orgs/org%20x', { orgId: 'org x' }],
    ['/directory/:agentId', '/directory/agt_1/', { agentId: 'agt_1' }],
  ])('%s matches %s', (pattern, path, params) => {
    expect(matchPath(pattern, path)).toEqual(params);
  });

  it.each([
    ['/orgs/:orgId', '/orgs'],
    ['/orgs/:orgId', '/orgs/a/b'],
    ['/admin', '/admin/orgs'],
    ['/log', '/logs'],
  ])('%s does not match %s', (pattern, path) => {
    expect(matchPath(pattern, path)).toBeNull();
  });
});
