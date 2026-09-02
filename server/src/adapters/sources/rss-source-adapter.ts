import Parser from 'rss-parser';
import { BaseSourceAdapter, type ParsedItem } from '../../core/services/base-source-adapter';

const parser = new Parser();

/**
 * One class for every RSS feed — bursa.ro today, zf.ro/profit.ro/etc. once
 * their feeds are confirmed live (see `markets/ro/sources.ts`). Adding a feed
 * is a `SourceConfig` entry with `type: 'rss'`, never a new subclass; that's
 * the whole point of the Template Method in `BaseSourceAdapter`.
 */
export class RssSourceAdapter extends BaseSourceAdapter {
  protected async parse(raw: string): Promise<ParsedItem[]> {
    const feed = await parser.parseString(raw);
    const items: ParsedItem[] = [];

    for (const entry of feed.items) {
      const url = entry.link;
      const title = entry.title;
      const publishedAt = parseFeedDate(entry.isoDate ?? entry.pubDate);

      if (!url || !title || !publishedAt) {
        this.logger.warn('dropping RSS entry missing link, title, or a parseable date', {
          link: entry.link,
          title: entry.title,
          pubDate: entry.pubDate,
        });
        continue;
      }

      items.push({
        url,
        title,
        body: entry.contentSnippet ?? entry.content ?? entry.summary ?? '',
        publishedAt,
      });
    }

    return items;
  }
}

function parseFeedDate(value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
