import type { SourceConfig } from '@bvb/shared';

/**
 * The RO source list, ported from `bvb-plan-simple.md`'s `sources.json`.
 * `bursa-titluri`/`bursa-capital`/`zf-burse`/`zf-companii`/`zf-banci`/`profit`/
 * `economica` are confirmed live — curled and actually parsed end to end
 * through `RssSourceAdapter` (2026-08-30). Everything else is a named target
 * from the plan whose endpoint hasn't been found yet — finding one is
 * T1.9/T1.10 (government/EU sources), not this task. Seeding deliberately
 * only picks up `discovered: true` entries, so a planned source can sit here
 * as documentation without risking a fetch against a URL nobody has verified.
 *
 * `priority` (T3.3): `bvb-reports` is the issuers' own regulatory filings —
 * `official`. Every RSS feed here is a newspaper or news site reporting on
 * events, not the primary source — `press`.
 */
export const roSources: SourceConfig[] = [
  {
    id: 'bursa-titluri',
    name: 'Bursa — titlurile zilei',
    type: 'rss',
    url: 'https://www.bursa.ro/titluri-bursa.xml',
    region: 'RO',
    discovered: true,
    priority: 'press',
  },
  {
    id: 'bursa-capital',
    name: 'Bursa — piata de capital',
    type: 'rss',
    url: 'https://www.bursa.ro/piata-capital-bursa.xml',
    region: 'RO',
    discovered: true,
    priority: 'press',
  },
  {
    id: 'zf-burse',
    name: 'Ziarul Financiar — burse & fonduri mutuale',
    type: 'rss',
    url: 'https://www.zf.ro/rss/burse-fonduri-mutuale',
    region: 'RO',
    discovered: true,
    priority: 'press',
  },
  {
    id: 'zf-companii',
    name: 'Ziarul Financiar — companii',
    type: 'rss',
    url: 'https://www.zf.ro/rss/companii',
    region: 'RO',
    discovered: true,
    priority: 'press',
  },
  {
    id: 'zf-banci',
    name: 'Ziarul Financiar — banci si asigurari',
    type: 'rss',
    url: 'https://www.zf.ro/rss/banci-si-asigurari',
    region: 'RO',
    discovered: true,
    priority: 'press',
  },
  {
    id: 'profit',
    name: 'Profit.ro',
    type: 'rss',
    url: 'https://www.profit.ro/rss',
    region: 'RO',
    discovered: true,
    priority: 'press',
  },
  {
    id: 'economica',
    name: 'Economica.net',
    type: 'rss',
    url: 'https://www.economica.net/rss',
    region: 'RO',
    discovered: true,
    priority: 'press',
  },
  {
    id: 'bvb-reports',
    name: 'BVB current reports (rapoarte si informari, toate emitentii)',
    type: 'html',
    url: 'https://bvb.ro/FinancialInstruments/SelectedData/CurrentReports',
    region: 'RO',
    discovered: true,
    priority: 'official',
    /**
     * JSON-encoded `BvbReportsSelectors` (see html-source-adapter.ts) — the
     * `sources` table has one `selector` text column, so a multi-field
     * selector set is serialized into it rather than needing a schema
     * change for a source shape that, so far, only BVB has.
     *
     * The page defaults to "Toate" (all segments) with no type filter, so
     * this one URL already covers every issuer's disclosures, not just one
     * company's — no per-issuer polling needed. Confirmed live 2026-09-02.
     */
    selector: JSON.stringify({
      row: '#gvv tbody tr',
      symbol: 'td:nth-child(1) a',
      company: 'td:nth-child(2)',
      description: 'td:nth-child(3)',
      date: 'td:nth-child(4)',
      docType: 'td:nth-child(5)',
      links: 'td:nth-child(6) a.aLinks',
    }),
  },
  {
    id: 'bnr',
    name: 'BNR — rate decisions & comunicate',
    region: 'RO',
    discovered: false,
    note: 'Endpoint not found; likely needs a cheerio scraper, not RSS.',
  },
  {
    id: 'anre',
    name: 'ANRE — energy tariffs',
    region: 'RO',
    discovered: false,
    note: 'Endpoint not found; likely needs a cheerio scraper, not RSS.',
  },
  {
    id: 'gov-ro',
    name: 'gov.ro — OUG, hotarari',
    region: 'RO',
    discovered: false,
    note: 'Endpoint not found; likely needs a cheerio scraper, not RSS.',
  },
  {
    id: 'mfinante',
    name: 'Ministerul Finantelor',
    region: 'RO',
    discovered: false,
    note: 'Endpoint not found; likely needs a cheerio scraper, not RSS.',
  },
  {
    id: 'asf',
    name: 'ASF',
    region: 'RO',
    discovered: false,
    note: 'Endpoint not found; likely needs a cheerio scraper, not RSS.',
  },
  {
    id: 'ec-press',
    name: 'European Commission press corner',
    region: 'EU',
    discovered: false,
    note: 'Plan expects this one has RSS — needs the DG filter (ECFIN/ENER/COMP/FISMA/CLIMA) worked out too.',
  },
  {
    id: 'consilium',
    name: 'Council of the EU — ECOFIN outcomes',
    region: 'EU',
    discovered: false,
    note: 'Endpoint not found.',
  },
  {
    id: 'ecb',
    name: 'ECB — rate decisions',
    region: 'EU',
    discovered: false,
    note: 'Endpoint not found.',
  },
  {
    id: 'acer',
    name: 'ACER — energy regulator',
    region: 'EU',
    discovered: false,
    note: 'Endpoint not found.',
  },
  {
    id: 'eurlex-ojl',
    name: 'EUR-Lex — Official Journal L series',
    region: 'EU',
    discovered: false,
    note: 'Plan expects this one has RSS — needs verifying.',
  },
];
