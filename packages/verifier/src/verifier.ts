import {
  FEED_PATHS,
  JWS_TYP,
  normalizeLookupUrl,
  type FeedAgent,
  type FeedJwks,
  type FeedPayload,
} from '@agent-registry/spec';

import { FetchFailure, getText } from './http.ts';
import { buildIndex, type FeedIndex } from './lookup.ts';
import type {
  CheckInput,
  CheckReason,
  CheckResult,
  Verifier,
  VerifierEvent,
  VerifierOptions,
  VerifierState,
} from './types.ts';
import {
  decodeHeader,
  InvalidFeed,
  parseJwksText,
  pinRoot,
  revokedKids,
  verifyFeedJws,
  type PinnedRoot,
} from './verify.ts';

const DEFAULTS = {
  cacheTtlMs: 60_000,
  maxStaleMs: 24 * 60 * 60 * 1000,
  expiryGraceMs: 60 * 60 * 1000,
  clockSkewMs: 5 * 60 * 1000,
  maxFeedBytes: 16 * 1024 * 1024,
  requestTimeoutMs: 5000,
  initialLoadTimeoutMs: 5000,
} as const;
const JWKS_MAX_BYTES = 256 * 1024;
const JWKS_TTL_MS = 5 * 60 * 1000;
const MAX_BACKOFF_MS = 60_000;

interface LoadedFeed {
  readonly jws: string;
  readonly payload: FeedPayload;
  readonly index: FeedIndex;
  readonly etag: string | null;
}

interface CachedJwks {
  readonly jwks: FeedJwks;
  readonly etag: string | null;
  readonly fetchedAt: number;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** https everywhere; plain http only for loopback (local development against `wrangler dev`). */
function transportUrl(raw: string): string {
  const url = new URL(raw);
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))
  ) {
    throw new TypeError('feed and JWKS URLs must use https (http is allowed only for localhost)');
  }
  return url.href;
}

function resultFor(agent: FeedAgent, serial: number): CheckResult {
  const common = {
    level: agent.level,
    status: agent.status,
    org: {
      displayName: agent.org.display_name,
      domain: agent.org.domain,
      country: agent.org.country,
    },
    agentId: agent.agent_id,
    feedSerial: serial,
  };
  switch (agent.status) {
    case 'active':
      return { verified: true, reason: 'ok', ...common };
    case 'suspended':
      return { verified: false, reason: 'suspended', ...common };
    case 'revoked':
      return { verified: false, reason: 'revoked', ...common };
  }
}

/**
 * Create a verifier. Never throws — not even for bad options: a misconfigured verifier answers
 * `feed_invalid` for every check, so it can never block your traffic.
 *
 * @example
 * const verifier = createVerifier({ feedUrl: 'https://feed.example/feed/v1/agents.jws', rootPublicJwk });
 * const result = await verifier.check({ clientIdUrl: 'https://ai.acme.com/oauth/client.json' });
 * if (result.verified && result.level === 'L1') { ... }
 */
export function createVerifier(options: VerifierOptions): Verifier {
  const fetchImpl: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));
  const now = options.now ?? (() => Date.now());
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULTS.cacheTtlMs;
  const maxStaleMs = options.maxStaleMs ?? DEFAULTS.maxStaleMs;
  const expiryGraceMs = options.expiryGraceMs ?? DEFAULTS.expiryGraceMs;
  const clockSkewMs = options.clockSkewMs ?? DEFAULTS.clockSkewMs;
  const maxFeedBytes = options.maxFeedBytes ?? DEFAULTS.maxFeedBytes;
  const timeoutMs = options.requestTimeoutMs ?? DEFAULTS.requestTimeoutMs;
  const initialLoadTimeoutMs = options.initialLoadTimeoutMs ?? DEFAULTS.initialLoadTimeoutMs;

  let urls: { feed: string; jwks: string } | null = null;
  try {
    urls = {
      feed: transportUrl(options.feedUrl),
      jwks: transportUrl(options.jwksUrl ?? `${new URL(options.feedUrl).origin}${FEED_PATHS.jwks}`),
    };
  } catch {
    urls = null;
  }
  const rootPromise: Promise<PinnedRoot | null> = pinRoot(options.rootPublicJwk).catch(() => null);

  let current: LoadedFeed | null = null;
  let jwksCache: CachedJwks | null = null;
  const revoked = new Set<string>();
  let highestSerial = options.minSerial ?? 0;
  let lastSuccessAt: number | null = null;
  let lastAttemptAt: number | null = null;
  let lastError: string | null = null;
  let lastFailure: 'feed_unavailable' | 'feed_invalid' | null = null;
  let failures = 0;
  let nextAttemptAt = 0;
  let inflight: Promise<void> | null = null;

  const emit = (event: VerifierEvent): void => {
    try {
      options.onEvent?.(event);
    } catch {
      // observability must never affect verification
    }
  };

  async function loadJwks(kid: string, root: PinnedRoot): Promise<FeedJwks> {
    if (urls === null) {
      throw new InvalidFeed('invalid feed URL');
    }
    const fresh =
      jwksCache !== null &&
      now() - jwksCache.fetchedAt < JWKS_TTL_MS &&
      jwksCache.jwks.keys.some((key) => key.kid === kid);
    if (fresh && jwksCache !== null) {
      return jwksCache.jwks;
    }
    const response = await getText(fetchImpl, urls.jwks, {
      timeoutMs,
      maxBytes: JWKS_MAX_BYTES,
      etag: jwksCache?.etag ?? null,
    });
    const jwks =
      response.status === 304 && jwksCache !== null ? jwksCache.jwks : parseJwksText(response.body);
    for (const kidRevoked of await revokedKids(jwks, root)) {
      if (!revoked.has(kidRevoked)) {
        revoked.add(kidRevoked);
        emit({ type: 'key_revoked', kid: kidRevoked });
      }
    }
    jwksCache = { jwks, etag: response.etag, fetchedAt: now() };
    return jwks;
  }

  /** A feed signed by a key the root has revoked must stop being used immediately. */
  function dropCachedFeedIfRevoked(): void {
    if (current !== null && revoked.has(decodeHeader(current.jws, JWS_TYP.feed).kid)) {
      current = null;
    }
  }

  async function doRefresh(): Promise<void> {
    const root = await rootPromise;
    if (root === null || urls === null) {
      throw new InvalidFeed('verifier misconfigured: invalid rootPublicJwk or feedUrl');
    }
    const response = await getText(fetchImpl, urls.feed, {
      timeoutMs,
      maxBytes: maxFeedBytes,
      etag: current?.etag ?? null,
    });
    if (response.status === 304 || (current !== null && response.body.trim() === current.jws)) {
      if (current !== null && revoked.has(decodeHeader(current.jws, JWS_TYP.feed).kid)) {
        throw new InvalidFeed('cached feed key has been revoked');
      }
      lastSuccessAt = now();
      emit({ type: 'feed_unchanged', serial: current?.payload.serial ?? 0 });
      return;
    }
    const jws = response.body.trim();
    const jwks = await loadJwks(decodeHeader(jws, JWS_TYP.feed).kid, root);
    dropCachedFeedIfRevoked();
    const { payload } = await verifyFeedJws(jws, {
      root,
      jwks,
      revoked,
      now: now(),
      skewMs: clockSkewMs,
      expiryGraceMs,
    });
    if (payload.serial < highestSerial) {
      throw new InvalidFeed(
        `rollback: serial ${String(payload.serial)} is lower than ${String(highestSerial)}`,
      );
    }
    if (current !== null && payload.serial === current.payload.serial && jws !== current.jws) {
      throw new InvalidFeed(
        `equivocation: two different feeds with serial ${String(payload.serial)}`,
      );
    }
    current = { jws, payload, index: buildIndex(payload), etag: response.etag };
    highestSerial = payload.serial;
    lastSuccessAt = now();
    emit({ type: 'feed_updated', serial: payload.serial, agents: payload.agents.length });
  }

  function refresh(): Promise<void> {
    if (inflight !== null) {
      return inflight;
    }
    lastAttemptAt = now();
    inflight = doRefresh()
      .then(
        () => {
          failures = 0;
          nextAttemptAt = 0;
          lastError = null;
          lastFailure = null;
        },
        (error: unknown) => {
          failures += 1;
          nextAttemptAt =
            now() + Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(failures, 10), cacheTtlMs);
          lastFailure = error instanceof FetchFailure ? 'feed_unavailable' : 'feed_invalid';
          lastError = error instanceof Error ? error.message : 'unknown error';
          emit({ type: 'refresh_failed', reason: lastFailure, detail: lastError });
        },
      )
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }

  function isStale(): boolean {
    if (now() < nextAttemptAt) {
      return false;
    }
    return current === null || lastAttemptAt === null || now() - lastAttemptAt >= cacheTtlMs;
  }

  function refreshIfStale(): Promise<void> {
    return isStale() ? refresh() : (inflight ?? Promise.resolve());
  }

  async function waitForInitialLoad(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, initialLoadTimeoutMs);
    });
    try {
      await Promise.race([refreshIfStale(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  // A function (not a direct read) because `current` changes across the await above.
  function loaded(): LoadedFeed | null {
    return current;
  }

  function unavailable(reason: CheckReason, serial?: number): CheckResult {
    return { verified: false, reason, ...(serial === undefined ? {} : { feedSerial: serial }) };
  }

  async function check(input: CheckInput): Promise<CheckResult> {
    try {
      if (current === null) {
        await waitForInitialLoad();
      } else if (isStale()) {
        void refresh();
      }
      const feed = loaded();
      if (feed === null) {
        return unavailable(lastFailure ?? 'feed_unavailable');
      }
      const serial = feed.payload.serial;
      const tooOld =
        Date.parse(feed.payload.expires_at) + expiryGraceMs < now() ||
        (lastSuccessAt !== null && now() - lastSuccessAt > maxStaleMs);
      if (tooOld) {
        return unavailable('feed_unavailable', serial);
      }
      const url = 'clientIdUrl' in input ? input.clientIdUrl : input.issuerUrl;
      if (typeof url !== 'string') {
        return unavailable('not_found', serial);
      }
      const key = normalizeLookupUrl(url);
      if (!key.ok) {
        return unavailable('not_found', serial);
      }
      const agent = ('clientIdUrl' in input ? feed.index.byClientId : feed.index.byIssuer).get(
        key.value,
      );
      return agent === undefined ? unavailable('not_found', serial) : resultFor(agent, serial);
    } catch {
      return unavailable('feed_unavailable');
    }
  }

  function state(): VerifierState {
    return {
      serial: current?.payload.serial ?? null,
      issuedAt: current?.payload.issued_at ?? null,
      expiresAt: current?.payload.expires_at ?? null,
      lastSuccessAt,
      lastError,
      agents: current?.payload.agents.length ?? 0,
    };
  }

  return { check, refresh, refreshIfStale, state };
}
