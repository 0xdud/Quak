/**
 * Domain types shared by the server pipeline and the Expo app.
 *
 * These are pure data shapes: no imports from adapters, markets, or any
 * concrete transport. Ports (the interfaces that consume them) live in
 * `server/src/core/ports.ts`.
 */

/**
 * T4.2: market-defined, not a fixed union. Each market's `MarketConfig.taxonomy`
 * is the actual source of truth for which values are valid — validated at
 * runtime against that list (see `AnthropicAnalyst`), not at compile time.
 * A closed union here would mean a market wanting a category no other market
 * has (e.g. RO's `AGA`) requires editing `@bvb/shared`, which every market
 * and `core/` depend on — exactly the kind of change T9.1's "grep `core/`
 * for Romanian strings" audit is meant to catch; a plugin-scoped taxonomy is
 * the OCP-correct shape.
 */
export type NewsCategory = string;

/** How an issuer got attached to an item: named outright, or inferred exposure. */
export type TickerLink = 'direct' | 'sector';

/** ISO-3166 alpha-2, matching `issuers.market`: `RO`, later `HU`. */
export type MarketId = string;

// ---------------------------------------------------------------------------
// Ingestion
// ---------------------------------------------------------------------------

/**
 * A news item exactly as a source adapter produced it, before persistence.
 * `url` is the dedup key (`items.url UNIQUE`).
 */
export interface RawItem {
  url: string;
  title: string;
  body: string;
  /** Adapter id that produced this item, e.g. `bursa`, `bvb-reports`. */
  source: string;
  publishedAt: Date;
  /** Region tag carried from sources.json; unused by v1 logic. */
  region?: string;
}

/** A `RawItem` after it has been written to `items`. */
export interface Item extends RawItem {
  id: string;
  fetchedAt: Date;
}

// ---------------------------------------------------------------------------
// Issuers
// ---------------------------------------------------------------------------

export interface Issuer {
  symbol: string;
  name: string;
  sector: string;
  stateControlled: boolean;
  market: MarketId;
  /** True for pseudo-tickers like `RO_MACRO`: subscribable, not tradeable. */
  isMacro: boolean;
  active: boolean;
  /** ISO 6166 security identifier. Null for pseudo-tickers — they aren't real securities and have none. */
  isin: string | null;
  /**
   * Colloquial forms an article might use instead of the legal name — "BT"
   * or "banca clujeană" for Banca Transilvania, "Petrom" for OMV Petrom.
   * What the alias-match entity resolver (T2.3) actually searches against;
   * `name` alone misses most real-world references.
   */
  aliases: string[];
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

export interface TickerHit {
  symbol: string;
  link: TickerLink;
}

export type Sentiment = 'positive' | 'neutral' | 'negative';

/** The cluster-detail-screen half of a `ClusterAnalysis` (T4.1). */
export interface ClusterAnalysisDetail {
  /** 2-3 sentences. */
  whatHappened: string;
  /** 1-2 sentences, tied to the issuer. */
  whyItMatters: string;
  /** Optional: next catalyst, AGA date, filing due — the only one of the analysis fields allowed to be absent. */
  whatToWatch: string | null;
}

/**
 * Input to the `ClusterAnalyst` (T4.1): every item in the cluster (so the
 * model can synthesize across sources, not just summarize one) plus the
 * market's issuer list (for `affectedSymbols`, including sector-inferred
 * exposure the alias-match entity resolver structurally can't produce).
 */
export interface ClusterAnalysisInput {
  items: Item[];
  issuers: Issuer[];
}

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------

/** One push per item, listing every matched symbol. Never one push per symbol. */
export interface PushMessage {
  pushToken: string;
  itemId: string;
  symbols: string[];
  title: string;
  body: string;
  impact: number;
  url: string;
}

export interface PushReceipt {
  pushToken: string;
  itemId: string;
  ok: boolean;
  /** Set when `ok` is false; `DeviceNotRegistered` means drop the token. */
  error?: string;
}

/**
 * A user's delivery conditions.
 *
 * Forward-declaration only: v1 evaluates these inline in the push query's
 * WHERE clause. The specification pattern arrives when rules outgrow that.
 */
export interface AlertRule {
  id: string;
  userId: string;
  /** Unset means the rule applies to every symbol on the watchlist. */
  symbol?: string;
  minImpact: number;
  /** Unset means all categories. */
  categories?: NewsCategory[];
  /** Local time `HH:MM` in the market timezone; pushes are held during quiet hours. */
  quietStart?: string;
  quietEnd?: string;
  /** Max notifications per day, across all symbols. */
  dailyCap?: number;
}

// ---------------------------------------------------------------------------
// Market configuration
// ---------------------------------------------------------------------------

/** A source whose endpoint is known and ready to be seeded into `sources`. */
/** T3.3's canonicalization ranking: an issuer's/regulator's own disclosure always outranks press coverage of it. */
export type SourcePriority = 'official' | 'press';

export interface DiscoveredSourceConfig {
  id: string;
  name: string;
  type: 'rss' | 'html' | 'api';
  url: string;
  /** Cheerio selector; required for `type: 'html'` (enforced by the `sources_html_needs_selector` DB check), unused otherwise. */
  selector?: string;
  /** Coverage region, not the market it feeds — an EU source still feeds the RO market. */
  region: 'RO' | 'EU';
  pollIntervalSeconds?: number;
  discovered: true;
  /** Which of a cluster's items becomes its canonical headline when both are present — an issuer's own filing over a newspaper's writeup of it. */
  priority: SourcePriority;
}

/**
 * A source that's on the plan but whose feed/endpoint hasn't been found yet
 * (see `bvb-plan-simple.md`'s `sources.json`, where these carry `"type": "TODO"`).
 * Never seeded into `sources` — the table's `type` check rejects anything but
 * `rss`/`html`/`api` on purpose, so a placeholder can't be fetched by accident.
 */
export interface PlannedSourceConfig {
  id: string;
  name: string;
  region: 'RO' | 'EU';
  discovered: false;
  /** Why it's not wired up yet, e.g. "no RSS found; needs a cheerio scraper". */
  note: string;
}

export type SourceConfig = DiscoveredSourceConfig | PlannedSourceConfig;

/** ISO weekday numbers, 1 = Monday .. 7 = Sunday. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/**
 * When the exchange itself is open — distinct from a user's quiet hours.
 * Forward-declaration: nothing consumes this yet (see build-prompts.md step
 * 11, "deliver 09:30 before the 10:00 BVB open"); it exists now so the field
 * is part of the plugin contract from day one.
 */
export interface TradingCalendar {
  tradingDays: Weekday[];
  /** Local time `HH:MM`, in the market's timezone. */
  sessionStart: string;
  sessionEnd: string;
}

/**
 * Everything that differs between markets. Adding Hungary means adding one of
 * these plus its sources, not touching `core/`.
 */
export interface MarketConfig {
  id: MarketId;
  name: string;
  /** Language the summaries are written in, e.g. `ro`. */
  locale: string;
  timezone: string;
  currency: string;
  /** Pseudo-ticker for country-level news that maps to no company. */
  macroSymbol: string;
  /** Impact ceiling for `link: 'sector'` hits, keeping EU directives from alerting everything at 8. */
  sectorImpactCap: number;
  /** Every source on the plan for this market, discovered or not — see `SourceConfig`. */
  sources: SourceConfig[];
  /** Issuers to seed for this market; `db/seed.ts` upserts these alongside the macro pseudo-ticker. */
  issuerSeed: Issuer[];
  /**
   * The categories this market classifies into (T4.2) — the actual source of
   * truth `AnthropicAnalyst` validates model output against and injects into
   * the prompt. Changing a market's taxonomy is a `markets/<code>/taxonomy.ts`
   * edit only; nothing in `core/` or the prompt template needs to change.
   */
  taxonomy: NewsCategory[];
  tradingCalendar: TradingCalendar;
}

// ---------------------------------------------------------------------------
// API surface
// ---------------------------------------------------------------------------

/** One grouped story as the app renders it. */
export interface NewsItemDTO {
  id: string;
  itemId: string;
  symbols: string[];
  category: NewsCategory;
  impact: number;
  summary: string;
  sourceUrl: string;
  publishedAt: string;
}

export interface WatchlistEntry {
  userId: string;
  symbol: string;
  /** Overrides `User.minImpact` for this symbol; unset falls back to it. */
  minImpact?: number | null;
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export interface User {
  id: string;
  pushToken: string | null;
  marketCode: MarketId;
  locale: string | null;
  timezone: string | null;
  minImpact: number;
  /** Local `HH:MM:SS`; both null means no quiet hours, `quietStart > quietEnd` wraps midnight. */
  quietStart: string | null;
  quietEnd: string | null;
  dailyCap: number | null;
  createdAt: Date;
  updatedAt: Date;
  lastSeenAt: Date | null;
}

// ---------------------------------------------------------------------------
// Clusters (persisted shape)
// ---------------------------------------------------------------------------

export type ClusterStatus = 'new' | 'classified' | 'dropped';

/**
 * A `clusters` row as stored. Distinct from {@link Cluster} above, which is
 * the in-memory grouping the (not-yet-built) clustering service produces —
 * this is what the repository layer reads and writes.
 */
export interface ClusterRecord {
  id: string;
  marketCode: MarketId;
  representativeItemId: string;
  title: string;
  category: NewsCategory | null;
  impact: number | null;
  /** The plan's `cardSummary` — same field, kept its original name from before T4.1 widened the rest of the analysis. */
  summary: string | null;
  lang: string | null;
  sentiment: Sentiment | null;
  /** ≤80 chars, the model's own wording — distinct from `title`, which is the representative item's original headline (T3.3). */
  headline: string | null;
  /** ≤120 chars — fits a push notification payload. */
  pushSummary: string | null;
  /** Null until classified; `whatToWatch` may still be null within it even once classified. */
  detail: ClusterAnalysisDetail | null;
  status: ClusterStatus;
  dropReason: string | null;
  itemCount: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
  classifiedAt: Date | null;
  /** The current representative item's source priority — tracked directly so promotion (T3.3) is one atomic SQL statement, not a read-then-write. */
  representativeSourcePriority: SourcePriority;
}

/** One `cluster_tags` row: a single issuer's exposure to one cluster. */
export interface ClusterTag {
  clusterId: string;
  symbol: string;
  marketCode: MarketId;
  link: TickerLink;
  /** Per-symbol impact — `sector` links are capped lower than `direct` ones. */
  impact: number;
  category: NewsCategory;
  confidence: number | null;
}

/**
 * The `ClusterAnalyst`'s (T4.1) full output for one cluster — classification
 * and synthesis in a single call, shaped for `ClusterRepository.recordClassification`.
 * Per the plan's design note, there is deliberately no separate summarizer
 * stage: this is the entire cost model.
 */
export interface ClusterClassificationResult {
  category: NewsCategory;
  /** Cluster-level headline impact — the highest per-tag impact, by convention. */
  impact: number;
  summary: string;
  lang: string;
  sentiment: Sentiment;
  headline: string;
  pushSummary: string;
  detail: ClusterAnalysisDetail;
  /** Empty means no issuer is genuinely implicated — the caller drops the cluster instead of persisting this. */
  tags: Array<Omit<ClusterTag, 'clusterId' | 'marketCode'>>;
}

// ---------------------------------------------------------------------------
// Deliveries
// ---------------------------------------------------------------------------

export type DeliveryStatus = 'pending' | 'sent' | 'failed' | 'suppressed';
export type DeliveryChannel = 'push' | 'digest';

export interface Delivery {
  id: string;
  userId: string;
  clusterId: string;
  marketCode: MarketId;
  /** Every symbol in this cluster the user is watching — one row per story, never per symbol. */
  symbols: string[];
  channel: DeliveryChannel;
  impact: number;
  status: DeliveryStatus;
  suppressedReason: string | null;
  pushReceiptId: string | null;
  error: string | null;
  createdAt: Date;
  sentAt: Date | null;
}

// ---------------------------------------------------------------------------
// Entity resolution
// ---------------------------------------------------------------------------

export interface EntityMatch {
  symbol: string;
  /** 0-1. Exact legal-name matches score highest; an inflected-suffix alias match scores lowest. */
  confidence: number;
  /** Whichever of the issuer's `name`/`aliases` actually matched — for logging and manual review, not just a bare "it matched something". */
  matchedAlias: string;
}

export type ReviewReason = 'low_confidence' | 'too_many_matches';
export type ReviewStatus = 'pending' | 'confirmed' | 'rejected';

/**
 * T2.4's review queue: a low-confidence or overly-broad entity resolution
 * awaiting a human's confirm/reject, rather than being auto-tagged or
 * silently dropped.
 */
export interface ReviewQueueEntry {
  id: string;
  itemId: string;
  marketCode: MarketId;
  candidates: EntityMatch[];
  reason: ReviewReason;
  status: ReviewStatus;
  /** Which symbol(s) a reviewer confirmed as correct; null while pending, and for a rejection. */
  confirmedSymbols: string[] | null;
  reviewedAt: Date | null;
  createdAt: Date;
}
