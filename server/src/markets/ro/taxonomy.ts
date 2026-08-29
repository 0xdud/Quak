import type { NewsCategory } from '@bvb/shared';

/**
 * Placeholder: the full shared `NewsCategory` union, since RO doesn't yet
 * classify into a proper subset of it. T4.2 owns the real taxonomy — the
 * granular one from the ported plan (earnings, dividend, AGA, M&A,
 * regulatory, fiscal_policy, tariff_decision, litigation, management_change,
 * capital_increase) doesn't match `NewsCategory` as it's typed today, and
 * reconciling that is a classifier-prompt decision, not a market-config one.
 */
export const roTaxonomy: NewsCategory[] = [
  'regulatory',
  'earnings',
  'macro',
  'fiscal',
  'energy',
  'banking',
  'competition',
  'other',
];
