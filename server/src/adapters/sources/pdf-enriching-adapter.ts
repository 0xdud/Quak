import pdfParse from 'pdf-parse';
import type { RawItem } from '@bvb/shared';
import type { Fetcher, ItemRepository, Logger, SourceAdapter } from '../../core/ports';

/**
 * Below this many non-whitespace characters, extraction is treated as
 * "nothing usable" rather than a genuine (if short) document — mainly to
 * catch scanned PDFs, which come back as a handful of stray newlines.
 */
const MIN_EXTRACTED_TEXT_LENGTH = 20;

/**
 * Decorator: wraps any `SourceAdapter`. For every item whose URL looks like a
 * PDF, fetches it and replaces `body` with the extracted text — BVB current
 * reports are frequently just a headline plus a PDF attachment, and the PDF
 * is where the actual material information lives.
 *
 * Extraction legitimately comes back empty for a meaningful fraction of real
 * attachments: a scanned document (run through a photocopier, no embedded
 * text layer) has nothing for `pdf-parse` to find, and OCR is out of scope
 * here. That's not treated as a failure to retry — the item's original body
 * (whatever the inner adapter already put there) is kept unchanged instead.
 *
 * URLs already present in `ItemRepository` are skipped entirely (item passed
 * through unchanged) — the inner adapter typically re-lists everything still
 * visible on a page, not just what's new, so without this every poll would
 * re-fetch and re-parse PDFs whose enriched body will just be discarded by
 * `insertNew`'s conflict-do-nothing.
 */
export class PdfEnrichingAdapter implements SourceAdapter {
  readonly id: string;

  constructor(
    private readonly inner: SourceAdapter,
    private readonly fetcher: Fetcher,
    private readonly logger: Logger,
    /**
     * Used to skip enrichment for URLs already in `raw_items` — without this,
     * every poll would re-fetch and re-parse every PDF the inner adapter
     * still lists, even though `insertNew`'s `ON CONFLICT DO NOTHING` means
     * only the first sighting of a URL is ever kept.
     */
    private readonly itemRepository: Pick<ItemRepository, 'filterUnseenUrls'>,
    /**
     * Injected so tests can stub extraction without a real PDF byte stream —
     * a hand-built minimal PDF is surprisingly fragile (pdf.js's xref parser
     * rejects anything not byte-exact), and pdf-parse's own correctness is
     * already exercised against real BVB PDFs, not something this class
     * needs to re-verify.
     */
    private readonly parsePdf: (buffer: Buffer) => Promise<{ text: string }> = pdfParse,
  ) {
    this.id = inner.id;
  }

  async fetch(): Promise<RawItem[]> {
    const items = await this.inner.fetch();
    const pdfUrls = items.filter((item) => isPdfUrl(item.url)).map((item) => item.url);
    const unseenUrls = await this.itemRepository.filterUnseenUrls(pdfUrls);
    return Promise.all(items.map((item) => (unseenUrls.has(item.url) ? this.enrich(item) : item)));
  }

  private async enrich(item: RawItem): Promise<RawItem> {
    if (!isPdfUrl(item.url)) return item;

    try {
      const result = await this.fetcher.fetch({ url: item.url, sourceId: item.source });
      if (result.notModified || !result.bodyBuffer) return item;

      if (result.contentType && !result.contentType.toLowerCase().includes('application/pdf')) {
        this.logger.warn('url looked like a pdf but content-type disagreed, skipping extraction', {
          url: item.url,
          contentType: result.contentType,
        });
        return item;
      }

      const { text } = await this.parsePdf(result.bodyBuffer);
      const trimmed = text.trim();
      if (trimmed.length < MIN_EXTRACTED_TEXT_LENGTH) {
        this.logger.warn('pdf yielded no meaningful text (likely a scanned document) — keeping original body', {
          url: item.url,
          extractedLength: trimmed.length,
        });
        return item;
      }

      return { ...item, body: trimmed };
    } catch (error) {
      this.logger.warn('pdf fetch/extraction failed — keeping original body', {
        url: item.url,
        error: (error as Error).message,
      });
      return item;
    }
  }
}

function isPdfUrl(url: string): boolean {
  try {
    return new URL(url).pathname.toLowerCase().endsWith('.pdf');
  } catch {
    return false;
  }
}
