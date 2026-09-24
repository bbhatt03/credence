/**
 * Refuse to deploy an environment whose configuration still contains REPLACE_ME placeholders.
 *   node tools/ops/check-deploy-config.ts <staging|production>
 */
import { readFileSync } from 'node:fs';

const environment = process.argv[2];
if (environment !== 'staging' && environment !== 'production') {
  console.error('usage: check-deploy-config.ts <staging|production>');
  process.exit(2);
}
const text = readFileSync(
  new URL('../../apps/registry-api/wrangler.jsonc', import.meta.url),
  'utf8',
);
const stripped = text.replace(/^\s*\/\/.*$/gm, '');
const config = JSON.parse(stripped) as { env: Record<string, unknown> };
const block = JSON.stringify(config.env[environment] ?? null);
const placeholders = [...new Set(block.match(/REPLACE_ME[A-Z0-9_]*/g) ?? [])];
if (block === 'null' || placeholders.length > 0) {
  console.error(
    `${environment} is not configured: ${placeholders.join(', ') || 'missing env block'} (see docs/MANUAL_STEPS.md)`,
  );
  process.exit(1);
}
console.log(`${environment} configuration has no placeholders`);
