/**
 * Agent / organization status transitions. Every change is atomic with its audit event, its
 * transparency-log entry and a feed regeneration mark. Revocation is terminal.
 */
import { createId, type Status } from '@agent-registry/spec';

import type { AppDeps } from '../context.ts';
import type { AgentRow, OrgRow } from '../db/rows.ts';
import { ApiError } from '../lib/problem.ts';
import { iso } from '../lib/time.ts';
import { auditStatement } from './audit.ts';
import { commitWithLog } from './transparency-log.ts';

export type ReasonCode =
  'key_compromise' | 'builder_request' | 'policy_violation' | 'abuse' | 'domain_lost' | 'other';

export interface StatusChange {
  readonly to: Status;
  readonly reasonCode: ReasonCode;
  readonly note: string | null;
  readonly actorId: string;
  readonly ipHash: string | null;
}

function assertTransition(current: Status, to: Status): void {
  if (current === 'revoked') {
    throw new ApiError('conflict', 'revocation is permanent');
  }
  if (current === to) {
    throw new ApiError('conflict', `already ${to}`);
  }
}

export async function changeAgentStatus(
  db: D1Database,
  deps: AppDeps,
  agent: AgentRow,
  change: StatusChange,
): Promise<void> {
  assertTransition(agent.status, change.to);
  const now = iso(deps.now());
  const revoking = change.to === 'revoked';
  const ids = { nowMs: () => deps.now().getTime(), randomBytes: deps.randomBytes };
  await commitWithLog(
    db,
    deps,
    () => [
      db
        .prepare('UPDATE agents SET status = ?1, revoked_at = ?2, updated_at = ?3 WHERE id = ?4')
        .bind(change.to, revoking ? now : null, now, agent.id),
      ...(revoking
        ? [
            db
              .prepare(
                'INSERT INTO revocations (id, subject_type, subject_id, reason_code, note, actor_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)',
              )
              .bind(
                createId('rev', ids),
                'agent',
                agent.id,
                change.reasonCode,
                change.note,
                change.actorId,
                now,
              ),
          ]
        : []),
      auditStatement(db, deps, {
        actorId: change.actorId,
        action: revoking ? 'agent.revoke' : 'agent.status_change',
        target: agent.id,
        metadata: { from: agent.status, to: change.to, reason_code: change.reasonCode },
        ipHash: change.ipHash,
      }),
    ],
    [
      revoking
        ? {
            type: 'revocation',
            subjectId: agent.id,
            data: { subject_type: 'agent', reason_code: change.reasonCode },
          }
        : {
            type: 'status_changed',
            subjectId: agent.id,
            data: {
              subject_type: 'agent',
              from: agent.status,
              to: change.to,
              reason_code: change.reasonCode,
            },
          },
    ],
  );
}

export async function changeOrgStatus(
  db: D1Database,
  deps: AppDeps,
  org: OrgRow,
  change: StatusChange,
): Promise<void> {
  assertTransition(org.status, change.to);
  const now = iso(deps.now());
  const revoking = change.to === 'revoked';
  const ids = { nowMs: () => deps.now().getTime(), randomBytes: deps.randomBytes };
  await commitWithLog(
    db,
    deps,
    () => [
      db
        .prepare('UPDATE organizations SET status = ?1, updated_at = ?2 WHERE id = ?3')
        .bind(change.to, now, org.id),
      // Revoking an organization revokes all of its agents so they stay revoked in the feed.
      ...(revoking
        ? [
            db
              .prepare(
                "UPDATE agents SET status = 'revoked', revoked_at = COALESCE(revoked_at, ?1), updated_at = ?1 WHERE org_id = ?2",
              )
              .bind(now, org.id),
            db
              .prepare(
                'INSERT INTO revocations (id, subject_type, subject_id, reason_code, note, actor_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)',
              )
              .bind(
                createId('rev', ids),
                'org',
                org.id,
                change.reasonCode,
                change.note,
                change.actorId,
                now,
              ),
          ]
        : []),
      auditStatement(db, deps, {
        actorId: change.actorId,
        action: revoking ? 'org.revoke' : 'org.status_change',
        target: org.id,
        metadata: { from: org.status, to: change.to, reason_code: change.reasonCode },
        ipHash: change.ipHash,
      }),
    ],
    [
      revoking
        ? {
            type: 'revocation',
            subjectId: org.id,
            data: { subject_type: 'org', reason_code: change.reasonCode },
          }
        : {
            type: 'status_changed',
            subjectId: org.id,
            data: {
              subject_type: 'org',
              from: org.status,
              to: change.to,
              reason_code: change.reasonCode,
            },
          },
    ],
  );
}
