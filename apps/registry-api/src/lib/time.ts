import { toRfc3339UtcSeconds } from '@agent-registry/spec';

/** RFC 3339 UTC seconds for `now + offsetMs`. */
export function isoAfter(now: Date, offsetMs: number): string {
  return toRfc3339UtcSeconds(new Date(now.getTime() + offsetMs));
}

/** RFC 3339 UTC seconds for `now`. */
export function iso(now: Date): string {
  return toRfc3339UtcSeconds(now);
}

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;
