import { computeEntryHash } from '@agent-registry/crypto';
import {
  GENESIS_PREV_HASH,
  type JsonValue,
  type LogEntry,
  type LogEntryType,
} from '@agent-registry/spec';

import type { AppDeps } from '../context.ts';
import { iso } from '../lib/time.ts';

/** A log entry before sequence number and timestamp are assigned. Data is public — ids and codes only. */
export interface LogDraft {
  readonly type: LogEntryType;
  readonly subjectId: string;
  readonly data: Readonly<Record<string, JsonValue>>;
}

const MAX_ATTEMPTS = 5;

/** Statement that marks the feed as needing regeneration. */
export function markFeedDirtyStatement(db: D1Database): D1PreparedStatement {
  return db.prepare(
    'UPDATE feed_state SET dirty = 1, change_counter = change_counter + 1 WHERE id = 1',
  );
}

function isLogConflict(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.includes('log_entries') &&
    /UNIQUE|PRIMARY/i.test(error.message)
  );
}

/**
 * Atomically apply `statements`, append log entries for them (hash-chained) and mark the feed dirty.
 * Concurrent appenders race on `log_entries.seq`; the loser's whole batch rolls back and is retried
 * against the new head, so the chain can never fork.
 */
export async function commitWithLog(
  db: D1Database,
  deps: AppDeps,
  buildStatements: () => D1PreparedStatement[],
  drafts: readonly LogDraft[],
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    const head = await db
      .prepare('SELECT seq, entry_hash FROM log_entries ORDER BY seq DESC LIMIT 1')
      .first<{ seq: number; entry_hash: string }>();
    let seq = head?.seq ?? 0;
    let prevHash = head?.entry_hash ?? GENESIS_PREV_HASH;
    const createdAt = iso(deps.now());
    const logStatements: D1PreparedStatement[] = [];
    for (const draft of drafts) {
      seq += 1;
      const entry: LogEntry = {
        seq,
        type: draft.type,
        subject_id: draft.subjectId,
        data: draft.data,
        created_at: createdAt,
      };
      const entryHash = await computeEntryHash(prevHash, entry);
      logStatements.push(
        db
          .prepare(
            'INSERT INTO log_entries (seq, entry_type, subject_id, entry_json, entry_hash, prev_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)',
          )
          .bind(
            seq,
            entry.type,
            entry.subject_id,
            JSON.stringify(entry),
            entryHash,
            prevHash,
            createdAt,
          ),
      );
      prevHash = entryHash;
    }
    try {
      await db.batch([...buildStatements(), ...logStatements, markFeedDirtyStatement(db)]);
      return;
    } catch (error) {
      if (!isLogConflict(error) || attempt >= MAX_ATTEMPTS) {
        throw error;
      }
      deps.logger.log('warn', 'log.append_conflict_retry', { attempt });
    }
  }
}
