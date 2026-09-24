import { createRemoteJWKSet, customFetch, jwtVerify, type JWTVerifyGetKey } from 'jose';

import type { Config } from '../config.ts';

const jwksCache = new Map<string, JWTVerifyGetKey>();

/**
 * Verify the Cloudflare Access JWT (`Cf-Access-Jwt-Assertion`) for admin routes: signature against
 * the team's published keys, issuer and audience. Returns the authenticated email, or null.
 */
export async function verifyAccessJwt(
  config: Config,
  token: string | undefined,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  if (config.access === null || token === undefined || token === '') {
    return null;
  }
  const issuer = `https://${config.access.teamDomain}`;
  let jwks = jwksCache.get(issuer);
  if (jwks === undefined) {
    jwks = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`), {
      [customFetch]: fetchImpl,
    });
    jwksCache.set(issuer, jwks);
  }
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer,
      audience: config.access.aud,
      algorithms: ['RS256'],
    });
    return typeof payload['email'] === 'string' ? payload['email'] : null;
  } catch {
    return null;
  }
}
