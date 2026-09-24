/**
 * Classify IP addresses returned by DNS so outbound fetches never reach special-use space
 * (IANA IPv4/IPv6 Special-Purpose Address Registries, RFC 6890 and successors).
 * IPv6: only global unicast 2000::/3 is allowed, minus special-purpose blocks inside it.
 */

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** Parse dotted-quad IPv4 into an unsigned 32-bit integer, or null. */
export function parseIPv4(value: string): number | null {
  const match = IPV4.exec(value);
  if (match === null) {
    return null;
  }
  let result = 0;
  for (const part of match.slice(1)) {
    if (part.length > 1 && part.startsWith('0')) {
      return null; // leading zeros are ambiguous (octal) — reject
    }
    const octet = Number(part);
    if (octet > 255) {
      return null;
    }
    result = result * 256 + octet;
  }
  return result;
}

/** Parse an IPv6 address (with optional embedded IPv4 tail) into eight 16-bit groups, or null. */
export function parseIPv6(value: string): number[] | null {
  if (value.includes('%') || !/^[0-9a-fA-F:.]+$/.test(value)) {
    return null;
  }
  let text = value;
  let tail: number[] = [];
  if (text.includes('.')) {
    // Embedded IPv4 tail, e.g. ::ffff:192.0.2.1 or 64:ff9b::192.0.2.1.
    const lastColon = text.lastIndexOf(':');
    const v4 = parseIPv4(text.slice(lastColon + 1));
    if (v4 === null) {
      return null;
    }
    tail = [Math.floor(v4 / 65536), v4 % 65536];
    // Drop the IPv4 part but keep a preceding "::" intact.
    text = text[lastColon - 1] === ':' ? text.slice(0, lastColon + 1) : text.slice(0, lastColon);
  }
  const doubleColon = text.indexOf('::');
  if (doubleColon !== text.lastIndexOf('::')) {
    return null;
  }
  const toGroups = (part: string): number[] | null => {
    if (part === '') {
      return [];
    }
    const groups: number[] = [];
    for (const group of part.split(':')) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(group)) {
        return null;
      }
      groups.push(Number.parseInt(group, 16));
    }
    return groups;
  };
  let groups: number[];
  if (doubleColon === -1) {
    const all = toGroups(text);
    if (all === null) {
      return null;
    }
    groups = [...all, ...tail];
    return groups.length === 8 ? groups : null;
  }
  const head = toGroups(text.slice(0, doubleColon));
  const rest = toGroups(text.slice(doubleColon + 2));
  if (head === null || rest === null) {
    return null;
  }
  const missing = 8 - head.length - rest.length - tail.length;
  if (missing < 1) {
    return null;
  }
  groups = [...head, ...new Array<number>(missing).fill(0), ...rest, ...tail];
  return groups;
}

type V4Range = readonly [base: string, prefix: number];

const BLOCKED_V4: readonly V4Range[] = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // shared address space (CGNAT)
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local (incl. cloud metadata 169.254.169.254)
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.31.196.0', 24], // AS112-v4
  ['192.52.193.0', 24], // AMT
  ['192.88.99.0', 24], // 6to4 relay anycast (deprecated)
  ['192.168.0.0', 16], // private
  ['192.175.48.0', 24], // direct delegation AS112
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + limited broadcast
];

function inV4Range(address: number, [base, prefix]: V4Range): boolean {
  const baseValue = parseIPv4(base) ?? 0;
  const size = 2 ** (32 - prefix);
  return address >= baseValue && address < baseValue + size;
}

/** True if an IPv4 address (dotted quad) is safe to contact on the public internet. */
export function isPublicIPv4(value: string): boolean {
  const address = parseIPv4(value);
  return address !== null && !BLOCKED_V4.some((range) => inV4Range(address, range));
}

type V6Range = readonly [groups: readonly number[], prefix: number];

const BLOCKED_V6_IN_GLOBAL: readonly V6Range[] = [
  [[0x2001, 0x0000], 23], // IETF protocol assignments (incl. Teredo 2001::/32, ORCHID)
  [[0x2001, 0x0db8], 32], // documentation
  [[0x2002], 16], // 6to4 (embeds IPv4)
  [[0x3fff, 0x0000], 20], // documentation (RFC 9637)
];

function inV6Range(groups: readonly number[], [base, prefix]: V6Range): boolean {
  let remaining = prefix;
  for (let i = 0; i < 8 && remaining > 0; i += 1) {
    const bits = Math.min(16, remaining);
    const mask = (0xffff << (16 - bits)) & 0xffff;
    if (((groups[i] ?? 0) & mask) !== ((base[i] ?? 0) & mask)) {
      return false;
    }
    remaining -= bits;
  }
  return true;
}

/** True if an IPv6 address is global unicast and not special-purpose. */
export function isPublicIPv6(value: string): boolean {
  const groups = parseIPv6(value);
  if (groups === null) {
    return false;
  }
  const first = groups[0] ?? 0;
  if ((first & 0xe000) !== 0x2000) {
    return false; // outside 2000::/3: loopback, ULA, link-local, multicast, mapped, NAT64, …
  }
  return !BLOCKED_V6_IN_GLOBAL.some((range) => inV6Range(groups, range));
}

/** True if the address (either family) is publicly routable and not special-purpose. */
export function isPublicIp(value: string): boolean {
  return value.includes(':') ? isPublicIPv6(value) : isPublicIPv4(value);
}
