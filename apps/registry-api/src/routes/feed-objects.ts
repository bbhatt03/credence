/**
 * Public, cacheable feed objects (SPEC §5.1), served from R2 by the Worker. In production the same
 * R2 keys can also be served directly from an R2 custom domain; the bytes are identical (ADR-0009).
 */
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';

import type { AppEnv } from '../context.ts';
import { ApiError } from '../lib/problem.ts';
import { OBJECT_KEYS } from '../services/feed.ts';

const OBJECTS: readonly {
  readonly path: string;
  readonly key: string;
  readonly cacheControl: string;
}[] = [
  {
    path: '/feed/v1/agents.jws',
    key: OBJECT_KEYS.feedJws,
    cacheControl: 'public, max-age=60, stale-if-error=86400',
  },
  { path: '/feed/v1/agents.json', key: OBJECT_KEYS.feedJson, cacheControl: 'public, max-age=60' },
  { path: '/feed/v1/status.json', key: OBJECT_KEYS.status, cacheControl: 'public, max-age=30' },
  { path: '/.well-known/jwks.json', key: OBJECT_KEYS.jwks, cacheControl: 'public, max-age=300' },
  {
    path: '/log/v1/checkpoints/latest.jws',
    key: OBJECT_KEYS.checkpointLatest,
    cacheControl: 'public, max-age=60',
  },
];

async function serveObject(
  c: Context<AppEnv>,
  key: string,
  cacheControl: string,
): Promise<Response> {
  const object = await c.env.FEED_BUCKET.get(key, { onlyIf: c.req.raw.headers });
  if (object === null) {
    throw new ApiError('not_found', 'not published yet');
  }
  const headers = new Headers({
    etag: object.httpEtag,
    'cache-control': cacheControl,
    'access-control-allow-origin': '*',
    'cross-origin-resource-policy': 'cross-origin',
    'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream',
  });
  if (!('body' in object)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(object.body, { status: 200, headers });
}

export function registerFeedObjectRoutes(app: OpenAPIHono<AppEnv>): void {
  for (const { path, key, cacheControl } of OBJECTS) {
    app.get(path, (c) => serveObject(c, key, cacheControl));
  }
  app.get('/log/v1/checkpoints/:file{[0-9]{1,15}\\.jws}', (c) => {
    const file = c.req.param('file');
    return serveObject(
      c,
      `${OBJECT_KEYS.checkpointPrefix}${file}`,
      'public, max-age=31536000, immutable',
    );
  });
}
