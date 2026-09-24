import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { toJsonSchemas } from './zod.ts';

describe('JSON Schemas', () => {
  it('committed schemas/ files match the zod definitions (run schemas:generate if this fails)', () => {
    for (const [name, schema] of Object.entries(toJsonSchemas())) {
      const committed: unknown = JSON.parse(
        readFileSync(new URL(`../schemas/${name}.schema.json`, import.meta.url), 'utf8'),
      );
      expect(committed, name).toEqual(schema);
    }
  });
});
