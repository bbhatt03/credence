/**
 * Writes JSON Schema files for every published wire format into `schemas/`.
 * Run: pnpm --filter @agent-registry/spec schemas:generate
 * A unit test fails if the committed files drift from the zod definitions.
 */
import { writeFileSync } from 'node:fs';

import { toJsonSchemas } from '../src/zod.ts';

const schemasDir = new URL('../schemas/', import.meta.url);
for (const [name, schema] of Object.entries(toJsonSchemas())) {
  writeFileSync(new URL(`${name}.schema.json`, schemasDir), `${JSON.stringify(schema, null, 2)}\n`);
}
console.log('JSON Schemas written to packages/spec/schemas/');
