import { createRoute, z, type OpenAPIHono } from '@hono/zod-openapi';
import { createId } from '@agent-registry/spec';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

import {
  authorizeUrl,
  exchangeCodeForProfile,
  pkceChallenge,
  type GithubProfile,
} from '../auth/github.ts';
import { requireUser } from '../auth/guards.ts';
import {
  clearSessionCookie,
  createSession,
  csrfTokenFor,
  destroySession,
  setSessionCookie,
} from '../auth/session.ts';
import type { AppDeps, AppEnv } from '../context.ts';
import { toOrgDto, type OrgRow } from '../db/rows.ts';
import { hashToken, hmacHex, randomToken, timingSafeEqual } from '../lib/crypto-utils.ts';
import { ApiError } from '../lib/problem.ts';
import { enforceRateLimit, RATE_LIMITS } from '../lib/rate-limit.ts';
import { iso, isoAfter, MINUTE_MS } from '../lib/time.ts';
import { auditStatement } from '../services/audit.ts';
import { errorResponses, jsonContent, OkSchema, OrganizationSchema } from './schemas.ts';

const OAUTH_COOKIE = 'ar_oauth_state';
const OAUTH_TTL_MS = 10 * MINUTE_MS;

/** Only same-origin relative paths are allowed after login (prevents open redirects). */
export function safeReturnTo(value: string | undefined): string {
  if (
    value === undefined ||
    !/^\/(?![/\\])[A-Za-z0-9/_\-?=&.%]*$/.test(value) ||
    value.length > 200
  ) {
    return '/dashboard';
  }
  return value;
}

/**
 * Create or update the user row for a GitHub profile. `isAdmin` comes from configuration at every
 * login (numeric GitHub ids), so removing an id demotes the user at their next sign-in. Role changes
 * are audited.
 */
export async function upsertUser(
  db: D1Database,
  deps: AppDeps,
  profile: GithubProfile,
  isAdmin: boolean,
): Promise<{ id: string; role: 'builder' | 'admin' }> {
  const now = iso(deps.now());
  const role = isAdmin ? 'admin' : 'builder';
  const existing = await db
    .prepare('SELECT id, role FROM users WHERE github_id = ?1')
    .bind(profile.id)
    .first<{ id: string; role: 'builder' | 'admin' }>();
  if (existing !== null) {
    await db.batch([
      db
        .prepare(
          'UPDATE users SET github_login = ?1, email = ?2, role = ?3, updated_at = ?4 WHERE id = ?5',
        )
        .bind(profile.login, profile.email, role, now, existing.id),
      ...(existing.role === role
        ? []
        : [
            auditStatement(db, deps, {
              actorId: null,
              action: 'user.role_change',
              target: existing.id,
              metadata: { from: existing.role, to: role },
              ipHash: null,
            }),
          ]),
    ]);
    return { id: existing.id, role };
  }
  const id = createId('usr', { nowMs: () => deps.now().getTime(), randomBytes: deps.randomBytes });
  await db
    .prepare(
      'INSERT INTO users (id, github_id, github_login, email, role, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)',
    )
    .bind(id, profile.id, profile.login, profile.email, role, now)
    .run();
  return { id, role };
}

/** Finish a login: new session (fixation-safe), cookie, audit. */
export async function completeLogin(
  c: Context<AppEnv>,
  userId: string,
  method: string,
): Promise<void> {
  const deps = c.get('deps');
  const config = c.get('config');
  const ua = c.req.header('user-agent');
  const token = await createSession(c.env.DB, deps, {
    userId,
    ipHash: c.get('ipHash'),
    userAgentHash:
      ua === undefined ? null : (await hmacHex(config.ipHashSecret, `ua:${ua}`)).slice(0, 32),
  });
  setSessionCookie(c, token);
  await auditStatement(c.env.DB, deps, {
    actorId: userId,
    action: 'auth.login',
    target: userId,
    metadata: { method },
    ipHash: c.get('ipHash'),
  }).run();
}

const MeSchema = z
  .object({
    user: z.object({
      id: z.string(),
      github_login: z.string(),
      role: z.enum(['builder', 'admin']),
    }),
    csrf_token: z.string(),
    organizations: z.array(OrganizationSchema),
  })
  .openapi('Me');

export function registerAuthRoutes(app: OpenAPIHono<AppEnv>): void {
  app.get('/v1/auth/github/start', async (c) => {
    const config = c.get('config');
    const deps = c.get('deps');
    await enforceRateLimit(
      c.env.DB,
      RATE_LIMITS.authStart,
      c.get('ipHash') ?? 'unknown',
      deps.now(),
    );
    const state = randomToken(deps.randomBytes);
    const verifier = randomToken(deps.randomBytes);
    const url = authorizeUrl(config, state, await pkceChallenge(verifier));
    const now = deps.now();
    await c.env.DB.prepare(
      'INSERT INTO oauth_states (state_hash, code_verifier, return_to, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5)',
    )
      .bind(
        await hashToken(state),
        verifier,
        safeReturnTo(c.req.query('return_to')),
        isoAfter(now, OAUTH_TTL_MS),
        iso(now),
      )
      .run();
    // Binds the flow to this browser: a callback carrying someone else's state is rejected.
    setCookie(c, OAUTH_COOKIE, state, {
      httpOnly: true,
      secure: config.secureCookies,
      sameSite: 'Lax',
      path: '/v1/auth/github',
      maxAge: OAUTH_TTL_MS / 1000,
    });
    return c.redirect(url, 302);
  });

  app.get('/v1/auth/github/callback', async (c) => {
    const config = c.get('config');
    const deps = c.get('deps');
    const fail = (code: string) => c.redirect(`${config.appOrigin}/login?error=${code}`, 302);
    await enforceRateLimit(
      c.env.DB,
      RATE_LIMITS.authCallback,
      c.get('ipHash') ?? 'unknown',
      deps.now(),
    );
    const state = c.req.query('state') ?? '';
    const code = c.req.query('code') ?? '';
    const cookieState = getCookie(c, OAUTH_COOKIE) ?? '';
    deleteCookie(c, OAUTH_COOKIE, { path: '/v1/auth/github', secure: config.secureCookies });
    if (state === '' || code === '' || code.length > 512 || !timingSafeEqual(state, cookieState)) {
      return fail('state_mismatch');
    }
    const stateHash = await hashToken(state);
    const row = await c.env.DB.prepare(
      'DELETE FROM oauth_states WHERE state_hash = ?1 RETURNING code_verifier, return_to, expires_at',
    )
      .bind(stateHash)
      .first<{ code_verifier: string; return_to: string; expires_at: string }>();
    if (row === null || row.expires_at <= iso(deps.now())) {
      return fail('state_expired');
    }
    let profile: GithubProfile;
    try {
      profile = await exchangeCodeForProfile(config, deps.fetch, code, row.code_verifier);
    } catch (error) {
      deps.logger.log('warn', 'auth.github_exchange_failed', { error });
      return fail('github_failed');
    }
    const user = await upsertUser(c.env.DB, deps, profile, config.adminGithubIds.has(profile.id));
    await completeLogin(c, user.id, 'github');
    return c.redirect(`${config.appOrigin}${row.return_to}`, 302);
  });

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/auth/logout',
      tags: ['auth'],
      security: [{ session: [] }],
      responses: { 200: jsonContent(OkSchema, 'Logged out'), ...errorResponses(401, 403) },
    }),
    async (c) => {
      const auth = c.get('auth');
      if (auth === null) {
        throw new ApiError('unauthenticated');
      }
      await destroySession(c.env.DB, auth.sessionIdHash);
      clearSessionCookie(c);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/me',
      tags: ['auth'],
      security: [{ session: [] }],
      responses: { 200: jsonContent(MeSchema, 'The signed-in user'), ...errorResponses(401) },
    }),
    async (c) => {
      const user = requireUser(c);
      const auth = c.get('auth');
      const { results } = await c.env.DB.prepare(
        `SELECT o.*, m.role AS member_role FROM organizations o JOIN org_members m ON m.org_id = o.id
         WHERE m.user_id = ?1 ORDER BY o.created_at`,
      )
        .bind(user.id)
        .all<OrgRow & { member_role: 'owner' | 'member' }>();
      return c.json(
        {
          user: { id: user.id, github_login: user.githubLogin, role: user.role },
          csrf_token: await csrfTokenFor(c.get('config').sessionSecret, auth?.sessionIdHash ?? ''),
          organizations: results.map((row) => toOrgDto(row, row.member_role)),
        },
        200,
      );
    },
  );
}
