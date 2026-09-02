import type { Fetcher, FetchRequest, FetchResult } from '../../core/ports';

export interface ConditionalCacheEntry {
  etag?: string;
  lastModified?: string;
}

/**
 * Where `ConditionalFetcher` remembers the last ETag/Last-Modified per URL.
 * The in-memory default below is fine for a single long-running process; T1.6
 * can swap in a `sources`-table-backed implementation (same interface) so a
 * restart doesn't lose every conditional value and re-fetch everything once.
 */
export interface ConditionalCache {
  get(url: string): ConditionalCacheEntry | undefined;
  set(url: string, entry: ConditionalCacheEntry): void;
}

export class InMemoryConditionalCache implements ConditionalCache {
  private readonly entries = new Map<string, ConditionalCacheEntry>();

  get(url: string): ConditionalCacheEntry | undefined {
    return this.entries.get(url);
  }

  set(url: string, entry: ConditionalCacheEntry): void {
    this.entries.set(url, entry);
  }
}

/**
 * Fills in `etag`/`lastModified` on the outgoing request from whatever was
 * seen last time this URL was fetched, and remembers whatever comes back.
 * The actual `If-None-Match`/`If-Modified-Since` header names and the 304
 * interpretation live in `HttpFetcher` — this decorator only owns the
 * remembering.
 */
export class ConditionalFetcher implements Fetcher {
  constructor(
    private readonly inner: Fetcher,
    private readonly cache: ConditionalCache = new InMemoryConditionalCache(),
  ) {}

  async fetch(request: FetchRequest): Promise<FetchResult> {
    const cached = this.cache.get(request.url);
    const result = await this.inner.fetch({
      ...request,
      etag: request.etag ?? cached?.etag,
      lastModified: request.lastModified ?? cached?.lastModified,
    });

    if (!result.notModified && (result.etag || result.lastModified)) {
      this.cache.set(request.url, { etag: result.etag, lastModified: result.lastModified });
    }

    return result;
  }
}
