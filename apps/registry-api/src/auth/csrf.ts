import type { MiddlewareHandler } from 'hono';

import type { AppEnv } from '../context.ts';
import { timingSafeEqual } from '../lib/crypto-utils.ts';
import { ApiError } from '../lib/problem.ts';
import { csrfTokenFor } from './session.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const CSRF_HEADER = 'x-csrf-token';

/**
 * CSRF defence for cookie-authenticated mutations (brief §8): SameSite=Lax cookies, plus an exact
 * Origin check, plus a session-bound token in a custom header (which also forces a CORS preflight
 * for cross-site callers). Runs after the session loader; requests without a session are not
 * cookie-authenticated and are left to their own authorization.
 */
export const csrfProtection: MiddlewareHandler<AppEnv> = async (c, next) => {
  const auth = c.get('auth');
  if (auth === null || SAFE_METHODS.has(c.req.method)) {
    await next();
    return;
  }
  const origin = c.req.header('origin');
  if (origin !== c.get('config').appOrigin) {
    throw new ApiError('csrf_failed', 'request origin not allowed');
  }
  const provided = c.req.header(CSRF_HEADER) ?? '';
  const expected = await csrfTokenFor(c.get('config').sessionSecret, auth.sessionIdHash);
  if (!timingSafeEqual(provided, expected)) {
    throw new ApiError('csrf_failed', 'missing or invalid CSRF token');
  }
  await next();
};
