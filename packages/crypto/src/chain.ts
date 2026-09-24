import { GENESIS_PREV_HASH, parseLogEntry, type LogEntry } from '@agent-registry/spec';

import { concatBytes, fromHex, toHex } from './encoding.ts';
import { CryptoError } from './errors.ts';
import { sha256 } from './hash.ts';
import { canonicalBytes } from './jcs.ts';

const HEX_SHA256 = /^[0-9a-f]{64}$/;

/**
 * `entry_hash = SHA-256(prev_hash || JCS(entry))` where `prev_hash` is the raw 32-byte value
 * (SPEC §7, ADR-0006). Returns lowercase hex.
 * @throws {CryptoError} `chain_invalid` if `prevHashHex` is not a lowercase hex SHA-256
 */
export async function computeEntryHash(prevHashHex: string, entry: LogEntry): Promise<string> {
  if (!HEX_SHA256.test(prevHashHex)) {
    throw new CryptoError('chain_invalid', 'prev_hash must be lowercase hex SHA-256');
  }
  return toHex(await sha256(concatBytes(fromHex(prevHashHex), canonicalBytes(entry))));
}

/** One stored log row as exported for verification. */
export interface ChainRecord {
  readonly entry: unknown;
  readonly prev_hash: string;
  readonly entry_hash: string;
}

/** Result of verifying a chain segment. */
export interface ChainHead {
  readonly seq: number;
  readonly root_hash: string;
}

/**
 * Verify a contiguous log segment. The first record must start at `seq = startSeq` (default 1) and
 * link to `startPrevHash` (default genesis). Every entry is schema-checked and re-hashed.
 * @throws {CryptoError} `chain_invalid` with the failing sequence number in the message
 */
export async function verifyChain(
  records: readonly ChainRecord[],
  options: {
    readonly startSeq?: number;
    readonly startPrevHash?: string;
    readonly expectedHead?: ChainHead;
  } = {},
): Promise<ChainHead | null> {
  let expectedSeq = options.startSeq ?? 1;
  let prevHash = options.startPrevHash ?? GENESIS_PREV_HASH;
  let head: ChainHead | null = null;
  for (const record of records) {
    const parsed = parseLogEntry(record.entry);
    if (!parsed.ok) {
      throw new CryptoError(
        'chain_invalid',
        `seq ${String(expectedSeq)}: invalid entry ${parsed.error.path}`,
      );
    }
    const entry = parsed.value;
    if (entry.seq !== expectedSeq) {
      throw new CryptoError(
        'chain_invalid',
        `expected seq ${String(expectedSeq)}, got ${String(entry.seq)}`,
      );
    }
    if (record.prev_hash !== prevHash) {
      throw new CryptoError(
        'chain_invalid',
        `seq ${String(entry.seq)}: prev_hash does not link to previous entry`,
      );
    }
    const recomputed = await computeEntryHash(prevHash, entry);
    if (recomputed !== record.entry_hash) {
      throw new CryptoError('chain_invalid', `seq ${String(entry.seq)}: entry_hash mismatch`);
    }
    head = { seq: entry.seq, root_hash: recomputed };
    prevHash = recomputed;
    expectedSeq += 1;
  }
  if (options.expectedHead !== undefined) {
    if (
      head?.seq !== options.expectedHead.seq ||
      head.root_hash !== options.expectedHead.root_hash
    ) {
      throw new CryptoError('chain_invalid', 'chain head does not match the expected checkpoint');
    }
  }
  return head;
}
