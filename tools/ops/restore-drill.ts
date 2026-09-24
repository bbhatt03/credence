/**
 * Backup/restore drill (brief §8: "restore runbook tested once").
 *
 *   node tools/ops/restore-drill.ts            # uses the local dev database (apps/registry-api)
 *
 * 1. Exports the local D1 database to SQL (the same `wrangler d1 export` the backup workflow runs remotely).
 * 2. Restores it into a fresh, separate local state directory.
 * 3. Compares row counts for every table and re-verifies the transparency-log hash chain from the restored copy.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifyChain, type ChainRecord } from '@agent-registry/crypto';

const API_DIR = fileURLToPath(new URL('../../apps/registry-api/', import.meta.url));
const WRANGLER = join(API_DIR, 'node_modules/.bin/wrangler');
const DB = 'registry-dev';
const TABLES = [
  'users',
  'sessions',
  'organizations',
  'org_members',
  'domain_verifications',
  'company_verifications',
  'agents',
  'revocations',
  'abuse_reports',
  'log_entries',
  'log_checkpoints',
  'audit_events',
  'signing_keys',
  'feed_state',
];

function wrangler(args: string[]): string {
  return execFileSync(WRANGLER, args, {
    cwd: API_DIR,
    encoding: 'utf8',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function query<T>(sql: string, persistTo?: string): T[] {
  const out = wrangler([
    'd1',
    'execute',
    DB,
    '--local',
    '--json',
    '--command',
    sql,
    ...(persistTo === undefined ? [] : ['--persist-to', persistTo]),
  ]);
  const parsed = JSON.parse(out) as { results: T[] }[];
  return parsed[0]?.results ?? [];
}

const work = mkdtempSync(join(tmpdir(), 'restore-drill-'));
const dump = join(work, 'backup.sql');
const restored = join(work, 'restored-state');
try {
  wrangler(['d1', 'export', DB, '--local', '--output', dump]);
  console.log(`1. exported ${String(Math.round(statSync(dump).size / 1024))} KiB of SQL`);

  wrangler(['d1', 'execute', DB, '--local', '--persist-to', restored, '--file', dump, '--yes']);
  console.log('2. restored into a fresh local state directory');

  let mismatches = 0;
  for (const table of TABLES) {
    const original = query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)[0]?.n ?? -1;
    const copy = query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`, restored)[0]?.n ?? -1;
    if (original !== copy) mismatches += 1;
    console.log(
      `   ${table.padEnd(22)} original=${String(original).padStart(5)} restored=${String(copy).padStart(5)} ${original === copy ? 'OK' : 'MISMATCH'}`,
    );
  }
  const rows = query<{ entry_json: string; prev_hash: string; entry_hash: string }>(
    'SELECT entry_json, prev_hash, entry_hash FROM log_entries ORDER BY seq',
    restored,
  );
  const records: ChainRecord[] = rows.map((row) => ({
    entry: JSON.parse(row.entry_json) as unknown,
    prev_hash: row.prev_hash,
    entry_hash: row.entry_hash,
  }));
  const head = await verifyChain(records);
  console.log(
    `3. transparency log verified from the restored copy: ${String(records.length)} entries, head seq ${String(head?.seq ?? 0)}`,
  );
  if (mismatches > 0) {
    console.error(`FAILED: ${String(mismatches)} table(s) differ`);
    process.exitCode = 1;
  } else {
    console.log('RESTORE DRILL PASSED');
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
