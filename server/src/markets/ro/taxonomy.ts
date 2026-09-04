import type { NewsCategory } from '@bvb/shared';

/**
 * T4.2: the plan's own granular list, verbatim. `NewsCategory` is
 * market-defined (see its doc in `@bvb/shared`), so this is the only place
 * that needs to change to add, rename, or remove a category — the prompt
 * template in `AnthropicAnalyst` just injects `market.taxonomy`, and
 * validation checks model output against this same array, not a hardcoded
 * list of its own.
 *
 * `other` is the one addition beyond the plan's list: `category` is a
 * required field in every classification, so the model needs a valid answer
 * even for a genuinely well-formed RO story that doesn't fit any of the nine
 * specific buckets below — without it, an ill-fitting story either gets
 * force-fit into the nearest category or fails validation for no good reason.
 */
export const roTaxonomy: NewsCategory[] = [
  'earnings',
  'dividend',
  'AGA',
  'M&A',
  'regulatory',
  'fiscal_policy',
  'tariff_decision',
  'litigation',
  'management_change',
  'capital_increase',
  'other',
];
