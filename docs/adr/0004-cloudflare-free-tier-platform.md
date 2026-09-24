# 0004 — Cloudflare free tier as the platform, with an explicit budget

- Status: Accepted (decision delegated by founder, 2026-09-23)
- Date: 2026-09-23
- Docs checked 2026-09-23:
  - https://developers.cloudflare.com/workers/platform/limits/
  - https://developers.cloudflare.com/d1/platform/limits/ and /d1/platform/pricing/
  - https://developers.cloudflare.com/r2/pricing/
  - https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
  - Cloudflare Community threads on R2 billing requirement (see below)

## Context

Hard constraint: $0 infrastructure. Stack chosen in the brief is Workers + D1 + R2 + Pages + Access + Cron.

## Verified facts (Free plan)

| Item             | Limit                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Workers requests | 100,000 / day                                                                                                                               |
| **Workers CPU**  | **10 ms per invocation, including Cron** (network wait not counted)                                                                         |
| Workers memory   | 128 MB                                                                                                                                      |
| Subrequests      | 50 / invocation                                                                                                                             |
| Cron Triggers    | **5 per account** (staging and prod share them)                                                                                             |
| Worker size      | 64 MiB; 64 env vars/secrets per Worker                                                                                                      |
| D1               | 10 DBs, 500 MB/DB, 5 GB total, 50 queries/invocation, 5M rows read + 100k rows written/day (queries fail when exceeded), Time Travel 7 days |
| R2               | 10 GB-month, 1M Class A, 10M Class B ops/month, free egress; Standard storage only                                                          |

## Unverified / to confirm at first use

- **R2 requires adding a payment method** to the account even for free-tier use (Cloudflare Community reports, not in
  official pricing page). $0 if within limits. → MANUAL_STEPS warns the founder.
- One third-party article claims R2 "requires Workers Paid in production"; this contradicts official docs, which
  list R2 free usage without that condition. Treated as **unverified**; confirm in M3 when binding R2.
- **Rate Limiting binding availability on Free:** docs do not state plan availability. Semantics: 10 s or 60 s
  periods, per-location, eventually consistent. Fallback: D1-backed sliding window. Decide in M6 after testing.
- **Cloudflare Access (Zero Trust Free):** historically free for up to 50 users; sign-up may require a payment method.
  Confirm during M2/M6 manual step.
- Cloudflare Queues on Free: not relied upon; we use "dirty flag + `waitUntil` + cron safety net" instead.

## Decision

Use the stack as specified, with these budget rules:

1. **CPU ≤ 10 ms**: keep request handlers lean. Feed regeneration must fit: Ed25519 sign is sub-ms; JSON
   canonicalization of the agent list dominates. We will benchmark in M3 and set a documented ceiling (expected
   several thousand agents). If exceeded: (a) shard the feed by first byte of normalized host, or (b) move
   generation to a scheduled GitHub Actions job — rejected by default because it widens where the feed key lives.
   Never skip verification or signing to save CPU.
2. **Cron budget (5/account):** 2 per environment (`*/5` feed safety net; daily housekeeping). 1 spare.
3. **Backups:** Workers cannot export D1. A scheduled **GitHub Actions** workflow runs `wrangler d1 export` and
   uploads to a private R2 prefix. D1 Time Travel (7 days) is the first line of restore.
4. **Feed delivery:** operators read R2 via custom domain + Cloudflare cache, not the Worker, so operator traffic
   does not consume Worker requests.

## Addendum (M3, 2026-09-24): measured design limits

- Re-verification runs in the `*/5` cron in batches of **3 CIMD documents + 3 domains** per run (≈ 864 of each per
  day), keeping one invocation under 50 subrequests and 50 D1 queries. Each object is re-checked at most once per
  24 h, so the free plan comfortably covers ~800 agents; beyond that, raise the batch size on Workers Paid.
- The feed is republished after every successful mutation (via `waitUntil`) and by the `*/5` cron when dirty or
  within 25 % of expiry. A D1 lease admits one publisher at a time; a change counter keeps concurrent changes dirty.
- **Measured (M6, `node packages/crypto/scripts/bench-feed-signing.ts`, Node 24 / V8, Apple silicon):** validate +
  RFC 8785 canonicalize + Ed25519 sign costs ≈ **0.6 ms @ 100, 3.8 ms @ 1,000, 9.2 ms @ 2,500, 18 ms @ 5,000,
  37 ms @ 10,000 agents** (≈ 400 KiB per 1,000 agents). With row mapping, the human-readable mirror and hashing,
  publishing inside one Free-plan invocation is safe up to roughly **1,500 agents**; the publisher logs
  `feed.near_cpu_budget` above that. Options beyond it, in order: Workers Paid ($5/month, 30 s CPU — founder
  approval required), sharding the feed by host, delta feeds.

## Consequences

Everything is $0 at MVP scale; the 10 ms CPU limit is the main scaling constraint and is tracked as a risk.
Upgrading to Workers Paid ($5/mo) would lift it — **requires founder approval**, not assumed.

## Alternatives considered

Deno Deploy / Vercel / Fly free tiers: weaker fit for edge-cached object storage + SQL + Access in one account.
