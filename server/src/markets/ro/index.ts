import type { MarketConfig, TradingCalendar } from '@bvb/shared';
import { roIssuers } from './issuers';
import { roSources } from './sources';
import { roTaxonomy } from './taxonomy';

/**
 * BVB trading session, per build-prompts.md step 11 ("deliver 09:30, before
 * the 10:00 BVB open"). Unused until quiet-hours/alert-timing logic (T5.x)
 * needs it.
 */
const roCalendar: TradingCalendar = {
  tradingDays: [1, 2, 3, 4, 5],
  sessionStart: '10:00',
  sessionEnd: '17:30',
};

const config: MarketConfig = {
  id: 'RO',
  name: 'Romania',
  locale: 'ro',
  timezone: 'Europe/Bucharest',
  currency: 'RON',
  macroSymbol: 'RO_MACRO',
  sectorImpactCap: 6,
  sources: roSources,
  issuerSeed: roIssuers,
  taxonomy: roTaxonomy,
  tradingCalendar: roCalendar,
};

export default config;
