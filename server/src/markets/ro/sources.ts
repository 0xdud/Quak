import type { SourceConfig } from '@bvb/shared';

/**
 * The RO source list, ported from `bvb-plan-simple.md`'s `sources.json`.
 * Only `bursa` is confirmed live (curled and read); everything else is a
 * named target from the plan whose endpoint hasn't been found yet — finding
 * one is T1.3 (RSS adapter) or T1.9/T1.10 (government/EU sources), not this
 * task. Seeding deliberately only picks up `discovered: true` entries, so a
 * planned source can sit here as documentation without risking a fetch
 * against a URL nobody has verified.
 */
export const roSources: SourceConfig[] = [
  {
    id: 'bursa',
    name: 'Bursa',
    type: 'rss',
    url: 'https://www.bursa.ro/rss',
    region: 'RO',
    discovered: true,
  },
  {
    id: 'zf-burse',
    name: 'Ziarul Financiar — burse & fonduri mutuale',
    region: 'RO',
    discovered: false,
    note: 'Feed URL from an older public list; not curled since — verify before trusting it.',
  },
  {
    id: 'zf-companii',
    name: 'Ziarul Financiar — companii',
    region: 'RO',
    discovered: false,
    note: 'Feed URL from an older public list; not curled since — verify before trusting it.',
  },
  {
    id: 'zf-banci',
    name: 'Ziarul Financiar — banci si asigurari',
    region: 'RO',
    discovered: false,
    note: 'Feed URL from an older public list; not curled since — verify before trusting it.',
  },
  {
    id: 'bvb-reports',
    name: 'BVB current reports',
    region: 'RO',
    discovered: false,
    note: 'HTML scrape target, no RSS. Needs the page structure (T1.4) before a selector can be written.',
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
