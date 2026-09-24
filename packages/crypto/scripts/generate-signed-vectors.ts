/**
 * Regenerate packages/spec/test-vectors/signed/*. Deterministic; see src/signed-vectors.test-helpers.ts.
 * Run: pnpm --filter @agent-registry/crypto vectors:generate
 */
import { writeFileSync } from 'node:fs';

import { buildSignedVectors } from '../src/signed-vectors.test-helpers.ts';

const outDir = new URL('../../spec/test-vectors/signed/', import.meta.url);
for (const [name, content] of Object.entries(await buildSignedVectors())) {
  writeFileSync(new URL(name, outDir), content);
}
console.log('signed vectors written to packages/spec/test-vectors/signed/');
