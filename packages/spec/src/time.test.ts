import { describe, expect, it } from 'vitest';

import { isRfc3339UtcSeconds, parseRfc3339UtcSeconds, toRfc3339UtcSeconds } from './time.ts';

describe('RFC 3339 UTC seconds', () => {
  it.each(['2026-01-01T00:00:00Z', '2024-02-29T23:59:59Z', '1970-01-01T00:00:00Z'])(
    'accepts %s',
    (value) => {
      expect(isRfc3339UtcSeconds(value)).toBe(true);
      expect(parseRfc3339UtcSeconds(value)).toBe(Date.parse(value));
    },
  );

  it.each([
    '2026-01-01T00:00:00.000Z',
    '2026-01-01T00:00:00+00:00',
    '2026-01-01 00:00:00Z',
    '2026-02-30T00:00:00Z',
    '2025-02-29T00:00:00Z',
    '2026-13-01T00:00:00Z',
    '2026-01-01T24:00:00Z',
    'yesterday',
    '',
  ])('rejects %s', (value) => {
    expect(isRfc3339UtcSeconds(value)).toBe(false);
    expect(parseRfc3339UtcSeconds(value)).toBeUndefined();
  });

  it('formats with second precision, truncating milliseconds', () => {
    expect(toRfc3339UtcSeconds(new Date('2026-05-06T07:08:09.999Z'))).toBe('2026-05-06T07:08:09Z');
  });
});
