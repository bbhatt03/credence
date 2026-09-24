import type { Config } from './config.ts';
import type { AppDeps } from './context.ts';
import type { Env } from './env.ts';
import { createConsoleLogger } from './lib/logger.ts';
import { createDohResolver } from './net/dns.ts';
import { createSafeFetcher } from './net/safe-fetch.ts';
import { simulatedFetcher, simulatedResolver } from './net/simulated.ts';

/** Production wiring of side effects. */
export function createProductionDeps(env: Env, config: Config): AppDeps {
  const now = (): Date => new Date();
  const boundFetch: typeof fetch = (input, init) => fetch(input, init);
  let resolver = createDohResolver({ url: config.dohUrl, fetch: boundFetch });
  let safeFetch = createSafeFetcher({ fetch: boundFetch, resolver });
  if (config.devSimulatedNetwork) {
    resolver = simulatedResolver(env.FEED_BUCKET, resolver);
    safeFetch = simulatedFetcher(env.FEED_BUCKET, safeFetch);
  }
  return {
    now,
    randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
    fetch: boundFetch,
    resolver,
    safeFetch,
    logger: createConsoleLogger(now),
  };
}

export type DepsFactory = (env: Env, config: Config) => AppDeps;
