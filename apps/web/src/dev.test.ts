import { describe, expect, it } from 'vitest';

import { demoDomainFor, isSimulatedHost } from './dev.ts';

describe('demo helpers', () => {
  it.each([
    ['Acme Inc.', 'acme-inc.example'],
    ['  Café  Olé ', 'cafe-ole.example'],
    ['!!!', ''],
  ])('%j → %j', (name, domain) => {
    expect(demoDomainFor(name)).toBe(domain);
  });

  it('recognizes simulated hosts', () => {
    expect(isSimulatedHost('ai.acme.example')).toBe(true);
    expect(isSimulatedHost('acme.com')).toBe(false);
  });
});
