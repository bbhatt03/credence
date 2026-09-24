/**
 * DNS-over-HTTPS client (JSON API, as served by Cloudflare/Google resolvers).
 */
export type DnsRecordType = 'A' | 'AAAA' | 'TXT';

const TYPE_CODES: Record<DnsRecordType, number> = { A: 1, AAAA: 28, TXT: 16 };

/** Resolver abstraction so tests and the dev simulated network can substitute answers. */
export interface DnsResolver {
  /**
   * Resolve records of one type. Returns [] for NXDOMAIN/NODATA.
   * @throws Error when the resolver itself fails (network, SERVFAIL, malformed answer)
   */
  resolve(name: string, type: DnsRecordType): Promise<string[]>;
}

export class DnsError extends Error {
  override readonly name = 'DnsError';
}

interface DohAnswer {
  readonly type: number;
  readonly data: string;
}

function isDohAnswer(value: unknown): value is DohAnswer {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as { type?: unknown; data?: unknown };
  return typeof candidate.type === 'number' && typeof candidate.data === 'string';
}

/** TXT data arrives as one or more quoted character-strings: `"part1" "part2"`. */
export function parseTxtData(data: string): string {
  const parts = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) =>
    (match[1] ?? '').replace(/\\(.)/g, '$1'),
  );
  return parts.length === 0 ? data : parts.join('');
}

/** Create a DoH resolver using `fetch`. */
export function createDohResolver(options: {
  readonly url: string;
  readonly fetch: typeof fetch;
  readonly timeoutMs?: number;
}): DnsResolver {
  return {
    async resolve(name, type) {
      const url = `${options.url}?name=${encodeURIComponent(name)}&type=${type}`;
      let response: Response;
      try {
        response = await options.fetch(url, {
          headers: { accept: 'application/dns-json' },
          signal: AbortSignal.timeout(options.timeoutMs ?? 3000),
        });
      } catch (error) {
        throw new DnsError('DoH request failed', { cause: error });
      }
      if (!response.ok) {
        throw new DnsError(`DoH resolver returned HTTP ${String(response.status)}`);
      }
      const body: unknown = await response.json().catch(() => null);
      if (
        typeof body !== 'object' ||
        body === null ||
        typeof (body as { Status?: unknown }).Status !== 'number'
      ) {
        throw new DnsError('DoH resolver returned a malformed answer');
      }
      const { Status: status, Answer: answer } = body as { Status: number; Answer?: unknown };
      if (status === 3) {
        return []; // NXDOMAIN
      }
      if (status !== 0) {
        throw new DnsError(`DoH resolver status ${String(status)}`);
      }
      const answers = Array.isArray(answer) ? answer.filter(isDohAnswer) : [];
      const code = TYPE_CODES[type];
      return answers
        .filter((record) => record.type === code)
        .map((record) => (type === 'TXT' ? parseTxtData(record.data) : record.data));
    },
  };
}
