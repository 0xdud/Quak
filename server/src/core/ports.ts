/**
 * Ports: the only way `core/` talks to the outside world.
 *
 * Every interface here is implemented under `adapters/`. `core/` may import
 * from this file and from `@bvb/shared`, and from nothing else — an ESLint
 * `no-restricted-imports` rule enforces that.
 */
import type {
  ClusterAnalysisInput,
  ClusterClassificationResult,
  ClusterRecord,
  ClusterTag,
  Delivery,
  DeliveryChannel,
  EntityMatch,
  Issuer,
  Item,
  MarketConfig,
  MarketId,
  PushMessage,
  PushReceipt,
  RawItem,
  ReviewQueueEntry,
  ReviewReason,
  SourcePriority,
  User,
  WatchlistEntry,
} from '@bvb/shared';

/** One news source: an RSS feed, an HTML page to scrape, an API. */
export interface SourceAdapter {
  id: string;
  fetch(): Promise<RawItem[]>;
}

export interface FetchRequest {
  url: string;
  /** Opaque label for logging/rate-limit/robots context — usually a `sources.id`, but not required to be one. */
  sourceId: string;
  /** Previously seen ETag; sent as `If-None-Match` when present. */
  etag?: string;
  /** Previously seen Last-Modified; sent as `If-Modified-Since` when present. */
  lastModified?: string;
}

export interface FetchResult {
  status: number;
  /** Decoded as text (see `decode-body.ts`'s charset sniffing) — meaningless for binary content like a PDF; use `bodyBuffer` for that. */
  body: string;
  /**
   * Raw response bytes, undecoded. Optional so every existing `Fetcher` test
   * double isn't forced to populate it — only binary-content consumers
   * (`PdfEnrichingAdapter`) need it; `HttpFetcher` always sets it for real
   * fetches.
   */
  bodyBuffer?: Buffer;
  contentType?: string;
  etag?: string;
  lastModified?: string;
  /** True on a 304 — the caller must skip parsing; nothing changed since the last conditional value it sent. */
  notModified: boolean;
}

/**
 * A single HTTP fetch, decorated with the politeness concerns real scraping
 * needs: robots.txt, per-domain rate limiting, conditional requests, retry.
 * Each concern is its own `Fetcher` wrapping another one (Decorator), so
 * `new RetryingFetcher(new RateLimitedFetcher(new ConditionalFetcher(new RobotsAwareFetcher(new HttpFetcher()))))`
 * composes them without any of them knowing the others exist. (`ConditionalFetcher`
 * is easy to drop from that line by mistake — without it, a second fetch of
 * unchanged content only comes back as a 304 if the caller manually re-sends
 * the ETag it got last time; with it, the caller never has to.)
 */
export interface Fetcher {
  fetch(request: FetchRequest): Promise<FetchResult>;
}

/**
 * Text -> vectors, for cluster centroids.
 *
 * No implementation in v1 (pg_trgm handles dedup). The port exists so adding
 * one later is an `adapters/` change only.
 */
export interface Embedder {
  embed(texts: string[]): Promise<number[][]>;
  dimensions: number;
}

/**
 * T4.1: relevance, entity resolution (sector-inferred exposure the alias
 * resolver can't reach), categorization, and synthesis-not-summarization —
 * one call per cluster, never per article. `AnthropicAnalyst` (Haiku) is the
 * only implementation; the port exists so swapping models is an `adapters/`
 * change only.
 */
export interface ClusterAnalyst {
  analyze(input: ClusterAnalysisInput, market: MarketConfig): Promise<ClusterClassificationResult>;
}

/**
 * T4.3's cost guard: a running total of tokens spent on `ClusterAnalyst`
 * calls, bucketed by day. `BudgetGuardedAnalyst` reads `todayUsage()` as a
 * circuit breaker before every call; `AnthropicAnalyst` writes to it after
 * every real API response, successful or not — a call that fails JSON
 * validation still spent real tokens.
 */
export interface UsageTracker {
  recordUsage(tokens: number): Promise<void>;
  /** Today's cumulative token spend, in the caller's local sense of "today" — see the implementation for the exact boundary. */
  todayUsage(): Promise<number>;
}

/**
 * T4.3's response cache: keyed on a hash of a cluster's actual item content
 * (see `hashClusterContent`), not the cluster id — identical content should
 * never pay for a second model call, whether that's the same cluster
 * retried after a downstream write failure, or a second cluster that
 * happens to carry byte-identical text.
 */
export interface ClassificationCacheRepository {
  get(contentHash: string): Promise<ClusterClassificationResult | null>;
  set(contentHash: string, result: ClusterClassificationResult): Promise<void>;
}

export interface PushGateway {
  send(msgs: PushMessage[]): Promise<PushReceipt[]>;
}

/**
 * Finds which known issuers a piece of text actually names. Strategy port —
 * `AliasMatchResolver` (word-boundary alias matching) is today's only
 * implementation, but nothing here assumes that's the only way to do it; an
 * embedding-based resolver could implement this same interface later.
 */
export interface EntityResolver {
  resolve(text: string, issuers: Issuer[]): EntityMatch[];
}

/**
 * T2.4's review queue — quarantined entity-resolution candidates awaiting a
 * human's confirm/reject. `confirm` is also the "feed corrections back into
 * the alias list" half of T2.4 in spirit: a caller acting on a confirmation
 * is expected to pair it with `IssuerRepository.addAlias` when the matched
 * text is a genuinely new, reusable phrasing worth remembering.
 */
export interface ReviewQueueRepository {
  enqueue(input: {
    itemId: string;
    marketCode: MarketId;
    candidates: EntityMatch[];
    reason: ReviewReason;
  }): Promise<ReviewQueueEntry>;
  /** `status = 'pending'`, oldest first. */
  listPending(limit: number): Promise<ReviewQueueEntry[]>;
  confirm(id: string, confirmedSymbols: string[]): Promise<void>;
  reject(id: string): Promise<void>;
}

/** Persistence for the ingestion side of the loop. */
export interface ItemRepository {
  /**
   * Inserts with `ON CONFLICT (url) DO NOTHING`; returns only genuinely new
   * rows. `marketCode` isn't on `RawItem` because a source adapter doesn't
   * know which market it feeds — the caller does.
   */
  insertNew(items: RawItem[], marketCode: MarketId): Promise<Item[]>;
  /**
   * Subset of `urls` not already present in `raw_items` — lets a caller (e.g.
   * `PdfEnrichingAdapter`) skip expensive per-item work for URLs `insertNew`
   * would just discard again via `ON CONFLICT (url) DO NOTHING`.
   */
  filterUnseenUrls(urls: string[]): Promise<Set<string>>;
  /**
   * True if a title scoring above the similarity threshold was fetched for
   * this market within the last `hours`. Computed in SQL against the
   * `title_norm` trigram index (see migration 1000000000003) rather than
   * pulling titles into JS to re-implement trigram similarity there — that
   * would be a second copy of matching logic the plan explicitly warns against.
   */
  hasSimilarTitle(marketCode: MarketId, title: string, hours: number): Promise<boolean>;
  findById(id: string): Promise<Item | null>;
  /**
   * T1.7's retention rule: `body` is processing input, not stored content.
   * By the time an item is older than `hours`, clustering has already run on
   * it (it happens once, right after insert) — nothing reads `body` again
   * after that, so it's blanked rather than kept indefinitely. Returns the
   * number of rows purged, idempotent to call again (already-purged rows are
   * simply skipped).
   */
  purgeStaleBodies(hours: number): Promise<number>;
}

/** Issuer lookup and search — read-heavy, issuers themselves are seeded, not written by the pipeline. */
export interface IssuerRepository {
  findBySymbol(symbol: string): Promise<Issuer | null>;
  /** For building the issuer list injected into the classifier's system prompt. */
  listByMarket(marketCode: MarketId): Promise<Issuer[]>;
  /** Trigram search on the accent-folded name, for the app's issuer search box. */
  search(marketCode: MarketId, query: string, limit: number): Promise<Issuer[]>;
  /**
   * T2.4's "feed corrections back into the alias list" — appends a
   * reviewer-confirmed phrasing so the next mention of it resolves at
   * `aliasExact` confidence instead of needing review again. A no-op if the
   * issuer already has this alias (case/diacritic-insensitive).
   */
  addAlias(symbol: string, alias: string): Promise<void>;
}

/**
 * Persistence for clusters, their source items, and their per-issuer tags.
 *
 * v1 clusters are one item each (`createForItem`) — see the `Cluster`
 * forward-declaration in `@bvb/shared`. The shape already supports real
 * multi-item clusters so wiring in an `Embedder` later doesn't change this
 * interface.
 */
export interface ClusterRepository {
  /** Starts a new single-item cluster, embedding included — this is the only way an embedding enters `clusters`. */
  createForItem(item: Item, marketCode: MarketId, embedding: number[], sourcePriority: SourcePriority): Promise<ClusterRecord>;
  /**
   * Cosine-nearest cluster to `embedding` within `windowHours`, if any
   * scores at or above `threshold` — the core lookup T3.2's clustering
   * service runs before deciding whether an item is a new story or belongs
   * to one already seen.
   */
  findSimilarCluster(
    embedding: number[],
    marketCode: MarketId,
    windowHours: number,
    threshold: number,
  ): Promise<{ cluster: ClusterRecord; similarity: number } | null>;
  /**
   * Adds an item to an existing cluster: increments `item_count`, bumps
   * `last_seen_at`, and — T3.3's canonicalization — promotes this item to
   * representative (new title, new representative_item_id, and `embedding`
   * refreshed to this item's, so the cluster's stored vector keeps tracking
   * its representative rather than going stale as the story evolves) if and
   * only if `sourcePriority` is `'official'` and the cluster's current
   * representative is `'press'`. Never demotes an official representative
   * back to press coverage that arrives afterward.
   */
  /**
   * Returns the cluster *after* whatever this call changed — a caller that
   * held onto the `ClusterRecord` from `findSimilarCluster` has a stale
   * snapshot from before this ran, not just possibly-stale metadata: a
   * promotion changes `representativeItemId`/`title` right here, and there
   * is no other way to observe that without a second round trip.
   */
  addItemToCluster(
    clusterId: string,
    item: Item,
    embedding: number[],
    similarity: number,
    sourcePriority: SourcePriority,
  ): Promise<ClusterRecord>;
  findById(id: string): Promise<ClusterRecord | null>;
  /**
   * `status = 'new'`, oldest first, restricted to clusters at least
   * `settleMinutes` old — what the classification stage pulls from. The
   * settle window exists so a cluster is classified once other sources have
   * had a chance to attach, not the instant its first item lands; without
   * it, most clusters would be classified off a single source and the
   * synthesis T4.1 is built around would rarely have more than one input.
   */
  findPendingClassification(limit: number, settleMinutes: number): Promise<ClusterRecord[]>;
  /** Every item attached to this cluster — what the analyst synthesizes across, not just the representative's. */
  itemsForCluster(clusterId: string): Promise<Item[]>;
  /**
   * Writes the classifier's output and every `cluster_tags` row it implies in
   * one transaction — a cluster marked `classified` with no tags, or tags with
   * no classification, is a state nothing should ever observe.
   */
  recordClassification(clusterId: string, result: ClusterClassificationResult): Promise<void>;
  /** `tickers: []` came back — cluster is kept, not deleted, so re-arrival from a second outlet doesn't re-hit the classifier. */
  markDropped(clusterId: string, reason: string): Promise<void>;
  tagsForCluster(clusterId: string): Promise<ClusterTag[]>;
  /**
   * The entity resolver's own accepted matches for this cluster — distinct
   * from `cluster_tags`, which is the classifier's (T4.1) output and needs
   * fields this resolver never produces (category, impact). Upserts: a
   * cluster resolved again (e.g. after its representative is promoted)
   * overwrites the previous confidence/matchedAlias per symbol rather than
   * duplicating rows.
   */
  recordEntityMatches(clusterId: string, matches: EntityMatch[]): Promise<void>;
  entitiesForCluster(clusterId: string): Promise<EntityMatch[]>;
}

/** Users, their watchlist, and the read path alert evaluation needs. */
export interface UserRepository {
  findById(id: string): Promise<User | null>;
  findByPushToken(pushToken: string): Promise<User | null>;
  /** Anonymous device identity (T6.3): registering an already-known token updates it in place. */
  upsertByPushToken(input: {
    pushToken: string;
    marketCode: MarketId;
    locale?: string;
    timezone?: string;
  }): Promise<User>;
  updateSettings(
    id: string,
    settings: Partial<Pick<User, 'minImpact' | 'quietStart' | 'quietEnd' | 'dailyCap' | 'locale' | 'timezone'>>,
  ): Promise<void>;
  listWatchlist(userId: string): Promise<WatchlistEntry[]>;
  upsertWatchlistEntry(userId: string, symbol: string, minImpact?: number | null): Promise<void>;
  removeWatchlistEntry(userId: string, symbol: string): Promise<void>;
  /** Everyone watching `symbol`, with their per-symbol override — the alert evaluator's read path. */
  findWatchersOfSymbol(symbol: string): Promise<Array<{ user: User; watchlistMinImpact: number | null }>>;
}

/**
 * The delivery ledger — write before send, never after, so one story can't
 * reach a user twice through two outlets.
 */
export interface DeliveryRepository {
  /** `ON CONFLICT (user_id, cluster_id) DO NOTHING`; returns null if this user/cluster pair was already recorded. */
  createPending(input: {
    userId: string;
    clusterId: string;
    marketCode: MarketId;
    symbols: string[];
    impact: number;
    channel?: DeliveryChannel;
  }): Promise<Delivery | null>;
  /** `status = 'pending'`, oldest first — the push pass's work queue. */
  listPending(limit: number): Promise<Delivery[]>;
  markSent(id: string, pushReceiptId: string | null): Promise<void>;
  markFailed(id: string, error: string): Promise<void>;
  markSuppressed(id: string, reason: string): Promise<void>;
  /** "Today" evaluated in `marketTimezone` — the daily-cap check. */
  countSentToday(userId: string, marketTimezone: string): Promise<number>;
}

/** Wall-clock time, injected so quiet-hours logic stays testable. */
export interface Clock {
  now(): Date;
}

export type LogContext = Record<string, unknown>;

/**
 * Structured logging, ported to a port so `core/` services can log without
 * depending on pino directly. Correlation IDs (market, source, task) aren't a
 * separate mechanism — `child()` binds them once per pipeline run and every
 * line logged through the child carries them automatically, same as pino's
 * own `.child()`.
 *
 * @example
 * const taskLog = logger.child({ market: 'RO', source: 'bursa', taskId: randomUUID() });
 * taskLog.info('fetch started');   // includes market/source/taskId
 * taskLog.error('fetch failed', { error });
 */
export interface Logger {
  child(context: LogContext): Logger;
  debug(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  error(message: string, context?: LogContext): void;
}
