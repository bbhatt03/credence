/**
 * Worker bindings. Vars and secrets are all optional strings here and validated by `parseConfig`,
 * so a misconfigured deployment fails closed at startup instead of misbehaving at runtime.
 */
export interface Env {
  readonly DB: D1Database;
  readonly FEED_BUCKET: R2Bucket;

  readonly ENVIRONMENT?: string;
  readonly APP_ORIGIN?: string;
  readonly FEED_LIFETIME_SECONDS?: string;
  /** Comma-separated numeric GitHub user ids (immutable; logins can be re-registered by others). */
  readonly ADMIN_GITHUB_IDS?: string;
  /** Removed: rejected at startup so old configurations fail loudly. */
  readonly ADMIN_GITHUB_LOGINS?: string;
  readonly DEV_LOGIN_ENABLED?: string;
  readonly DEV_SIMULATED_NETWORK?: string;
  readonly DOH_URL?: string;
  readonly ROOT_PUBLIC_JWK?: string;
  readonly ACCESS_TEAM_DOMAIN?: string;
  readonly ACCESS_AUD?: string;
  readonly GITHUB_CLIENT_ID?: string;

  // Secrets (wrangler secret put …; locally in .dev.vars).
  readonly GITHUB_CLIENT_SECRET?: string;
  readonly SESSION_SECRET?: string;
  readonly IP_HASH_SECRET?: string;
  readonly FEED_SIGNING_KEY?: string;
  readonly FEED_KEY_CERTIFICATION?: string;
  readonly FEED_SIGNING_KEY_NEXT?: string;
  readonly FEED_KEY_CERTIFICATION_NEXT?: string;
  readonly KEY_REVOCATIONS?: string;
}
