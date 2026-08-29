import type { Issuer } from '@bvb/shared';

/**
 * A small starter set, enough to exercise the pipeline end to end — not the
 * curated BET-20 list with ISINs and alias arrays that T2.1 is responsible
 * for. `RO_MACRO` isn't listed here: `db/seed.ts` derives every market's
 * macro pseudo-ticker from `MarketConfig.macroSymbol` directly, so it isn't
 * duplicated in this array too.
 */
export const roIssuers: Issuer[] = [
  { symbol: 'SNP', name: 'OMV Petrom', sector: 'energy', stateControlled: false, market: 'RO', isMacro: false, active: true },
  { symbol: 'SNG', name: 'Romgaz', sector: 'energy', stateControlled: true, market: 'RO', isMacro: false, active: true },
  { symbol: 'H2O', name: 'Hidroelectrica', sector: 'energy', stateControlled: true, market: 'RO', isMacro: false, active: true },
  { symbol: 'TGN', name: 'Transgaz', sector: 'energy', stateControlled: true, market: 'RO', isMacro: false, active: true },
  { symbol: 'TEL', name: 'Transelectrica', sector: 'energy', stateControlled: true, market: 'RO', isMacro: false, active: true },
  { symbol: 'TLV', name: 'Banca Transilvania', sector: 'banking', stateControlled: false, market: 'RO', isMacro: false, active: true },
  { symbol: 'BRD', name: 'BRD - Groupe Societe Generale', sector: 'banking', stateControlled: false, market: 'RO', isMacro: false, active: true },
];
