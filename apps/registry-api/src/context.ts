import type { Config } from './config.ts';
import type { Env } from './env.ts';
import type { Logger } from './lib/logger.ts';
import type { DnsResolver } from './net/dns.ts';
import type { SafeFetcher } from './net/safe-fetch.ts';

/** Injected side effects. Production wiring lives in `deps.ts`; tests substitute fakes. */
export interface AppDeps {
  readonly now: () => Date;
  readonly randomBytes: (length: number) => Uint8Array;
  /** Plain fetch for trusted endpoints (GitHub, DoH, Cloudflare Access certs). */
  readonly fetch: typeof fetch;
  /** DNS for builder-controlled names. */
  readonly resolver: DnsResolver;
  /** SSRF-safe fetch for builder-controlled URLs. */
  readonly safeFetch: SafeFetcher;
  readonly logger: Logger;
}

/** The signed-in principal for a request. */
export interface AuthUser {
  readonly id: string;
  readonly githubLogin: string;
  readonly role: 'builder' | 'admin';
}

export interface AuthState {
  readonly user: AuthUser;
  readonly sessionIdHash: string;
}

export interface AppVariables {
  config: Config;
  deps: AppDeps;
  requestId: string;
  ipHash: string | null;
  auth: AuthState | null;
}

export interface AppEnv {
  Bindings: Env;
  Variables: AppVariables;
}
