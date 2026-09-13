import * as cheerio from 'cheerio';
import type { Fetcher, Logger } from '../../core/ports';
import { BaseSourceAdapter, type ParsedItem } from '../../core/services/base-source-adapter';
import { parseBvbDate } from './parse-ro-date';

/**
 * Column selectors for one report row, relative to `row`. Kept specific to
 * the BVB current-reports table shape rather than a general-purpose scraping
 * DSL — there's exactly one HTML source today, and a second one with a
 * different shape is a reason to widen this, not a reason to guess at the
 * abstraction now.
 */
export interface BvbReportsSelectors {
  /** Selects every report `<tr>`. */
  row: string;
  /** The `<a>` whose text is the ticker symbol, e.g. `td:nth-child(1) a`. */
  symbol: string;
  /** The company name cell. */
  company: string;
  /**
   * The cell carrying the report title. BVB renders this as either a plain
   * `<span>` or a clickable `<input>` (for reports needing a popup) — but
   * both cases carry the same text in this cell's `data-search` attribute,
   * so reading the attribute avoids branching on which one it is.
   */
  description: string;
  /** The `DD.MM.YYYY HH:mm` publication timestamp cell. */
  date: string;
  /** The report category cell (e.g. "Info financiare", "Altele"). */
  docType: string;
  /** Every attachment `<a>`; the first is used as the item's URL (RO version consistently comes before EN in BVB's markup). */
  links: string;
}

/**
 * BVB's current-reports table already gives us the ticker directly and
 * reliably — far better than inferring it from free text the way press
 * articles require. `RawItem`/`ParsedItem` have no dedicated symbol field
 * yet (T4.x's classifier is what will eventually want one), so for now the
 * symbol is folded into the title as `"SYMBOL - description"`, which at
 * least means the classifier reads it as directly-named rather than having
 * to infer it.
 *
 * A blank symbol is not treated as missing data: BVB genuinely has no
 * per-instrument row for some notices (Fidelis state-bond issuance results,
 * a structured-product administrator's rollover/barrier update) — the
 * description, date, and link are all still real. These are left for the
 * classifier to judge relevance on its own text, the same way it already
 * does for press items that name no ticker outright: a state-bond result is
 * genuine `RO_MACRO` news, a routine turbo-certificate barrier update comes
 * back `tickers: []` and gets dropped as noise. Neither case needs a
 * heuristic here.
 */
export class HtmlSourceAdapter extends BaseSourceAdapter {
  constructor(
    id: string,
    url: string,
    private readonly selectors: BvbReportsSelectors,
    fetcher: Fetcher,
    logger: Logger,
  ) {
    super(id, url, fetcher, logger);
  }

  protected parse(raw: string): ParsedItem[] {
    const $ = cheerio.load(raw);
    const items: ParsedItem[] = [];

    $(this.selectors.row).each((_, row) => {
      const $row = $(row);
      const symbol = $row.find(this.selectors.symbol).first().text().trim();
      const company = $row.find(this.selectors.company).first().text().trim();
      const description = $row.find(this.selectors.description).first().attr('data-search')?.trim();
      const docType = $row.find(this.selectors.docType).first().text().trim();
      const publishedAt = parseBvbDate($row.find(this.selectors.date).first().text());
      const link = $row.find(this.selectors.links).first().attr('href');

      if (!description || !publishedAt || !link) {
        this.logger.warn('dropping BVB report row missing description, date, or a link', {
          symbol,
          hasDescription: Boolean(description),
          hasDate: Boolean(publishedAt),
          hasLink: Boolean(link),
        });
        return;
      }

      items.push({
        url: link,
        title: symbol ? `${symbol} - ${description}` : description,
        body: docType ? (company ? `${company} (${docType})` : docType) : company,
        publishedAt,
      });
    });

    return items;
  }
}
