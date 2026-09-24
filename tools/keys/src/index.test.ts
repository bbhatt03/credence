import { describe, expect, it } from 'vitest';

import { PACKAGE_NAME } from './index.ts';

describe('@agent-registry/tools-keys scaffold', () => {
  it('exposes its package name', () => {
    // Arrange / Act
    const name = PACKAGE_NAME;

    // Assert
    expect(name).toBe('@agent-registry/tools-keys');
  });
});
