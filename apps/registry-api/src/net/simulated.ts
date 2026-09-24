/**
 * Development-only simulated network (ADR-0009). Hostnames under `.example` or `.test` (RFC 2606
 * reserved names that can never exist on the real internet) are answered from R2 objects written by
 * the dev endpoints; every other hostname falls through to the real resolver/fetcher.
 * Only wired in when config.devSimulatedNetwork is true, which config refuses outside development.
 */
import type { DnsRecordType, DnsResolver } from './dns.ts';
import type { SafeFetcher } from './safe-fetch.ts';
import { SafeFetchError } from './safe-fetch.ts';

const PREFIX = 'dev-simulated-network/';

/** True for hostnames the simulator owns. */
export function isSimulatedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return (
    host.endsWith('.example') || host.endsWith('.test') || host === 'example' || host === 'test'
  );
}

function txtKey(name: string): string {
  return `${PREFIX}txt/${name.toLowerCase()}`;
}

function httpKey(url: string): string {
  return `${PREFIX}http/${encodeURIComponent(url)}`;
}

/** Store TXT values for a simulated name. */
export async function putSimulatedTxt(
  bucket: R2Bucket,
  name: string,
  values: readonly string[],
): Promise<void> {
  await bucket.put(txtKey(name), JSON.stringify(values));
}

/** Store an HTTP resource for a simulated URL. */
export async function putSimulatedHttp(
  bucket: R2Bucket,
  url: string,
  body: string,
  contentType: string,
): Promise<void> {
  await bucket.put(httpKey(url), body, { httpMetadata: { contentType } });
}

/** Wrap a resolver so simulated hosts are answered locally. */
export function simulatedResolver(bucket: R2Bucket, real: DnsResolver): DnsResolver {
  return {
    async resolve(name: string, type: DnsRecordType): Promise<string[]> {
      if (!isSimulatedHost(name)) {
        return real.resolve(name, type);
      }
      if (type === 'A') {
        // Any public address works: simulated hosts are never actually contacted.
        return ['93.184.215.14'];
      }
      if (type === 'AAAA') {
        return [];
      }
      const object = await bucket.get(txtKey(name));
      if (object === null) {
        return [];
      }
      const values: unknown = JSON.parse(await object.text());
      return Array.isArray(values)
        ? values.filter((value): value is string => typeof value === 'string')
        : [];
    },
  };
}

/** Wrap a SafeFetcher so simulated hosts are served from R2 with the same policy checks. */
export function simulatedFetcher(bucket: R2Bucket, real: SafeFetcher): SafeFetcher {
  return async (url, options) => {
    const hostname = new URL(url).hostname;
    if (!isSimulatedHost(hostname)) {
      return real(url, options);
    }
    const object = await bucket.get(httpKey(url));
    if (object === null) {
      throw new SafeFetchError('bad_status', 'unexpected HTTP status 404');
    }
    const contentType =
      (object.httpMetadata?.contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (!options.acceptContentTypes.includes(contentType)) {
      throw new SafeFetchError(
        'bad_content_type',
        `unexpected content type ${contentType || '(none)'}`,
      );
    }
    const body = new Uint8Array(await object.arrayBuffer());
    if (body.byteLength > options.maxBytes) {
      throw new SafeFetchError('too_large', 'response exceeds size limit');
    }
    return { body, contentType };
  };
}
