import type { RawItem } from '@bvb/shared';
import { ParseError } from '../errors';
import type { Fetcher, FetchResult, Logger, SourceAdapter } from '../ports';

/** What a subclass's `parse()` extracts from raw fetched content — before URL resolution, trimming, or `source` tagging. */
export interface ParsedItem {
  url: string;
  title: string;
  body: string;
  publishedAt: Date;
}

/**
 * Template Method: `fetch()` is `fetchRaw() -> parse() -> normalize() ->
 * deduplicateByUrl()`, fixed for every source. A concrete adapter (RSS, HTML,
 * eventually an API) overrides `parse()` only — everything else here is
 * genuinely the same regardless of what's being parsed, which is the whole
 * point of pulling it out once instead of repeating it per source.
 *
 * Depends only on the `Fetcher` and `Logger` ports, so it lives in `core/`
 * rather than `adapters/` — no concrete subclass exists yet to need cheerio
 * or rss-parser, but when one does, it'll `extends BaseSourceAdapter` from
 * an `adapters/` module the same way any adapter depends on core.
 */
export abstract class BaseSourceAdapter implements SourceAdapter {
  protected readonly logger: Logger;

  constructor(
    readonly id: string,
    protected readonly url: string,
    private readonly fetcher: Fetcher,
    logger: Logger,
  ) {
    this.logger = logger.child({ source: id });
  }

  async fetch(): Promise<RawItem[]> {
    const result = await this.fetchRaw();
    if (result.notModified) {
      this.logger.debug('not modified, skipping parse');
      return [];
    }

    const parsed = await this.parseSafely(result.body);
    const normalized = this.normalize(parsed);
    const deduplicated = this.deduplicateByUrl(normalized);

    this.logger.info('fetched', {
      parsed: parsed.length,
      normalized: normalized.length,
      deduplicated: deduplicated.length,
    });
    return deduplicated;
  }

  protected fetchRaw(): Promise<FetchResult> {
    return this.fetcher.fetch({ url: this.url, sourceId: this.id });
  }

  /**
   * The one method a concrete adapter must implement — raw fetched content
   * in, structured items out. Allowed to be async: cheerio parsing is
   * synchronous, but `rss-parser`'s `parseString` isn't, and a later PDF
   * extraction step (T1.5) won't be either.
   */
  protected abstract parse(raw: string): ParsedItem[] | Promise<ParsedItem[]>;

  private async parseSafely(raw: string): Promise<ParsedItem[]> {
    try {
      return await this.parse(raw);
    } catch (error) {
      if (error instanceof ParseError) throw error;
      throw new ParseError(`failed to parse content from ${this.id}: ${(error as Error).message}`, this.id, {
        cause: error,
      });
    }
  }

  /**
   * Resolves relative URLs against the source's own URL, tags every item
   * with `source: this.id`, and drops anything missing a title or a URL that
   * won't resolve. A concrete adapter's `parse()` never needs to know any of
   * this — it just returns what it read off the page.
   */
  protected normalize(items: ParsedItem[]): RawItem[] {
    const normalized: RawItem[] = [];
    for (const item of items) {
      const url = this.resolveUrl(item.url);
      const title = item.title.trim();
      if (!url || !title) {
        this.logger.warn('dropping item missing a resolvable url or title', { rawUrl: item.url });
        continue;
      }
      normalized.push({ url, title, body: item.body.trim(), source: this.id, publishedAt: item.publishedAt });
    }
    return normalized;
  }

  private resolveUrl(rawUrl: string): string | null {
    try {
      return new URL(rawUrl, this.url).toString();
    } catch {
      return null;
    }
  }

  /**
   * Dedup *within this one fetch's results* — the same story linked twice on
   * one page, or an RSS feed with a repeated `<item>`. Distinct from the
   * persistent `ON CONFLICT (url) DO NOTHING` dedup against everything ever
   * seen, which is `ItemRepository.insertNew`'s job downstream.
   */
  protected deduplicateByUrl(items: RawItem[]): RawItem[] {
    const seen = new Map<string, RawItem>();
    for (const item of items) {
      if (!seen.has(item.url)) seen.set(item.url, item);
    }
    return [...seen.values()];
  }
}
