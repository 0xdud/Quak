/**
 * The one diacritic-folding / matching normalizer, imported everywhere text
 * needs to be compared loosely: the entity resolver (alias matching), the
 * in-memory item repository's title-similarity dedup fake, and eventually
 * client-side issuer search. One function, one place — a second copy
 * drifting out of sync with this one is exactly the DRY failure mode this
 * file exists to prevent.
 *
 * Handles the Romanian comma-below vs cedilla trap: "ș" (U+0219, the correct
 * modern form) and "ş" (U+015F, the legacy Windows-1252/early-Unicode-era
 * form still common in older text and some fonts) look identical but are
 * different codepoints. Both decompose under NFD to "s" plus a combining
 * mark (U+0326 comma-below or U+0327 cedilla respectively) — stripping all
 * combining marks folds both to the same base letter, so "Ștefan" and
 * "Ştefan" normalize identically. Same for ț/ţ.
 */
export function normalizeText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
