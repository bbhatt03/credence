import { base64urlDecode, base64urlEncode, utf8Decode, utf8Encode } from '@agent-registry/crypto';

import { ApiError } from './problem.ts';

export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 25;

/** Opaque cursor carrying the last key of the previous page. */
export function encodeCursor(lastKey: string | number): string {
  return base64urlEncode(utf8Encode(JSON.stringify({ k: lastKey })));
}

/** Decode a cursor; invalid cursors are a client error, never a server crash. */
export function decodeCursor(cursor: string | undefined): string | number | null {
  if (cursor === undefined || cursor === '') {
    return null;
  }
  try {
    const value: unknown = JSON.parse(utf8Decode(base64urlDecode(cursor)));
    const key = (value as { k?: unknown }).k;
    if (typeof key === 'string' || typeof key === 'number') {
      return key;
    }
  } catch {
    // fall through
  }
  throw new ApiError('bad_request', 'invalid cursor');
}

/** Clamp a requested page size. */
export function pageSize(limit: number | undefined): number {
  return Math.min(Math.max(limit ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
}

/** Build a page from `limit + 1` fetched rows. */
export function toPage<T>(
  rows: readonly T[],
  limit: number,
  keyOf: (row: T) => string | number,
): { items: T[]; next_cursor: string | null } {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    next_cursor: rows.length > limit && last !== undefined ? encodeCursor(keyOf(last)) : null,
  };
}
