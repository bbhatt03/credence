/**
 * Post-deploy smoke test.
 *   node tools/ops/smoke.ts --app https://<domain> --feed https://feed.<domain> --root-public root.public.json
 *
 * Checks: API health and environment, security headers and CSP on the app, OpenAPI served, and — with our own
 * verifier — that the published feed verifies back to the pinned root and is fresh.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { createVerifier, type RootPublicJwk } from '@agent-registry/verifier';

const { values } = parseArgs({
  options: {
    app: { type: 'string' },
    feed: { type: 'string' },
    'root-public': { type: 'string' },
    environment: { type: 'string' },
  },
});
const app = values.app?.replace(/\/+$/, '');
const feed = (values.feed ?? values.app)?.replace(/\/+$/, '');
if (app === undefined || feed === undefined || values['root-public'] === undefined) {
  console.error(
    'usage: smoke.ts --app <origin> [--feed <origin>] --root-public <file> [--environment production]',
  );
  process.exit(2);
}

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : ` — ${detail}`}`);
  if (!ok) failures += 1;
}

async function get(url: string): Promise<Response> {
  return fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
}

const health = await get(`${app}/v1/health`);
const healthBody = (await health.json().catch(() => ({}))) as {
  ok?: boolean;
  environment?: string;
};
check(
  'API health',
  health.status === 200 && healthBody.ok === true,
  `HTTP ${String(health.status)}`,
);
if (values.environment !== undefined) {
  check(
    'API environment',
    healthBody.environment === values.environment,
    String(healthBody.environment),
  );
}
check(
  'API security headers',
  (health.headers.get('content-security-policy') ?? '').includes("default-src 'none'") &&
    health.headers.get('x-content-type-options') === 'nosniff',
);
check('API HSTS', (health.headers.get('strict-transport-security') ?? '').includes('max-age='));

const page = await get(`${app}/`);
const csp = page.headers.get('content-security-policy') ?? '';
check('App served', page.status === 200, `HTTP ${String(page.status)}`);
check(
  'App strict CSP',
  csp.includes("script-src 'self'") && csp.includes("frame-ancestors 'none'"),
  csp.slice(0, 80),
);
const login = await get(`${app}/login`);
check(
  'App /login is the SPA, not the API',
  login.status === 200 && (login.headers.get('content-type') ?? '').includes('text/html'),
);

const openapi = await get(`${app}/v1/openapi.json`);
check('OpenAPI served', openapi.status === 200);

const devLogin = await fetch(`${app}/v1/dev/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: '{"github_login":"smoke"}',
});
check('Dev login disabled', devLogin.status === 404, `HTTP ${String(devLogin.status)}`);

const verifier = createVerifier({
  feedUrl: `${feed}/feed/v1/agents.jws`,
  rootPublicJwk: JSON.parse(readFileSync(values['root-public'], 'utf8')) as RootPublicJwk,
});
await verifier.refresh();
const state = verifier.state();
check(
  'Feed verifies to the pinned root',
  state.serial !== null,
  state.lastError ?? `serial ${String(state.serial)}, ${String(state.agents)} agents`,
);
check(
  'Feed is fresh',
  state.expiresAt !== null && Date.parse(state.expiresAt) > Date.now(),
  state.expiresAt ?? '',
);
const status = await get(`${feed}/feed/v1/status.json`);
check('Feed status cacheable', (status.headers.get('cache-control') ?? '').includes('public'));

if (failures > 0) {
  console.error(`${String(failures)} check(s) failed`);
  process.exit(1);
}
console.log('SMOKE TEST PASSED');
