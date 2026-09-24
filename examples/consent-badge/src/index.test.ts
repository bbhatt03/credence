import { describe, expect, it } from 'vitest';

import { PACKAGE_NAME } from './index.js';

describe('@agent-registry/example-consent-badge scaffold', () => {
  it('exposes its package name', () => {
    // Arrange / Act
    const name = PACKAGE_NAME;

    // Assert
    expect(name).toBe('@agent-registry/example-consent-badge');
  });
});
