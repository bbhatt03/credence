import { describe, expect, it } from 'vitest';

import { isPublicIp, isPublicIPv4, isPublicIPv6, parseIPv4, parseIPv6 } from '../../src/net/ip.ts';

describe('parseIPv4', () => {
  it.each([
    ['0.0.0.0', 0],
    ['255.255.255.255', 4294967295],
    ['10.1.2.3', 167838211],
  ])('%s → %d', (input, expected) => {
    expect(parseIPv4(input)).toBe(expected);
  });

  it.each(['256.0.0.1', '1.2.3', '01.2.3.4', '1.2.3.4.5', 'a.b.c.d', ''])('rejects %s', (input) => {
    expect(parseIPv4(input)).toBeNull();
  });
});

describe('parseIPv6', () => {
  it.each([
    ['::', [0, 0, 0, 0, 0, 0, 0, 0]],
    ['::1', [0, 0, 0, 0, 0, 0, 0, 1]],
    ['2001:db8::1', [0x2001, 0xdb8, 0, 0, 0, 0, 0, 1]],
    ['fe80::1:2', [0xfe80, 0, 0, 0, 0, 0, 1, 2]],
    ['::ffff:192.0.2.1', [0, 0, 0, 0, 0, 0xffff, 0xc000, 0x0201]],
    ['64:ff9b::192.0.2.1', [0x64, 0xff9b, 0, 0, 0, 0, 0xc000, 0x0201]],
    ['1:2:3:4:5:6:7:8', [1, 2, 3, 4, 5, 6, 7, 8]],
    ['1:2:3:4:5:6:1.2.3.4', [1, 2, 3, 4, 5, 6, 0x0102, 0x0304]],
  ])('%s', (input, expected) => {
    expect(parseIPv6(input)).toEqual(expected);
  });

  it.each([
    '1::2::3',
    '1:2:3:4:5:6:7:8:9',
    '12345::',
    'fe80::1%eth0',
    ':::',
    'g::1',
    '::1.2.3.999',
    '1:2:3:4:5:6:7',
  ])('rejects %s', (input) => {
    expect(parseIPv6(input)).toBeNull();
  });
});

describe('special-use address classification', () => {
  it.each([
    '0.1.2.3',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.8',
    '192.0.2.10',
    '192.88.99.1',
    '192.168.1.1',
    '198.18.0.1',
    '198.51.100.7',
    '203.0.113.9',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
  ])('blocks IPv4 %s', (address) => {
    expect(isPublicIPv4(address)).toBe(false);
    expect(isPublicIp(address)).toBe(false);
  });

  it.each(['1.1.1.1', '8.8.8.8', '93.184.215.14', '172.32.0.1', '100.128.0.1', '192.169.0.1'])(
    'allows public IPv4 %s',
    (address) => {
      expect(isPublicIPv4(address)).toBe(true);
    },
  );

  it.each([
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:8.8.8.8',
    '64:ff9b::7f00:1',
    '100::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'fec0::1',
    'ff02::1',
    '2001::1',
    '2001:0:4136:e378::1',
    '2001:db8::1',
    '2002:7f00:1::1',
    '3fff::1',
    'not-an-ip',
  ])('blocks IPv6 %s', (address) => {
    expect(isPublicIPv6(address)).toBe(false);
    expect(isPublicIp(address)).toBe(false);
  });

  it.each(['2606:4700:4700::1111', '2001:4860:4860::8888', '2a00:1450:4001::1', '2001:200::1'])(
    'allows public IPv6 %s',
    (address) => {
      expect(isPublicIPv6(address)).toBe(true);
    },
  );
});
