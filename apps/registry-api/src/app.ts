import { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { createMiddleware } from 'hono/factory';

import { csrfProtection } from './auth/csrf.ts';
import { loadSession, readSessionCookie } from './auth/session.ts';
import { parseConfig, type Config } from './config.ts';
import type { AppEnv } from './context.ts';
import { createProductionDeps, type DepsFactory } from './deps.ts';
import type { Env } from './env.ts';
import { hashIp } from './lib/crypto-utils.ts';
import { idempotency } from './lib/idempotency.ts';
import { ApiError, problemResponse, type FieldIssue } from './lib/problem.ts';
import { securityHeaders } from './lib/security-headers.ts';
import { registerAdminRoutes } from './routes/admin.ts';
import { registerAgentRoutes } from './routes/agents.ts';
import { registerAuthRoutes } from './routes/auth.ts';
import { registerCompanyRoutes } from './routes/company.ts';
import { registerDevRoutes } from './routes/dev.ts';
import { registerDomainRoutes } from './routes/domains.ts';
import { registerFeedObjectRoutes } from './routes/feed-objects.ts';
import { registerOrgRoutes } from './routes/orgs.ts';
import { registerPublicRoutes } from './routes/public.ts';
import { registerRevocationRoutes } from './routes/revocations.ts';
import { publishFeed } from './services/feed.ts';

export interface CreateAppOptions {
  readonly depsFactory?: DepsFactory;
}

const configCache = new WeakMap<Env, ReturnType<typeof parseConfig>>();

function configFor(env: Env): ReturnType<typeof parseConfig> {
  let result = configCache.get(env);
  if (result === undefined) {
    result = parseConfig(env);
    configCache.set(env, result);
  }
  return result;
}

function clientIp(c: Context<AppEnv>): string | null {
  return c.req.header('cf-connecting-ip') ?? null;
}

const MAX_JSON_BODY_BYTES = 64 * 1024;

/** Build the Hono application. Side effects come from `depsFactory` so tests can inject fakes. */
export function createApp(options: CreateAppOptions = {}): OpenAPIHono<AppEnv> {
  const depsFactory = options.depsFactory ?? createProductionDeps;
  const app = new OpenAPIHono<AppEnv>({
    defaultHook: (result) => {
      if (!result.success) {
        const issues: FieldIssue[] = result.error.issues.slice(0, 20).map((issue) => ({
          path: `/${issue.path.map(String).join('/')}`,
          message: issue.message,
        }));
        throw new ApiError('validation_failed', 'request validation failed', { issues });
      }
      return undefined;
    },
  });

  app.use('*', securityHeaders);

  app.use(
    '*',
    createMiddleware<AppEnv>(async (c, next) => {
      const parsed = configFor(c.env);
      if (!parsed.ok) {
        console.log(
          JSON.stringify({ level: 'error', event: 'config.invalid', errors: parsed.error }),
        );
        throw new ApiError('misconfigured');
      }
      const config: Config = parsed.value;
      const deps = depsFactory(c.env, config);
      c.set('config', config);
      c.set('deps', deps);
      c.set('requestId', crypto.randomUUID());
      c.set('ipHash', await hashIp(config.ipHashSecret, clientIp(c)));
      c.set('auth', null);
      const token = readSessionCookie(c);
      if (token !== undefined) {
        c.set('auth', await loadSession(c.env.DB, deps, token));
      }
      await next();
    }),
  );

  // Bodies must be JSON; checked before anything reads them.
  app.use('/v1/*', async (c, next) => {
    if (c.req.method === 'POST' || c.req.method === 'PATCH' || c.req.method === 'PUT') {
      const hasBody =
        Number(c.req.header('content-length') ?? '0') > 0 ||
        c.req.header('transfer-encoding') !== undefined;
      const type = c.req.header('content-type') ?? '';
      if (hasBody && !type.toLowerCase().startsWith('application/json')) {
        throw new ApiError('unsupported_media_type', 'request bodies must be application/json');
      }
    }
    await next();
  });
  // Size limit enforced on the bytes actually read, so chunked bodies without Content-Length
  // cannot bypass it.
  app.use(
    '/v1/*',
    bodyLimit({
      maxSize: MAX_JSON_BODY_BYTES,
      onError: () => problemResponse(new ApiError('payload_too_large')),
    }),
  );

  app.use('/v1/*', csrfProtection);

  // After any successful mutation, publish the feed if the change made it dirty. Runs after the
  // response via waitUntil in production; inline where no execution context exists (tests).
  app.use(
    '/v1/*',
    createMiddleware<AppEnv>(async (c, next) => {
      await next();
      if (c.req.method === 'GET' || c.res.status >= 400) {
        return;
      }
      const deps = c.get('deps');
      const task = publishFeed(c.env, c.get('config'), deps).then(
        () => undefined,
        (error: unknown) => {
          deps.logger.log('error', 'feed.publish_failed', { error });
        },
      );
      let waitUntil: ((promise: Promise<unknown>) => void) | undefined;
      try {
        const executionCtx = c.executionCtx;
        waitUntil = (promise) => {
          executionCtx.waitUntil(promise);
        };
      } catch {
        waitUntil = undefined; // no execution context (e.g. app.request in tests)
      }
      if (waitUntil === undefined) {
        await task;
      } else {
        waitUntil(task);
      }
    }),
  );
  for (const path of [
    '/v1/orgs/:orgId/agents',
    '/v1/orgs/:orgId/domain-verifications/:id/check',
    '/v1/orgs/:orgId/company-verifications',
    '/v1/abuse-reports',
    '/v1/agents/:agentId/recheck',
  ]) {
    app.use(path, idempotency);
  }

  registerAuthRoutes(app);
  registerDevRoutes(app);
  registerOrgRoutes(app);
  registerDomainRoutes(app);
  registerAgentRoutes(app);
  registerCompanyRoutes(app);
  registerRevocationRoutes(app);
  registerAdminRoutes(app);
  registerPublicRoutes(app);
  registerFeedObjectRoutes(app);

  app.openAPIRegistry.registerComponent('securitySchemes', 'session', {
    type: 'apiKey',
    in: 'cookie',
    name: '__Host-ar_session',
    description:
      'Session cookie from GitHub login. Mutations also need the X-CSRF-Token header from GET /v1/me.',
  });
  app.doc31('/v1/openapi.json', {
    openapi: '3.1.0',
    info: {
      title: 'Agent Registry API',
      version: '0.1.0',
      description:
        'Registry of verified companies behind AI agents (MCP clients). Errors use RFC 9457 problem+json.',
      license: { name: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0' },
    },
  });

  app.notFound(() => problemResponse(new ApiError('not_found')));

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      return problemResponse(error);
    }
    // Framework-raised client errors (e.g. malformed JSON from the validator) are the client's fault.
    if (error instanceof HTTPException && error.status >= 400 && error.status < 500) {
      return problemResponse(
        new ApiError(
          error.status === 413 ? 'payload_too_large' : 'bad_request',
          error.status === 413 ? undefined : 'malformed request body',
        ),
      );
    }
    const deps = c.get('deps') as AppEnv['Variables']['deps'] | undefined;
    const entry = { requestId: c.get('requestId'), path: c.req.path, error };
    if (deps === undefined) {
      console.log(JSON.stringify({ level: 'error', event: 'request.unhandled', path: c.req.path }));
    } else {
      deps.logger.log('error', 'request.unhandled', entry);
    }
    return problemResponse(new ApiError('internal'));
  });

  return app;
}
