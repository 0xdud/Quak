import type { DiscoveredSourceConfig } from '@bvb/shared';
import { PermanentError } from '../../core/errors';
import type { Fetcher, ItemRepository, Logger, SourceAdapter } from '../../core/ports';
import { HtmlSourceAdapter, type BvbReportsSelectors } from './html-source-adapter';
import { PdfEnrichingAdapter } from './pdf-enriching-adapter';
import { ReadabilityEnrichingAdapter } from './readability-enriching-adapter';
import { RssSourceAdapter } from './rss-source-adapter';

export interface SourceFactoryDeps {
  fetcher: Fetcher;
  logger: Logger;
  itemRepository: Pick<ItemRepository, 'filterUnseenUrls'>;
}

/**
 * `SourceConfig.type` -> concrete `SourceAdapter`. The one place that has to
 * know every adapter class exists — the scheduler and everything else only
 * ever sees the `SourceAdapter` port, so adding a new type here is the
 * entire integration.
 */
export function createSourceAdapter(config: DiscoveredSourceConfig, deps: SourceFactoryDeps): SourceAdapter {
  switch (config.type) {
    case 'rss': {
      const rss = new RssSourceAdapter(config.id, config.url, deps.fetcher, deps.logger);
      return new ReadabilityEnrichingAdapter(rss, deps.fetcher, deps.logger, deps.itemRepository);
    }

    case 'html': {
      if (!config.selector) {
        throw new PermanentError(`html source "${config.id}" has no selector configured`);
      }
      const selectors = JSON.parse(config.selector) as BvbReportsSelectors;
      const html = new HtmlSourceAdapter(config.id, config.url, selectors, deps.fetcher, deps.logger);
      return new PdfEnrichingAdapter(html, deps.fetcher, deps.logger, deps.itemRepository);
    }

    case 'api':
      throw new PermanentError(`no adapter implemented yet for source type "api" (source: ${config.id})`);
  }
}
