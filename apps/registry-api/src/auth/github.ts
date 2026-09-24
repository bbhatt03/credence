/**
 * GitHub OAuth (authorization code + state + PKCE S256; PKCE supported by GitHub since 2025-07-14).
 */
import { base64urlEncode, sha256, utf8Encode } from '@agent-registry/crypto';

import type { Config } from '../config.ts';
import { ApiError } from '../lib/problem.ts';

export const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
export const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
export const GITHUB_USER_URL = 'https://api.github.com/user';
const UA = 'agent-registry';

/** The OAuth redirect URI; must exactly match the one registered on the GitHub OAuth app. */
export function githubRedirectUri(config: Config): string {
  return `${config.appOrigin}/v1/auth/github/callback`;
}

/** PKCE S256 challenge for a verifier (RFC 7636 §4.2). */
export async function pkceChallenge(verifier: string): Promise<string> {
  return base64urlEncode(await sha256(utf8Encode(verifier)));
}

/** Build the authorization URL. */
export function authorizeUrl(config: Config, state: string, challenge: string): string {
  if (config.github === null) {
    throw new ApiError('misconfigured', 'GitHub login is not configured');
  }
  const params = new URLSearchParams({
    client_id: config.github.clientId,
    redirect_uri: githubRedirectUri(config),
    scope: 'read:user',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    allow_signup: 'true',
  });
  return `${GITHUB_AUTHORIZE_URL}?${params.toString()}`;
}

/** Profile fields we keep (brief §6: id, login, optional email). */
export interface GithubProfile {
  readonly id: number;
  readonly login: string;
  readonly email: string | null;
}

/** Exchange the code (with PKCE verifier) and fetch the user's profile. The access token is discarded. */
export async function exchangeCodeForProfile(
  config: Config,
  fetchImpl: typeof fetch,
  code: string,
  codeVerifier: string,
): Promise<GithubProfile> {
  if (config.github === null) {
    throw new ApiError('misconfigured', 'GitHub login is not configured');
  }
  const tokenResponse = await fetchImpl(GITHUB_TOKEN_URL, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': UA },
    body: JSON.stringify({
      client_id: config.github.clientId,
      client_secret: config.github.clientSecret,
      code,
      redirect_uri: githubRedirectUri(config),
      code_verifier: codeVerifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const tokenBody: unknown = await tokenResponse.json().catch(() => null);
  const accessToken = (tokenBody as { access_token?: unknown } | null)?.access_token;
  if (!tokenResponse.ok || typeof accessToken !== 'string') {
    throw new ApiError('upstream_failed', 'GitHub rejected the authorization code');
  }
  const userResponse = await fetchImpl(GITHUB_USER_URL, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${accessToken}`,
      'user-agent': UA,
    },
    signal: AbortSignal.timeout(10_000),
  });
  const user: unknown = await userResponse.json().catch(() => null);
  const { id, login, email } = (user ?? {}) as { id?: unknown; login?: unknown; email?: unknown };
  if (
    !userResponse.ok ||
    typeof id !== 'number' ||
    typeof login !== 'string' ||
    !/^[A-Za-z0-9-]{1,39}$/.test(login)
  ) {
    throw new ApiError('upstream_failed', 'GitHub returned an unexpected profile');
  }
  return { id, login, email: typeof email === 'string' && email.length <= 254 ? email : null };
}
