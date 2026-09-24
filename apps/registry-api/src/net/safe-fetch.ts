/**
 * SSRF-safe outbound HTTP for builder-controlled URLs (CIMD documents, well-known challenges).
 * SPEC §3.2: https only, DNS pre-check against special-use ranges, no redirects, timeout, size cap,
 * content-type check, no credentials.
 */
import { isIpLiteral, normalizeDomain } from '@agent-registry/spec';

import type { DnsResolver } from './dns.ts';
import { isPublicIp } from './ip.ts';

export type SafeFetchErrorCode =
  | 'invalid_url'
  | 'dns_failed'
  | 'no_address'
  | 'blocked_address'
  | 'network_error'
  | 'timeout'
  | 'redirect_not_allowed'
  | 'bad_status'
  | 'bad_content_type'
  | 'too_large';

export class SafeFetchError extends Error {
  override readonly name = 'SafeFetchError';
  readonly code: SafeFetchErrorCode;

  constructor(code: SafeFetchErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}

export interface SafeFetchOptions {
  readonly maxBytes: number;
  readonly timeoutMs: number;
  /** Accepted media types (compared case-insensitively, parameters ignored). */
  readonly acceptContentTypes: readonly string[];
  readonly accept: string;
}

export interface SafeFetchResult {
  readonly body: Uint8Array;
  readonly contentType: string;
}

export type SafeFetcher = (url: string, options: SafeFetchOptions) => Promise<SafeFetchResult>;

export const USER_AGENT = 'agent-registry-verifier/0.1 (+domain and CIMD verification)';

async function checkHost(hostname: string, resolver: DnsResolver): Promise<void> {
  let addresses: string[];
  try {
    const [v4, v6] = await Promise.all([
      resolver.resolve(hostname, 'A'),
      resolver.resolve(hostname, 'AAAA'),
    ]);
    addresses = [...v4, ...v6];
  } catch (error) {
    throw new SafeFetchError('dns_failed', 'could not resolve host', { cause: error });
  }
  if (addresses.length === 0) {
    throw new SafeFetchError('no_address', 'host has no A/AAAA records');
  }
  // Every answer must be public: an attacker could otherwise mix a private address into the set.
  if (!addresses.every(isPublicIp)) {
    throw new SafeFetchError('blocked_address', 'host resolves to a special-use address');
  }
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length') ?? 'NaN');
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw new SafeFetchError('too_large', 'response exceeds size limit');
  }
  if (response.body === null) {
    return new Uint8Array();
  }
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const chunk: ReadableStreamReadResult<Uint8Array> = await reader.read();
    if (chunk.done) {
      break;
    }
    const value = chunk.value;
    if (!(value instanceof Uint8Array)) {
      await reader.cancel();
      throw new SafeFetchError('network_error', 'unexpected body chunk');
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new SafeFetchError('too_large', 'response exceeds size limit');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Build a SafeFetcher on top of `fetch` and a DNS resolver. */
export function createSafeFetcher(deps: {
  readonly fetch: typeof fetch;
  readonly resolver: DnsResolver;
}): SafeFetcher {
  return async (rawUrl, options) => {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new SafeFetchError('invalid_url', 'invalid URL');
    }
    if (
      url.protocol !== 'https:' ||
      url.username !== '' ||
      url.password !== '' ||
      url.port !== ''
    ) {
      throw new SafeFetchError(
        'invalid_url',
        'only https URLs on the default port without credentials are fetched',
      );
    }
    if (isIpLiteral(url.hostname) || !normalizeDomain(url.hostname).ok) {
      throw new SafeFetchError('invalid_url', 'host must be a DNS name');
    }
    await checkHost(url.hostname, deps.resolver);

    let response: Response;
    try {
      response = await deps.fetch(url.href, {
        method: 'GET',
        redirect: 'manual',
        headers: { accept: options.accept, 'user-agent': USER_AGENT },
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch (error) {
      const timedOut =
        error instanceof DOMException &&
        (error.name === 'TimeoutError' || error.name === 'AbortError');
      throw new SafeFetchError(
        timedOut ? 'timeout' : 'network_error',
        timedOut ? 'request timed out' : 'request failed',
        { cause: error },
      );
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new SafeFetchError('redirect_not_allowed', 'redirects are not followed');
    }
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new SafeFetchError('bad_status', `unexpected HTTP status ${String(response.status)}`);
    }
    const contentType =
      (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (!options.acceptContentTypes.includes(contentType)) {
      await response.body?.cancel();
      throw new SafeFetchError(
        'bad_content_type',
        `unexpected content type ${contentType || '(none)'}`,
      );
    }
    return { body: await readCapped(response, options.maxBytes), contentType };
  };
}
