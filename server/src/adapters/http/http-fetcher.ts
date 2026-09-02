import { request } from 'undici';
import { FetchError, PermanentError } from '../../core/errors';
import type { Fetcher, FetchRequest, FetchResult } from '../../core/ports';
import { decodeBody } from './decode-body';

/**
 * The innermost `Fetcher` — one real HTTP request, undici under the hood.
 * Every politeness concern (robots, rate limiting, retry, conditional
 * headers) is a decorator around this; this class only knows how to turn a
 * `FetchRequest` into headers and a `FetchResult` back out.
 *
 * 404/410 are `PermanentError` — retrying a URL that doesn't exist wastes the
 * retry budget on something that will never succeed. Everything else non-2xx
 * (429, 5xx) is `FetchError` (transient) — worth another attempt.
 */
export class HttpFetcher implements Fetcher {
  constructor(
    private readonly userAgent: string,
    private readonly timeoutMs = 15_000,
    private readonly maxRedirections = 5,
  ) {}

  async fetch(req: FetchRequest): Promise<FetchResult> {
    const headers: Record<string, string> = { 'user-agent': this.userAgent, accept: '*/*' };
    if (req.etag) headers['if-none-match'] = req.etag;
    if (req.lastModified) headers['if-modified-since'] = req.lastModified;

    let response;
    try {
      response = await request(req.url, {
        method: 'GET',
        headers,
        headersTimeout: this.timeoutMs,
        bodyTimeout: this.timeoutMs,
        // undici does not follow redirects by default — discovered when
        // economica.net's 301 (/rss -> /feed) silently came back as an empty
        // 301 response instead of the feed. Several real RO sources redirect.
        maxRedirections: this.maxRedirections,
      });
    } catch (error) {
      throw new FetchError(`network error fetching ${req.url}: ${(error as Error).message}`, req.sourceId, {
        cause: error,
      });
    }

    const { statusCode, headers: responseHeaders } = response;

    if (statusCode === 304) {
      return { status: statusCode, body: '', notModified: true };
    }

    if (statusCode === 404 || statusCode === 410) {
      await response.body.dump();
      throw new PermanentError(`${statusCode} fetching ${req.url} — will not retry`);
    }

    if (statusCode >= 300) {
      // >=400 is a real error; a lingering 3xx here means the redirect chain
      // wasn't resolved to a final page within maxRedirections.
      await response.body.dump();
      throw new FetchError(`HTTP ${statusCode} fetching ${req.url}`, req.sourceId);
    }

    const buffer = Buffer.from(await response.body.arrayBuffer());
    const contentType = firstHeader(responseHeaders['content-type']);
    // Decoded unconditionally, even for binary content (a PDF) — wasted work
    // in that case, but harmless, since `decodeBody` never throws. Binary
    // consumers (`PdfEnrichingAdapter`) must use `bodyBuffer`, not this.
    const body = decodeBody(buffer, contentType);
    const etag = firstHeader(responseHeaders['etag']);
    const lastModified = firstHeader(responseHeaders['last-modified']);

    return { status: statusCode, body, bodyBuffer: buffer, contentType, notModified: false, etag, lastModified };
  }
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
