import type { EntityMatch, Issuer } from '@bvb/shared';
import { normalizeText } from '@bvb/shared';
import type { EntityResolver } from '../ports';

/**
 * How many extra letters a Romanian inflectional ending may add, appended
 * onto an otherwise-intact matched name/alias, before the word boundary —
 * "Petrom" -> "Petromul" (definite article added onto a consonant-ending
 * stem), "Romgaz" -> "Romgazul". This only covers pure suffixation.
 *
 * Two things it deliberately does NOT cover, both left as known
 * simplifications rather than attempted and risked getting wrong:
 *  - Stem-replacing inflection on feminine "-a"-ending names — "Electrica"
 *    genitive/dative is "Electricii" (the final "-a" is replaced, not
 *    extended), which this suffix-only approach can't match without also
 *    loosening the pattern enough to false-positive on unrelated words like
 *    "electrician". Only the exact nominative form matches for these names.
 *  - Inflection on an earlier word of a multi-word alias — "Banca
 *    Transilvania" inflected as "Băncii Transilvania" won't match, since the
 *    suffix tolerance is only applied after the alias's last word.
 */
const MAX_INFLECTION_SUFFIX_LENGTH = 3;

const CONFIDENCE = {
  nameExact: 1.0,
  nameInflected: 0.85,
  aliasExact: 0.9,
  aliasInflected: 0.75,
} as const;

/**
 * Matches issuer names/aliases against text by normalized, word-boundary-
 * aware substring search — never a bare substring match. That distinction is
 * exactly what keeps a person or place merely *named* "Transilvania" from
 * resolving to Banca Transilvania (TLV): "Transilvania" alone was
 * deliberately never added as one of TLV's aliases (only "Banca
 * Transilvania", "BT", and "banca clujeană" were) and this resolver only
 * ever matches configured names/aliases — it does not do free NLP-style
 * entity extraction that could invent a match on its own.
 *
 * Word-boundary matching also rules out the more mechanical false-positive
 * risk: "Electrica" (EL) must not match inside "Hidroelectrica" (H2O) — with
 * both normalized to plain ASCII first, `\b` correctly refuses to fire in
 * the middle of one unbroken word.
 */
export class AliasMatchResolver implements EntityResolver {
  private readonly regexCache = new Map<string, { exact: RegExp; inflected: RegExp }>();

  resolve(text: string, issuers: Issuer[]): EntityMatch[] {
    const normalizedText = normalizeText(text);
    if (!normalizedText) return [];

    const matches: EntityMatch[] = [];

    for (const issuer of issuers) {
      if (!issuer.active) continue;

      const best = this.bestMatchFor(normalizedText, issuer);
      if (best) matches.push({ symbol: issuer.symbol, confidence: best.confidence, matchedAlias: best.alias });
    }

    return matches;
  }

  private bestMatchFor(normalizedText: string, issuer: Issuer): { alias: string; confidence: number } | null {
    const candidates: Array<{ alias: string; exactConfidence: number; inflectedConfidence: number }> = [
      { alias: issuer.name, exactConfidence: CONFIDENCE.nameExact, inflectedConfidence: CONFIDENCE.nameInflected },
      ...issuer.aliases.map((alias) => ({
        alias,
        exactConfidence: CONFIDENCE.aliasExact,
        inflectedConfidence: CONFIDENCE.aliasInflected,
      })),
    ];

    let best: { alias: string; confidence: number } | null = null;
    for (const candidate of candidates) {
      const normalizedAlias = normalizeText(candidate.alias);
      if (!normalizedAlias) continue;

      const matchType = this.matchAlias(normalizedText, normalizedAlias);
      if (!matchType) continue;

      const confidence = matchType === 'exact' ? candidate.exactConfidence : candidate.inflectedConfidence;
      if (!best || confidence > best.confidence) best = { alias: candidate.alias, confidence };
    }

    return best;
  }

  private matchAlias(normalizedText: string, normalizedAlias: string): 'exact' | 'inflected' | null {
    let regexes = this.regexCache.get(normalizedAlias);
    if (!regexes) {
      const escaped = escapeRegExp(normalizedAlias);
      regexes = {
        exact: new RegExp(`\\b${escaped}\\b`, 'u'),
        inflected: new RegExp(`\\b${escaped}\\p{L}{1,${MAX_INFLECTION_SUFFIX_LENGTH}}\\b`, 'u'),
      };
      this.regexCache.set(normalizedAlias, regexes);
    }

    if (regexes.exact.test(normalizedText)) return 'exact';
    if (regexes.inflected.test(normalizedText)) return 'inflected';
    return null;
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
