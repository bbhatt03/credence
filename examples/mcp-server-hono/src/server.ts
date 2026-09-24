/**
 * Run the demo on Node:
 *   FEED_URL=http://127.0.0.1:8787/feed/v1/agents.jws \
 *   ROOT_PUBLIC_JWK_FILE=/path/to/root.public.json \
 *   node examples/mcp-server-hono/src/server.ts
 */
import { readFileSync } from 'node:fs';

import { serve } from '@hono/node-server';
import { createVerifier, type RootPublicJwk } from '@agent-registry/verifier';

import { createMcpApp } from './app.ts';

const feedUrl = process.env['FEED_URL'] ?? 'http://127.0.0.1:8787/feed/v1/agents.jws';
const rootFile = process.env['ROOT_PUBLIC_JWK_FILE'];
const rootJson =
  process.env['ROOT_PUBLIC_JWK'] ??
  (rootFile === undefined ? undefined : readFileSync(rootFile, 'utf8'));
if (rootJson === undefined) {
  console.error(
    'Set ROOT_PUBLIC_JWK (JSON) or ROOT_PUBLIC_JWK_FILE (path) to the registry root public key.',
  );
  process.exit(1);
}
const port = Number(process.env['PORT'] ?? '8788');

const verifier = createVerifier({
  feedUrl,
  rootPublicJwk: JSON.parse(rootJson) as RootPublicJwk,
  onEvent: (event) => {
    console.log(JSON.stringify({ component: 'verifier', ...event }));
  },
});

serve({ fetch: createMcpApp(verifier).fetch, port, hostname: '127.0.0.1' }, (info) => {
  console.log(`Demo MCP server on http://127.0.0.1:${String(info.port)}/mcp (feed: ${feedUrl})`);
});
