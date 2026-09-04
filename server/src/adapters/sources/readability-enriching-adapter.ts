import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';
import type { RawItem } from '@bvb/shared';
import type { Fetcher, ItemRepository, Logger, SourceAdapter } from '../../core/ports';

/**
 * Below this many characters, extraction is treated as "nothing usable"
 * rather than a genuine (if short) article — mirrors `PdfEnrichingAdapter`'s
 * threshold, but set higher: an RSS snippet the extraction would otherwise
 * replace is often itself 100-200 characters, so a low bar could swap a
 * perfectly fine snippet for a worse, barely-longer extraction.
 */
const MIN_EXTRACTED_TEXT_LENGTH = 200;

interface ArticleExtractor {
  (html: string, url: string): { textContent: string | null | undefined } | null;
}

function readabilityExtract(html: string, url: string): { textContent: string | null | undefined } | null {
  const dom = new JSDOM(html, { url });
  return new Readability(dom.window.document).parse();
}

/**
 * Decorator: wraps any `SourceAdapter`. An RSS feed's `<description>` is
 * usually one or two teaser sentences — fine for a headline, not enough for
 * the classifier (T4.1) to synthesize across sources the way the plan
 * intends. For every item, fetches the article's own page and replaces
 * `body` with Readability's extracted text, the same "boilerplate stripped,
 * just the article" extraction Firefox's reader view uses.
 *
 * Mirrors `PdfEnrichingAdapter`'s shape deliberately: skip already-seen
 * URLs, keep the original body on any failure or too-short extraction,
 * never fail the batch for one bad item.
 */
export class ReadabilityEnrichingAdapter implements SourceAdapter {
  readonly id: string;

  constructor(
    private readonly inner: SourceAdapter,
    private readonly fetcher: Fetcher,
    private readonly logger: Logger,
    private readonly itemRepository: Pick<ItemRepository, 'filterUnseenUrls'>,
    /** Injected so tests don't need a real JSDOM parse of hand-built HTML for every case. */
    private readonly extractArticle: ArticleExtractor = readabilityExtract,
  ) {
    this.id = inner.id;
  }

  async fetch(): Promise<RawItem[]> {
    const items = await this.inner.fetch();
    const unseenUrls = await this.itemRepository.filterUnseenUrls(items.map((item) => item.url));
    return Promise.all(items.map((item) => (unseenUrls.has(item.url) ? this.enrich(item) : item)));
  }

  private async enrich(item: RawItem): Promise<RawItem> {
    try {
      const result = await this.fetcher.fetch({ url: item.url, sourceId: item.source });
      if (result.notModified || !result.body) return item;

      const article = this.extractArticle(result.body, item.url);
      const text = article?.textContent?.trim();
      if (!text || text.length < MIN_EXTRACTED_TEXT_LENGTH) {
        this.logger.warn('readability extraction yielded too little text — keeping the feed snippet', {
          url: item.url,
          extractedLength: text?.length ?? 0,
        });
        return item;
      }

      return { ...item, body: text };
    } catch (error) {
      this.logger.warn('article page fetch/extraction failed — keeping the feed snippet', {
        url: item.url,
        error: (error as Error).message,
      });
      return item;
    }
  }
}
