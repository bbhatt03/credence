const RFC3339_UTC_SECONDS = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;

/**
 * True if `value` is an RFC 3339 UTC timestamp with second precision (e.g. `2026-01-01T00:00:00Z`)
 * that denotes a real calendar instant.
 */
export function isRfc3339UtcSeconds(value: string): boolean {
  const match = RFC3339_UTC_SECONDS.exec(value);
  if (match === null) {
    return false;
  }
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    return false;
  }
  // Round-trip rejects impossible dates such as 2026-02-30 that some parsers roll over.
  return toRfc3339UtcSeconds(new Date(ms)) === value;
}

/** Format a Date as RFC 3339 UTC with second precision (milliseconds truncated). */
export function toRfc3339UtcSeconds(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Parse an RFC 3339 UTC seconds timestamp to epoch milliseconds, or `undefined` if invalid. */
export function parseRfc3339UtcSeconds(value: string): number | undefined {
  return isRfc3339UtcSeconds(value) ? Date.parse(value) : undefined;
}
