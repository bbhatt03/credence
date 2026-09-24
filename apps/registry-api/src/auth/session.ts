import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

import type { Config } from '../config.ts';
import type { AppDeps, AppEnv, AuthState } from '../context.ts';
import { hashToken, hmacHex, randomToken } from '../lib/crypto-utils.ts';
import { DAY_MS, HOUR_MS, iso, isoAfter } from '../lib/time.ts';

/** Absolute session lifetime. */
export const SESSION_TTL_MS = 7 * DAY_MS;
/** Session ends after this much inactivity. */
export const SESSION_IDLE_MS = DAY_MS;
/** Idle expiry is extended at most this often, to save D1 writes. */
const IDLE_REFRESH_MS = HOUR_MS;

/** `__Host-` prefix pins the cookie to this origin (Secure, Path=/, no Domain); needs https. */
export function sessionCookieName(config: Config): string {
  return config.secureCookies ? '__Host-ar_session' : 'ar_session';
}

/** Create a session row and return the raw token (only its hash is stored). */
export async function createSession(
  db: D1Database,
  deps: AppDeps,
  input: { userId: string; ipHash: string | null; userAgentHash: string | null },
): Promise<string> {
  const token = randomToken(deps.randomBytes);
  const now = deps.now();
  await db
    .prepare(
      'INSERT INTO sessions (id_hash, user_id, expires_at, idle_expires_at, ip_hash, user_agent_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)',
    )
    .bind(
      await hashToken(token),
      input.userId,
      isoAfter(now, SESSION_TTL_MS),
      isoAfter(now, SESSION_IDLE_MS),
      input.ipHash,
      input.userAgentHash,
      iso(now),
    )
    .run();
  return token;
}

interface SessionRow {
  readonly id_hash: string;
  readonly user_id: string;
  readonly expires_at: string;
  readonly idle_expires_at: string;
  readonly github_login: string;
  readonly role: 'builder' | 'admin';
}

/** Resolve a raw session token to the signed-in user, enforcing absolute and idle expiry. */
export async function loadSession(
  db: D1Database,
  deps: AppDeps,
  token: string,
): Promise<AuthState | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return null;
  }
  const idHash = await hashToken(token);
  const row = await db
    .prepare(
      `SELECT s.id_hash, s.user_id, s.expires_at, s.idle_expires_at, u.github_login, u.role
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?1`,
    )
    .bind(idHash)
    .first<SessionRow>();
  if (row === null) {
    return null;
  }
  const now = deps.now();
  const nowIso = iso(now);
  if (row.expires_at <= nowIso || row.idle_expires_at <= nowIso) {
    await db.prepare('DELETE FROM sessions WHERE id_hash = ?1').bind(idHash).run();
    return null;
  }
  if (Date.parse(row.idle_expires_at) - now.getTime() < SESSION_IDLE_MS - IDLE_REFRESH_MS) {
    await db
      .prepare('UPDATE sessions SET idle_expires_at = ?1 WHERE id_hash = ?2')
      .bind(isoAfter(now, SESSION_IDLE_MS), idHash)
      .run();
  }
  return {
    user: { id: row.user_id, githubLogin: row.github_login, role: row.role },
    sessionIdHash: idHash,
  };
}

/** Delete a session by its hash. */
export async function destroySession(db: D1Database, idHash: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE id_hash = ?1').bind(idHash).run();
}

/** Set the session cookie (HttpOnly, SameSite=Lax, Secure on https). */
export function setSessionCookie(c: Context<AppEnv>, token: string): void {
  const config = c.get('config');
  setCookie(c, sessionCookieName(config), token, {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: 'Lax',
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

/** Clear the session cookie. */
export function clearSessionCookie(c: Context<AppEnv>): void {
  const config = c.get('config');
  deleteCookie(c, sessionCookieName(config), { path: '/', secure: config.secureCookies });
}

/** Read the raw session token from the request cookie. */
export function readSessionCookie(c: Context<AppEnv>): string | undefined {
  return getCookie(c, sessionCookieName(c.get('config')));
}

/** CSRF token bound to the session (HMAC of the session id hash). Returned by GET /v1/me. */
export async function csrfTokenFor(sessionSecret: string, sessionIdHash: string): Promise<string> {
  return hmacHex(sessionSecret, `csrf:${sessionIdHash}`);
}

/** Delete expired sessions and OAuth states (cron). */
export async function sweepSessions(db: D1Database, now: Date): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at < ?1 OR idle_expires_at < ?1').bind(iso(now)),
    db.prepare('DELETE FROM oauth_states WHERE expires_at < ?1').bind(iso(now)),
  ]);
}
