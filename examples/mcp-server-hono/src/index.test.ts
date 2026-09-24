import { describe, expect, it } from 'vitest';

import { PACKAGE_NAME } from './index.js';

describe('@agent-registry/example-mcp-server-hono scaffold', () => {
  it('exposes its package name', () => {
    // Arrange / Act
    const name = PACKAGE_NAME;

    // Assert
    expect(name).toBe('@agent-registry/example-mcp-server-hono');
  });
});
