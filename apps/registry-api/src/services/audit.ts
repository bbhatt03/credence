import { createId } from '@agent-registry/spec';

import type { AppDeps } from '../context.ts';
import { iso } from '../lib/time.ts';

/** An audit record. `metadata` must contain ids and codes only — no secrets, no personal data. */
export interface AuditInput {
  readonly actorId: string | null;
  readonly action: string;
  readonly target: string;
  readonly metadata?: Readonly<Record<string, string | number | boolean | null>>;
  readonly ipHash: string | null;
}

/** Prepared INSERT for an audit event, to be included in a D1 batch with the change it records. */
export function auditStatement(
  db: D1Database,
  deps: AppDeps,
  input: AuditInput,
): D1PreparedStatement {
  const id = createId('aud', { nowMs: () => deps.now().getTime(), randomBytes: deps.randomBytes });
  return db
    .prepare(
      'INSERT INTO audit_events (id, actor_id, action, target, metadata, ip_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)',
    )
    .bind(
      id,
      input.actorId,
      input.action,
      input.target,
      JSON.stringify(input.metadata ?? {}),
      input.ipHash,
      iso(deps.now()),
    );
}
