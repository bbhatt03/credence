/**
 * Periodic re-verification (SPEC §3.3, §4): CIMD documents and verified domains are re-checked
 * daily in small batches. Failures start a grace period; after it, dependent agents are suspended by
 * the system. When checks pass again, system suspensions (only those) are lifted automatically.
 *
 * Batch sizes keep one cron invocation within the Workers Free limits (50 subrequests and 50 D1
 * queries per invocation, ADR-0004).
 */
import { isHostWithinDomain } from '@agent-registry/spec';

import type { AppDeps } from '../context.ts';
import {
  getAgent,
  verifiedDomains,
  type AgentRow,
  type DomainVerificationRow,
} from '../db/rows.ts';
import { ApiError } from '../lib/problem.ts';
import { DAY_MS, iso } from '../lib/time.ts';
import { auditStatement } from './audit.ts';
import { checkCimd } from './cimd.ts';
import { checkDomainChallenge } from './domain-verification.ts';
import { changeAgentStatus, type SystemSuspensionReason } from './status.ts';

export const RECHECK_BATCH_SIZE = 3;
export const RECHECK_INTERVAL_MS = DAY_MS;
export const CIMD_GRACE_MS = 3 * DAY_MS;
export const DOMAIN_GRACE_MS = 7 * DAY_MS;

interface Env {
  readonly DB: D1Database;
}

async function systemSuspend(
  db: D1Database,
  deps: AppDeps,
  agent: AgentRow,
  reason: SystemSuspensionReason,
): Promise<void> {
  if (agent.status !== 'active') {
    return;
  }
  await changeAgentStatus(db, deps, agent, {
    to: 'suspended',
    reasonCode: reason === 'domain_lapsed' ? 'domain_lost' : 'other',
    note: `automatic: ${reason}`,
    actorId: null,
    ipHash: null,
    systemReason: reason,
  });
}

async function systemReinstate(
  db: D1Database,
  deps: AppDeps,
  agent: AgentRow,
  reason: SystemSuspensionReason,
): Promise<void> {
  if (agent.status !== 'suspended' || agent.system_suspension_reason !== reason) {
    return;
  }
  await changeAgentStatus(db, deps, agent, {
    to: 'active',
    reasonCode: 'other',
    note: `automatic: ${reason} resolved`,
    actorId: null,
    ipHash: null,
  });
}

/** Re-check the CIMD documents that are most overdue. Returns how many were checked. */
export async function recheckAgents(
  env: Env,
  deps: AppDeps,
  batchSize = RECHECK_BATCH_SIZE,
): Promise<number> {
  const db = env.DB;
  const now = deps.now();
  const { results } = await db
    .prepare(
      "SELECT * FROM agents WHERE status != 'revoked' AND cimd_checked_at < ?1 ORDER BY cimd_checked_at LIMIT ?2",
    )
    .bind(iso(new Date(now.getTime() - RECHECK_INTERVAL_MS)), batchSize)
    .all<AgentRow>();
  for (const agent of results) {
    const nowIso = iso(deps.now());
    try {
      const cimd = await checkCimd(
        agent.cimd_url,
        await verifiedDomains(db, agent.org_id),
        deps.safeFetch,
      );
      const changed = cimd.documentSha256 !== agent.cimd_document_sha256;
      await db.batch([
        db
          .prepare(
            'UPDATE agents SET cimd_document_sha256 = ?1, cimd_checked_at = ?2, cimd_failing_since = NULL, cimd_changed_at = ?3 WHERE id = ?4',
          )
          .bind(cimd.documentSha256, nowIso, changed ? nowIso : agent.cimd_changed_at, agent.id),
        ...(changed
          ? [
              auditStatement(db, deps, {
                actorId: null,
                action: 'agent.cimd_changed',
                target: agent.id,
                ipHash: null,
              }),
            ]
          : []),
      ]);
      await systemReinstate(db, deps, await getAgent(db, agent.id), 'cimd_unreachable');
    } catch (error) {
      if (!(error instanceof ApiError)) {
        throw error;
      }
      const failingSince = agent.cimd_failing_since ?? nowIso;
      await db
        .prepare('UPDATE agents SET cimd_checked_at = ?1, cimd_failing_since = ?2 WHERE id = ?3')
        .bind(nowIso, failingSince, agent.id)
        .run();
      deps.logger.log('warn', 'recheck.cimd_failed', {
        agent_id: agent.id,
        detail: error.detail ?? error.code,
      });
      if (now.getTime() - Date.parse(failingSince) >= CIMD_GRACE_MS) {
        await systemSuspend(db, deps, await getAgent(db, agent.id), 'cimd_unreachable');
      }
    }
  }
  return results.length;
}

/** Agents of the org whose CIMD host is covered only by `domain` among the org's verified domains. */
async function agentsDependingOn(
  db: D1Database,
  orgId: string,
  domain: string,
  otherDomains: readonly string[],
): Promise<AgentRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM agents WHERE org_id = ?1 AND status != 'revoked'")
    .bind(orgId)
    .all<AgentRow>();
  return results.filter((agent) => {
    const host = new URL(agent.cimd_url).hostname;
    return (
      isHostWithinDomain(host, domain) &&
      !otherDomains.some((other) => isHostWithinDomain(host, other))
    );
  });
}

/** Re-verify the domains that are most overdue. Returns how many were checked. */
export async function reverifyDomains(
  env: Env,
  deps: AppDeps & { readonly resolver: AppDeps['resolver'] },
  batchSize = RECHECK_BATCH_SIZE,
): Promise<number> {
  const db = env.DB;
  const now = deps.now();
  const { results } = await db
    .prepare(
      "SELECT * FROM domain_verifications WHERE status IN ('verified', 'lapsed') AND (last_checked_at IS NULL OR last_checked_at < ?1) ORDER BY last_checked_at LIMIT ?2",
    )
    .bind(iso(new Date(now.getTime() - RECHECK_INTERVAL_MS)), batchSize)
    .all<DomainVerificationRow>();
  for (const row of results) {
    const nowIso = iso(deps.now());
    const outcome = await checkDomainChallenge(row.domain, row.method, row.token_hash, deps);
    if (outcome.found) {
      let status = row.status;
      if (row.status === 'lapsed') {
        const taken = await db
          .prepare(
            "SELECT 1 AS x FROM domain_verifications WHERE domain = ?1 AND status = 'verified'",
          )
          .bind(row.domain)
          .first();
        status = taken === null ? 'verified' : 'lapsed';
      }
      await db
        .prepare(
          'UPDATE domain_verifications SET status = ?1, last_checked_at = ?2, failing_since = NULL, updated_at = ?2 WHERE id = ?3',
        )
        .bind(status, nowIso, row.id)
        .run();
      if (status === 'verified') {
        const others = (await verifiedDomains(db, row.org_id)).filter(
          (domain) => domain !== row.domain,
        );
        for (const agent of await agentsDependingOn(db, row.org_id, row.domain, others)) {
          await systemReinstate(db, deps, agent, 'domain_lapsed');
        }
      }
      continue;
    }
    const failingSince = row.failing_since ?? nowIso;
    const lapse =
      row.status === 'verified' && now.getTime() - Date.parse(failingSince) >= DOMAIN_GRACE_MS;
    await db.batch([
      db
        .prepare(
          'UPDATE domain_verifications SET status = ?1, last_checked_at = ?2, failing_since = ?3, updated_at = ?2 WHERE id = ?4',
        )
        .bind(lapse ? 'lapsed' : row.status, nowIso, failingSince, row.id),
      ...(lapse
        ? [
            auditStatement(db, deps, {
              actorId: null,
              action: 'domain.lapsed',
              target: row.id,
              metadata: { org_id: row.org_id },
              ipHash: null,
            }),
          ]
        : []),
    ]);
    deps.logger.log('warn', 'recheck.domain_failed', {
      domain_verification_id: row.id,
      reason: outcome.reason,
      lapsed: lapse,
    });
    if (lapse) {
      const others = await verifiedDomains(db, row.org_id);
      for (const agent of await agentsDependingOn(db, row.org_id, row.domain, others)) {
        await systemSuspend(db, deps, agent, 'domain_lapsed');
      }
    }
  }
  return results.length;
}
