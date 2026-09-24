import type { MiddlewareHandler } from 'hono';

import type { AppEnv } from '../context.ts';

/**
 * Security headers for API responses (brief §8). The API serves JSON only, so the CSP forbids
 * everything. HSTS is sent only over https (browsers ignore it on http anyway).
 */
export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  const headers = c.res.headers;
  headers.set(
    'content-security-policy',
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  );
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  headers.set('cross-origin-opener-policy', 'same-origin');
  if (!headers.has('cross-origin-resource-policy')) {
    headers.set('cross-origin-resource-policy', 'same-site');
  }
  headers.set('x-frame-options', 'DENY');
  if (new URL(c.req.url).protocol === 'https:') {
    headers.set('strict-transport-security', 'max-age=63072000; includeSubDomains; preload');
  }
  if (!headers.has('cache-control')) {
    headers.set('cache-control', 'no-store');
  }
};
