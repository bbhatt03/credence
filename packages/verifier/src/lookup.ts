import {
  normalizeLookupUrl,
  type FeedAgent,
  type FeedPayload,
  type Status,
} from '@agent-registry/spec';

const SEVERITY: Record<Status, number> = { active: 0, suspended: 1, revoked: 2 };

/** In-memory index of a verified feed by normalized CIMD URL and issuer URL. */
export interface FeedIndex {
  readonly byClientId: ReadonlyMap<string, FeedAgent>;
  readonly byIssuer: ReadonlyMap<string, FeedAgent>;
}

function add(map: Map<string, FeedAgent>, url: string, agent: FeedAgent): void {
  const key = normalizeLookupUrl(url);
  if (!key.ok) {
    return;
  }
  const existing = map.get(key.value);
  // Duplicates should never happen; if they do, the most restrictive entry wins (fail safe).
  if (existing === undefined || SEVERITY[agent.status] > SEVERITY[existing.status]) {
    map.set(key.value, agent);
  }
}

export function buildIndex(feed: FeedPayload): FeedIndex {
  const byClientId = new Map<string, FeedAgent>();
  const byIssuer = new Map<string, FeedAgent>();
  for (const agent of feed.agents) {
    add(byClientId, agent.cimd_url, agent);
    if (agent.issuer_url !== null) {
      add(byIssuer, agent.issuer_url, agent);
    }
  }
  return { byClientId, byIssuer };
}
