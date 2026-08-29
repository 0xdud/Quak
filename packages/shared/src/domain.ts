/**
 * Domain types shared by the server pipeline and the Expo app.
 *
 * These are pure data shapes: no imports from adapters, markets, or any
 * concrete transport. Ports (the interfaces that consume them) live in
 * `server/src/core/ports.ts`.
 */

export type NewsCategory =
  'regulatory' | 'earnings' | 'macro' | 'fiscal' | 'energy' | 'banking' | 'competition' | 'other';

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
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

export interface TickerHit {
  symbol: string;
  link: TickerLink;
}

/** Output of a single classify call for one cluster/item. */
export interface Classification {
  /** Empty means irrelevant — drop the item. */
  tickers: TickerHit[];
  category: NewsCategory;
  /** 0-10. `sector` links are capped lower than `direct` ones. */
  impact: number;
  /** Two sentences, in the market's locale. */
  summary: string;
}

/** @deprecated Use {@link Classification}. */
export type NewsClassification = Classification;

/**
 * A group of near-duplicate items covering the same story.
 *
 * Forward-declaration only: v1 dedups with pg_trgm on the title and classifies
 * one item at a time. Embedding-based clustering is deferred until pg_trgm
 * visibly fails, so nothing constructs a `Cluster` yet.
 */
export interface Cluster {
  id: string;
  /** The item whose title and body are sent to the classifier. */
  representative: Item;
  items: Item[];
  /** Present only once an embedder is wired up. */
  centroid?: number[];
  firstSeenAt: Date;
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
   * The categories this market classifies into. Currently a filtered view of
   * the shared `NewsCategory` union rather than a free-form per-market list —
   * `NewsCategory` would need to stop being a fixed union for a market to
   * introduce a category no other market has. That's T4.2's call to make,
   * once the classifier prompt actually needs it.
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
  summary: string | null;
  lang: string | null;
  status: ClusterStatus;
  dropReason: string | null;
  itemCount: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
  classifiedAt: Date | null;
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

/** The classifier's output, shaped for `ClusterRepository.recordClassification`. */
export interface ClusterClassificationResult {
  category: NewsCategory;
  /** Cluster-level headline impact — the highest per-tag impact, by convention. */
  impact: number;
  summary: string;
  lang: string;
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
