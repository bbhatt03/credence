/**
 * Development-only endpoints (ADR-0009). Each handler first checks its config flag and answers 404
 * when disabled; config refuses to enable the flags outside development/test.
 */
import { sha256Hex } from '@agent-registry/crypto';
import { createRoute, z, type OpenAPIHono } from '@hono/zod-openapi';

import { requireUser } from '../auth/guards.ts';
import type { AppEnv } from '../context.ts';
import { ApiError } from '../lib/problem.ts';
import { enforceRateLimit, RATE_LIMITS } from '../lib/rate-limit.ts';
import { isSimulatedHost, putSimulatedHttp, putSimulatedTxt } from '../net/simulated.ts';
import { completeLogin, upsertUser } from './auth.ts';
import { errorResponses, jsonBody, jsonContent, OkSchema } from './schemas.ts';

const DevLoginBody = z.object({
  github_login: z.string().regex(/^[A-Za-z0-9-]{1,39}$/),
  admin: z.boolean().optional(),
});

const SimTxtBody = z.object({
  name: z.string().max(253),
  values: z.array(z.string().max(512)).max(10),
});
const SimHttpBody = z.object({
  url: z.string().max(2048),
  body: z.string().max(16_384),
  content_type: z.string().max(100).default('application/json'),
});

export function registerDevRoutes(app: OpenAPIHono<AppEnv>): void {
  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/dev/login',
      tags: ['dev'],
      description:
        'Development only: sign in as a synthetic GitHub user. 404 unless DEV_LOGIN_ENABLED in development.',
      request: { body: jsonBody(DevLoginBody) },
      responses: { 200: jsonContent(OkSchema, 'Signed in'), ...errorResponses(404, 422, 429) },
    }),
    async (c) => {
      const config = c.get('config');
      if (!config.devLogin) {
        throw new ApiError('not_found');
      }
      const deps = c.get('deps');
      await enforceRateLimit(
        c.env.DB,
        RATE_LIMITS.devLogin,
        c.get('ipHash') ?? 'unknown',
        deps.now(),
      );
      const body = c.req.valid('json');
      // Synthetic negative GitHub ids can never collide with real accounts.
      const syntheticId = -Number.parseInt(
        (await sha256Hex(body.github_login.toLowerCase())).slice(0, 12),
        16,
      );
      const admins = new Set(config.adminGithubLogins);
      if (body.admin === true) {
        admins.add(body.github_login.toLowerCase());
      }
      const user = await upsertUser(
        c.env.DB,
        deps,
        { id: syntheticId, login: body.github_login, email: null },
        admins,
      );
      await completeLogin(c, user.id, 'dev');
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/dev/simulated-network/txt',
      tags: ['dev'],
      description: 'Development only: publish TXT records for a simulated *.example / *.test name.',
      request: { body: jsonBody(SimTxtBody) },
      responses: { 200: jsonContent(OkSchema, 'Stored'), ...errorResponses(401, 404, 422) },
    }),
    async (c) => {
      if (!c.get('config').devSimulatedNetwork) {
        throw new ApiError('not_found');
      }
      requireUser(c);
      const body = c.req.valid('json');
      // TXT owner names may contain underscore labels (e.g. _agent-registry-challenge.acme.example).
      if (!/^[A-Za-z0-9_.-]+$/.test(body.name) || !isSimulatedHost(body.name)) {
        throw new ApiError('validation_failed', 'name must be under .example or .test');
      }
      await putSimulatedTxt(c.env.FEED_BUCKET, body.name.toLowerCase(), body.values);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/dev/simulated-network/http',
      tags: ['dev'],
      description:
        'Development only: serve a document at a simulated https://*.example / *.test URL.',
      request: { body: jsonBody(SimHttpBody) },
      responses: { 200: jsonContent(OkSchema, 'Stored'), ...errorResponses(401, 404, 422) },
    }),
    async (c) => {
      if (!c.get('config').devSimulatedNetwork) {
        throw new ApiError('not_found');
      }
      requireUser(c);
      const body = c.req.valid('json');
      let host: string;
      try {
        const url = new URL(body.url);
        if (url.protocol !== 'https:') {
          throw new Error('not https');
        }
        host = url.hostname;
      } catch {
        throw new ApiError('validation_failed', 'url must be an https URL');
      }
      if (!isSimulatedHost(host)) {
        throw new ApiError('validation_failed', 'url host must be under .example or .test');
      }
      await putSimulatedHttp(c.env.FEED_BUCKET, body.url, body.body, body.content_type);
      return c.json({ ok: true as const }, 200);
    },
  );
}
