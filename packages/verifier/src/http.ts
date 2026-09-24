/**
 * Bounded HTTP GET helpers. Failures are thrown as FetchFailure and mapped to `feed_unavailable`.
 */
export class FetchFailure extends Error {
  override readonly name = 'FetchFailure';
}

export interface FetchedText {
  readonly status: 200 | 304;
  readonly body: string;
  readonly etag: string | null;
}

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? 'NaN');
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw new FetchFailure(`response larger than ${String(maxBytes)} bytes`);
  }
  if (response.body === null) {
    return '';
  }
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) {
      break;
    }
    total += chunk.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new FetchFailure(`response larger than ${String(maxBytes)} bytes`);
    }
    chunks.push(chunk.value);
  }
  const all = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return decoder.decode(all);
  } catch {
    throw new FetchFailure('response is not valid UTF-8');
  }
}

/** GET with timeout, size cap and optional If-None-Match. */
export async function getText(
  fetchImpl: typeof fetch,
  url: string,
  options: { readonly timeoutMs: number; readonly maxBytes: number; readonly etag?: string | null },
): Promise<FetchedText> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers:
        options.etag === undefined || options.etag === null
          ? {}
          : { 'if-none-match': options.etag },
      redirect: 'error',
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch (error) {
    throw new FetchFailure(
      `request to ${url} failed: ${error instanceof Error ? error.name : 'unknown error'}`,
    );
  }
  if (response.status === 304) {
    await response.body?.cancel();
    return { status: 304, body: '', etag: options.etag ?? null };
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new FetchFailure(`GET ${url} returned HTTP ${String(response.status)}`);
  }
  return {
    status: 200,
    body: await readCapped(response, options.maxBytes),
    etag: response.headers.get('etag'),
  };
}
