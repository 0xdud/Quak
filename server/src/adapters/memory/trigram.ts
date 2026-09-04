/**
 * A small approximation of pg_trgm's `similarity()`, for the in-memory
 * `ItemRepository` fake only — Dice coefficient over character trigrams. Not
 * bit-compatible with Postgres (padding, tokenization, and now punctuation
 * handling all differ — `@bvb/shared`'s `normalizeText` strips punctuation,
 * the real `immutable_unaccent(lower(title))` generated column doesn't).
 * Good enough to exercise title-dedup logic in tests without a database; the
 * real behavior is verified against Postgres directly, not re-derived here.
 *
 * Reusing the shared normalizer here (rather than this file's own copy,
 * which is what used to be here) is exactly T2.2's DRY discipline — "one
 * diacritic-normalization function, used by resolver, search, and dedup."
 */
export { normalizeText as normalizeTitle } from '@bvb/shared';

function trigrams(value: string): Set<string> {
  const padded = `  ${value} `;
  const grams = new Set<string>();
  for (let i = 0; i < padded.length - 2; i++) grams.add(padded.slice(i, i + 3));
  return grams;
}

export function trigramSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const gramsA = trigrams(a);
  const gramsB = trigrams(b);
  if (gramsA.size === 0 || gramsB.size === 0) return 0;
  let shared = 0;
  for (const gram of gramsA) if (gramsB.has(gram)) shared++;
  return (2 * shared) / (gramsA.size + gramsB.size);
}
