/**
 * Hono adapter.
 *
 * @example
 * app.use('/mcp/*', agentVerification({ verifier, clientId: (c) => c.get('clientId'), policy: requireLevel('L1') }));
 * app.get('/mcp/tools', (c) => c.json({ verifiedAs: c.get('agentVerification') }));
 */
import type { CheckResult, Verifier } from '@agent-registry/verifier';
import type { Context, Env, MiddlewareHandler } from 'hono';

import { allowAll, deniedProblem, NO_CLIENT_ID, type Policy } from './policies.ts';

/** Context variables set by the middleware. Merge into your app's `Variables`. */
export interface AgentVerificationVariables {
  agentVerification: CheckResult;
}

export interface HonoAgentVerificationOptions<E extends Env> {
  readonly verifier: Verifier;
  /**
   * Where the client's `client_id` (CIMD URL) comes from. In production take it from the validated
   * access token or authorization request, never from an unauthenticated header.
   * Default: the `client_id` query parameter (authorization-endpoint style).
   */
  readonly clientId?: (c: Context<E>) => string | undefined | Promise<string | undefined>;
  /** Default: allow all (observe only). */
  readonly policy?: Policy<Context<E>>;
  /** Custom denial response. Default: 403 problem+json. */
  readonly onDenied?: (c: Context<E>, result: CheckResult) => Response | Promise<Response>;
}

function scheduleRefresh<E extends Env>(c: Context<E>, verifier: Verifier): void {
  try {
    c.executionCtx.waitUntil(verifier.refreshIfStale());
  } catch {
    // Not on Workers (no execution context): background refresh runs on the event loop.
    void verifier.refreshIfStale();
  }
}

/** Verify the calling agent, attach the result as `c.get('agentVerification')`, apply the policy. */
export function agentVerification<E extends Env & { Variables: AgentVerificationVariables }>(
  options: HonoAgentVerificationOptions<E>,
): MiddlewareHandler<E> {
  const policy = options.policy ?? allowAll;
  return async (c, next) => {
    const clientId =
      options.clientId === undefined ? c.req.query('client_id') : await options.clientId(c);
    const result =
      clientId === undefined || clientId === ''
        ? NO_CLIENT_ID
        : await options.verifier.check({ clientIdUrl: clientId });
    scheduleRefresh(c, options.verifier);
    c.set('agentVerification', result);
    if (!(await policy(result, c))) {
      if (options.onDenied !== undefined) {
        c.res = await options.onDenied(c, result);
        return;
      }
      c.res = new Response(JSON.stringify(deniedProblem(result)), {
        status: 403,
        headers: { 'content-type': 'application/problem+json', 'cache-control': 'no-store' },
      });
      return;
    }
    await next();
  };
}
