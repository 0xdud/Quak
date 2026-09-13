import { APIError } from '@anthropic-ai/sdk';
import type Anthropic from '@anthropic-ai/sdk';
import type { ClusterAnalysisInput, ClusterClassificationResult, Issuer, Item, MarketConfig, NewsCategory, Sentiment, TickerLink } from '@bvb/shared';
import { PermanentError, TransientError } from '../../core/errors';
import type { ClusterAnalyst, UsageTracker } from '../../core/ports';

/** Cheapest tier — T4.1 is explicit this runs once per cluster, never per article, and that's the whole cost model. */
const MODEL = 'claude-haiku-4-5-20251001';
const MAX_OUTPUT_TOKENS = 1024;
/** JSON parse/validation failures get one retry — a single bad token from the model shouldn't drop a whole cluster. */
const MAX_ATTEMPTS = 2;

const SENTIMENTS = new Set<Sentiment>(['positive', 'neutral', 'negative']);
const LINKS = new Set<TickerLink>(['direct', 'sector']);

interface RawTicker {
  symbol: string;
  link: TickerLink;
  confidence: number;
}

interface RawAnalysis {
  category: NewsCategory;
  sentiment: Sentiment;
  impact: number;
  headline: string;
  pushSummary: string;
  cardSummary: string;
  detail: { whatHappened: string; whyItMatters: string; whatToWatch: string | null };
  tickers: RawTicker[];
}

/** Minimal shape this adapter actually calls — lets tests inject a stub without constructing a real `Anthropic` client. */
export interface AnthropicMessagesClient {
  messages: {
    create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
  };
}

/**
 * T4.1: relevance, entity resolution (including sector-inferred exposure),
 * categorization, and synthesis in a single Haiku call per cluster.
 *
 * `tickers: []` is the entire relevance engine (per the plan) — a caller
 * seeing an empty `tags` array on the returned `ClusterClassificationResult`
 * is expected to drop the cluster (`markDropped`) instead of persisting it.
 *
 * Per-ticker impact is capped in code, not trusted to the model:
 * `market.sectorImpactCap` is enforced here unconditionally for every
 * `link: 'sector'` hit, so a miscalibrated or manipulated model response can
 * never push a sector-inferred story past the cap the market config sets.
 */
export class AnthropicAnalyst implements ClusterAnalyst {
  constructor(
    private readonly client: AnthropicMessagesClient,
    /** Optional — a caller that doesn't care about cost tracking (e.g. a unit test) isn't forced to provide one. */
    private readonly usageTracker?: Pick<UsageTracker, 'recordUsage'>,
  ) {}

  async analyze(input: ClusterAnalysisInput, market: MarketConfig): Promise<ClusterClassificationResult> {
    const system = buildSystemPrompt(market, input.issuers);
    const user = buildUserPrompt(input.items);

    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const response = await this.callModel(system, user);
      const text = response.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
      try {
        return toClassificationResult(parseAnalysis(text, input.issuers, market.taxonomy), market);
      } catch (error) {
        lastError = error;
      }
    }
    throw new Error(`AnthropicAnalyst: model output failed validation after ${MAX_ATTEMPTS} attempts: ${(lastError as Error).message}`);
  }

  /**
   * Isolated from the validation-retry loop above on purpose: an API-call
   * failure (network, rate limit, a bad key) is a different failure mode
   * from a well-formed-but-invalid model response, and gets a different
   * response — translated into the shared `TransientError`/`PermanentError`
   * taxonomy so `RetryingAnalyst` (provider-agnostic) can decide whether to
   * retry the *whole* `analyze()` call, rather than looping here too.
   */
  private async callModel(system: Anthropic.TextBlockParam[], user: string): Promise<Anthropic.Message> {
    try {
      const response = await this.client.messages.create({
        model: MODEL,
        max_tokens: MAX_OUTPUT_TOKENS,
        system,
        messages: [{ role: 'user', content: user }],
      });
      // Recorded even when the response later fails JSON validation — those
      // tokens were spent regardless of what the retry loop does with them.
      await this.usageTracker?.recordUsage(response.usage.input_tokens + response.usage.output_tokens);
      return response;
    } catch (error) {
      if (error instanceof APIError) {
        const transient = error.status === undefined || error.status === 429 || (typeof error.status === 'number' && error.status >= 500);
        if (transient) throw new TransientError(`Anthropic API error (${error.status ?? 'connection'}): ${error.message}`, { cause: error });
        throw new PermanentError(`Anthropic API error (${error.status}): ${error.message}`, { cause: error });
      }
      throw error;
    }
  }
}

function toClassificationResult(raw: RawAnalysis, market: MarketConfig): ClusterClassificationResult {
  const tags = raw.tickers.map((ticker) => ({
    symbol: ticker.symbol,
    link: ticker.link,
    impact: ticker.link === 'sector' ? Math.min(raw.impact, market.sectorImpactCap) : raw.impact,
    category: raw.category,
    confidence: ticker.confidence,
  }));

  return {
    category: raw.category,
    impact: raw.impact,
    summary: raw.cardSummary,
    lang: market.locale,
    sentiment: raw.sentiment,
    headline: raw.headline,
    pushSummary: raw.pushSummary,
    detail: raw.detail,
    tags,
  };
}

function buildSystemPrompt(market: MarketConfig, issuers: Issuer[]): Anthropic.TextBlockParam[] {
  const instructions = `You are a financial news analyst for a stock-market news alert app covering ${market.name} (${market.id}). You will be given one or more news items describing the same real-world story (possibly from different outlets, possibly including the exchange's own official filing) and a list of listed issuers. Produce a single structured JSON analysis of the story.

Categories (use exactly one): ${market.taxonomy.join(', ')}.

Sentiment: "positive", "neutral", or "negative" — the tone of the news for the affected issuer(s), not a general mood read.

Impact: an integer 0-10 for how market-moving this story is for ${market.id}-listed securities. 0 is trivial, 10 is exceptional (e.g. an unexpected sovereign rating action, a major M&A announcement).

Tickers: list every issuer this story genuinely implicates, from the issuer list below only — never invent a symbol.
- "link": "direct" when the issuer is named or unambiguously identified in the text.
- "link": "sector" when no company is named but the story clearly affects issuers in that sector or with that state-controlled exposure (e.g. an EU energy directive implicating state-controlled energy names, or a fiscal/regulatory decision implicating the whole market via "${market.macroSymbol}"). Sector links must be a genuine, specific inference — not "any macro news could touch anyone."
- "confidence": 0-1, how sure you are this issuer is genuinely implicated.
- If the story implicates no listed issuer at all (irrelevant to this market), return an empty tickers array — that is the correct answer for irrelevant stories, not an error.

Output fields, all written in "${market.locale}":
- "headline": your own wording, never copied verbatim from a source, at most 80 characters.
- "pushSummary": at most 120 characters — must fit a push notification.
- "cardSummary": 1-2 sentences, for a feed card.
- "detail.whatHappened": 2-3 sentences.
- "detail.whyItMatters": 1-2 sentences, tied to the affected issuer(s).
- "detail.whatToWatch": optional — the next catalyst (AGA date, filing due, court date), or null if there isn't one worth naming.

If several items are given, synthesize across all of them into one analysis — when one source adds detail another omits (e.g. a newspaper's writeup adding context an official filing didn't spell out), the output should reflect the fuller picture, not just the first item.

Respond with a single JSON object only, matching this shape exactly — no markdown code fences, no text before or after the JSON:
{"category":"...","sentiment":"...","impact":0,"headline":"...","pushSummary":"...","cardSummary":"...","detail":{"whatHappened":"...","whyItMatters":"...","whatToWatch":null},"tickers":[{"symbol":"...","link":"direct","confidence":0.0}]}`;

  const issuerList = issuers
    .map((issuer) => `${issuer.symbol}: ${issuer.name} (sector: ${issuer.sector}${issuer.stateControlled ? ', state-controlled' : ''})`)
    .join('\n');

  return [
    { type: 'text', text: instructions },
    // Cache breakpoint here: the issuer list is the same for every cluster in
    // this market and is comfortably the largest part of the prompt — this
    // is the part build-prompts.md's step 5 means by "issuer list in the
    // SYSTEM prompt for prompt caching".
    { type: 'text', text: `Listed issuers:\n${issuerList}`, cache_control: { type: 'ephemeral' } },
  ];
}

function buildUserPrompt(items: Item[]): string {
  return items
    .map((item, index) => `Source ${index + 1} (${item.source}):\n${item.title}\n\n${item.body}`)
    .join('\n\n---\n\n');
}

function parseAnalysis(text: string, issuers: Issuer[], taxonomy: NewsCategory[]): RawAnalysis {
  const stripped = stripCodeFences(text.trim());
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    throw new Error(`response was not valid JSON: ${stripped.slice(0, 200)}`);
  }
  return validate(parsed, new Set(issuers.map((issuer) => issuer.symbol)), new Set(taxonomy));
}

/** Models are asked for bare JSON but occasionally wrap it in a fenced block anyway — defensive, not a workaround for a known failure. */
function stripCodeFences(text: string): string {
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(text);
  return match ? match[1] : text;
}

function validate(value: unknown, knownSymbols: Set<string>, knownCategories: Set<NewsCategory>): RawAnalysis {
  if (typeof value !== 'object' || value === null) throw new Error('response was not a JSON object');
  const v = value as Record<string, unknown>;

  if (typeof v.category !== 'string' || !knownCategories.has(v.category)) throw new Error(`invalid category: ${JSON.stringify(v.category)}`);
  if (!SENTIMENTS.has(v.sentiment as Sentiment)) throw new Error(`invalid sentiment: ${JSON.stringify(v.sentiment)}`);
  if (typeof v.impact !== 'number' || v.impact < 0 || v.impact > 10) throw new Error(`invalid impact: ${JSON.stringify(v.impact)}`);
  if (typeof v.headline !== 'string' || !v.headline) throw new Error('missing headline');
  if (typeof v.pushSummary !== 'string' || !v.pushSummary) throw new Error('missing pushSummary');
  if (typeof v.cardSummary !== 'string' || !v.cardSummary) throw new Error('missing cardSummary');

  const detail = v.detail as Record<string, unknown> | undefined;
  if (typeof detail !== 'object' || detail === null) throw new Error('missing detail');
  if (typeof detail.whatHappened !== 'string' || !detail.whatHappened) throw new Error('missing detail.whatHappened');
  if (typeof detail.whyItMatters !== 'string' || !detail.whyItMatters) throw new Error('missing detail.whyItMatters');
  if (detail.whatToWatch !== null && typeof detail.whatToWatch !== 'string') throw new Error('invalid detail.whatToWatch');

  if (!Array.isArray(v.tickers)) throw new Error('missing tickers array');
  const tickers = v.tickers.map((raw, index) => validateTicker(raw, index, knownSymbols));

  return {
    category: v.category as NewsCategory,
    sentiment: v.sentiment as Sentiment,
    impact: v.impact,
    headline: v.headline,
    pushSummary: v.pushSummary,
    cardSummary: v.cardSummary,
    detail: { whatHappened: detail.whatHappened, whyItMatters: detail.whyItMatters, whatToWatch: detail.whatToWatch ?? null },
    tickers,
  };
}

function validateTicker(raw: unknown, index: number, knownSymbols: Set<string>): RawTicker {
  if (typeof raw !== 'object' || raw === null) throw new Error(`tickers[${index}] was not an object`);
  const t = raw as Record<string, unknown>;
  if (typeof t.symbol !== 'string' || !t.symbol) throw new Error(`tickers[${index}].symbol missing`);
  // Not just type safety: `cluster_tags.symbol` has a foreign key onto `issuers` — an invented
  // symbol would fail at insert time instead of here, well after the retry budget is spent.
  if (!knownSymbols.has(t.symbol)) throw new Error(`tickers[${index}].symbol is not a known issuer: ${t.symbol}`);
  if (!LINKS.has(t.link as TickerLink)) throw new Error(`tickers[${index}].link invalid: ${JSON.stringify(t.link)}`);
  if (typeof t.confidence !== 'number' || t.confidence < 0 || t.confidence > 1) throw new Error(`tickers[${index}].confidence invalid`);
  return { symbol: t.symbol, link: t.link as TickerLink, confidence: t.confidence };
}
