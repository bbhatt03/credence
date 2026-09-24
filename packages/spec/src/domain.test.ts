import { describe, expect, it } from 'vitest';

import { isHostWithinDomain, isIpLiteral, normalizeDomain } from './domain.ts';

describe('normalizeDomain', () => {
  it.each([
    ['acme.com', 'acme.com'],
    ['Acme.COM', 'acme.com'],
    ['acme.com.', 'acme.com'],
    ['ai.acme.co.uk', 'ai.acme.co.uk'],
    ['bücher.example', 'xn--bcher-kva.example'],
  ])('normalizes %s to %s', (input, expected) => {
    expect(normalizeDomain(input)).toEqual({ ok: true, value: expected });
  });

  it.each([
    ['', 'invalid_domain'],
    ['acme.com/path', 'invalid_domain'],
    ['acme.com:443', 'invalid_domain'],
    ['user@acme.com', 'invalid_domain'],
    [' acme.com', 'invalid_domain'],
    ['127.0.0.1', 'ip_literal'],
    ['0x7f.1', 'ip_literal'],
    ['[::1]', 'invalid_domain'],
    ['localhost', 'single_label'],
    ['-acme.com', 'invalid_domain'],
    ['acme-.com', 'invalid_domain'],
    ['a_b.com', 'invalid_domain'],
    ['acme.123', 'invalid_domain'],
    ['a..com', 'invalid_domain'],
    [`${'a'.repeat(64)}.com`, 'invalid_domain'],
    [`${'a.'.repeat(127)}com`, 'too_long'],
    ['a'.repeat(255), 'too_long'],
    [`${`${'a'.repeat(63)}.`.repeat(3)}${'a'.repeat(62)}`, 'too_long'],
    ['a<b.com', 'invalid_domain'],
  ])('rejects %j with %s', (input, error) => {
    expect(normalizeDomain(input)).toEqual({ ok: false, error });
  });
});

describe('isHostWithinDomain', () => {
  it.each([
    ['acme.com', 'acme.com', true],
    ['ai.acme.com', 'acme.com', true],
    ['a.b.acme.com', 'acme.com', true],
    ['evilacme.com', 'acme.com', false],
    ['acme.com.evil.com', 'acme.com', false],
    ['acme.com', 'ai.acme.com', false],
  ])('%s within %s → %s', (host, domain, expected) => {
    expect(isHostWithinDomain(host, domain)).toBe(expected);
  });
});

describe('isIpLiteral', () => {
  it('detects IPv4 and bracketed IPv6', () => {
    expect(isIpLiteral('10.0.0.1')).toBe(true);
    expect(isIpLiteral('[::1]')).toBe(true);
    expect(isIpLiteral('acme.com')).toBe(false);
  });
});
