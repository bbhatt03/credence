import type { Context } from 'hono';

import type { AppEnv, AuthUser } from '../context.ts';
import { ApiError } from '../lib/problem.ts';
import { verifyAccessJwt } from './access.ts';

/** Require a signed-in user. */
export function requireUser(c: Context<AppEnv>): AuthUser {
  const auth = c.get('auth');
  if (auth === null) {
    throw new ApiError('unauthenticated');
  }
  return auth.user;
}

/**
 * Require an admin: app-level role AND (outside development/test) a valid Cloudflare Access JWT.
 * Defence in depth — a stolen GitHub session alone cannot reach admin routes in production.
 */
export async function requireAdmin(c: Context<AppEnv>): Promise<AuthUser> {
  const user = requireUser(c);
  if (user.role !== 'admin') {
    throw new ApiError('forbidden', 'admin role required');
  }
  const config = c.get('config');
  if (config.environment === 'development' || config.environment === 'test') {
    return user;
  }
  const email = await verifyAccessJwt(
    config,
    c.req.header('cf-access-jwt-assertion'),
    c.get('deps').fetch,
  );
  if (email === null) {
    throw new ApiError('forbidden', 'admin access requires Cloudflare Access');
  }
  return user;
}

export type OrgRole = 'owner' | 'member';

/**
 * Require membership of an organization with at least `minRole`. Non-members get 404 (not 403) so
 * organization ids cannot be probed.
 */
export async function requireOrgRole(
  c: Context<AppEnv>,
  orgId: string,
  minRole: OrgRole,
): Promise<{ user: AuthUser; role: OrgRole }> {
  const user = requireUser(c);
  const row = await c.env.DB.prepare(
    'SELECT role FROM org_members WHERE org_id = ?1 AND user_id = ?2',
  )
    .bind(orgId, user.id)
    .first<{ role: OrgRole }>();
  if (row === null) {
    throw new ApiError('not_found', 'organization not found');
  }
  if (minRole === 'owner' && row.role !== 'owner') {
    throw new ApiError('forbidden', 'organization owner role required');
  }
  return { user, role: row.role };
}
