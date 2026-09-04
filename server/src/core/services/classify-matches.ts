import type { EntityMatch } from '@bvb/shared';

export type ReviewReason = 'low_confidence' | 'too_many_matches';

export interface AmbiguityPolicy {
  /** Below this, an individual match is quarantined for review rather than auto-accepted. */
  minConfidence: number;
  /**
   * More distinct issuers matched on one item than this reads as a
   * market-wide roundup ("Bursa câştigă 1,2%..." naming half a dozen movers
   * in passing), not genuine per-company news — the whole set is quarantined
   * rather than auto-tagging an item to issuers it isn't really "about".
   */
  maxAutoAcceptMatches: number;
}

/**
 * `aliasInflected` (0.75, the loosest tier `AliasMatchResolver` produces) is
 * quarantined by default; everything at or above an inflected-name match
 * (0.85) is trusted. See `entity-resolver.ts`'s `CONFIDENCE` table for where
 * these tiers come from.
 */
export const DEFAULT_AMBIGUITY_POLICY: AmbiguityPolicy = {
  minConfidence: 0.85,
  maxAutoAcceptMatches: 3,
};

export interface ClassifiedMatches {
  /** Safe to tag the item with directly, no human in the loop. */
  accepted: EntityMatch[];
  /** Empty unless something needs a human look — at most one entry per call, covering every quarantined candidate. */
  review: Array<{ matches: EntityMatch[]; reason: ReviewReason }>;
}

/**
 * Turns one item's raw `EntityResolver.resolve()` output into "what's safe
 * to tag automatically" vs. "what a human should confirm" — the plan's own
 * "multi-match items, low-confidence quarantine" split. Resolving the
 * ambiguity itself (a person acting on the review queue) is out of scope
 * here; this only decides what needs that attention.
 */
export function classifyMatches(matches: EntityMatch[], policy: AmbiguityPolicy = DEFAULT_AMBIGUITY_POLICY): ClassifiedMatches {
  if (matches.length === 0) return { accepted: [], review: [] };

  if (matches.length > policy.maxAutoAcceptMatches) {
    return { accepted: [], review: [{ matches, reason: 'too_many_matches' }] };
  }

  const accepted: EntityMatch[] = [];
  const lowConfidence: EntityMatch[] = [];
  for (const match of matches) {
    if (match.confidence >= policy.minConfidence) accepted.push(match);
    else lowConfidence.push(match);
  }

  const review = lowConfidence.length > 0 ? [{ matches: lowConfidence, reason: 'low_confidence' as const }] : [];
  return { accepted, review };
}
