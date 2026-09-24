/**
 * Express (and Express-compatible) adapter. Typed structurally so this package does not depend on
 * `@types/express`.
 *
 * @example
 * app.use('/mcp', agentVerification({ verifier, clientId: (req) => req.auth?.clientId, policy: requireVerified }));
 * app.post('/mcp', (req, res) => res.json({ verifiedAs: req.agentVerification }));
 */
import type { CheckResult, Verifier } from '@agent-registry/verifier';

import { allowAll, deniedProblem, NO_CLIENT_ID, type Policy } from './policies.ts';

/** The parts of an Express request this adapter uses. */
export interface RequestLike {
  query?: unknown;
  agentVerification?: CheckResult;
}

/** The parts of an Express response this adapter uses. */
export interface ResponseLike {
  status(code: number): ResponseLike;
  setHeader(name: string, value: string): unknown;
  end(body?: string): unknown;
}

export type NextLike = (error?: unknown) => void;

export interface ExpressAgentVerificationOptions<Req extends RequestLike> {
  readonly verifier: Verifier;
  /** Default: `req.query.client_id` when it is a string. Prefer the client id from a validated token. */
  readonly clientId?: (req: Req) => string | undefined | Promise<string | undefined>;
  /** Default: allow all (observe only). */
  readonly policy?: Policy<Req>;
  readonly onDenied?: (req: Req, res: ResponseLike, result: CheckResult) => void;
}

function defaultClientId(req: RequestLike): string | undefined {
  const query = req.query;
  if (typeof query !== 'object' || query === null) {
    return undefined;
  }
  const value = (query as Record<string, unknown>)['client_id'];
  return typeof value === 'string' ? value : undefined;
}

/** Verify the calling agent, attach `req.agentVerification`, apply the policy. */
export function agentVerification<Req extends RequestLike>(
  options: ExpressAgentVerificationOptions<Req>,
): (req: Req, res: ResponseLike, next: NextLike) => void {
  const policy = options.policy ?? allowAll;
  const getClientId = options.clientId ?? defaultClientId;
  return (req, res, next) => {
    const run = async (): Promise<void> => {
      const clientId = await getClientId(req);
      const result =
        clientId === undefined || clientId === ''
          ? NO_CLIENT_ID
          : await options.verifier.check({ clientIdUrl: clientId });
      req.agentVerification = result;
      void options.verifier.refreshIfStale();
      if (await policy(result, req)) {
        next();
        return;
      }
      if (options.onDenied !== undefined) {
        options.onDenied(req, res, result);
        return;
      }
      res.status(403);
      res.setHeader('content-type', 'application/problem+json');
      res.setHeader('cache-control', 'no-store');
      res.end(JSON.stringify(deniedProblem(result)));
    };
    // Errors come only from caller-supplied clientId/policy callbacks; hand them to Express.
    run().catch(next);
  };
}
