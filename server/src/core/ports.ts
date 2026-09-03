/**
 * Ports: the only way `core/` talks to the outside world.
 *
 * Every interface here is implemented under `adapters/`. `core/` may import
 * from this file and from `@bvb/shared`, and from nothing else — an ESLint
 * `no-restricted-imports` rule enforces that.
 */
import type {
  Classification,
  Cluster,
  ClusterClassificationResult,
  ClusterRecord,
  ClusterTag,
  Delivery,
  DeliveryChannel,
  Issuer,
  Item,
  MarketConfig,
  MarketId,
  PushMessage,
  PushReceipt,
  RawItem,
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
 * Relevance, entity resolution, categorization and summarization in one call.
 *
 * v1 passes a single-item cluster; the signature is already cluster-shaped so
 * real clustering does not change `core/`.
 */
export interface Classifier {
  classify(cluster: Cluster, market: MarketConfig): Promise<Classification>;
}

export interface PushGateway {
  send(msgs: PushMessage[]): Promise<PushReceipt[]>;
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
}

/** Issuer lookup and search — read-heavy, issuers themselves are seeded, not written by the pipeline. */
export interface IssuerRepository {
  findBySymbol(symbol: string): Promise<Issuer | null>;
  /** For building the issuer list injected into the classifier's system prompt. */
  listByMarket(marketCode: MarketId): Promise<Issuer[]>;
  /** Trigram search on the accent-folded name, for the app's issuer search box. */
  search(marketCode: MarketId, query: string, limit: number): Promise<Issuer[]>;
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
  createForItem(item: Item, marketCode: MarketId): Promise<ClusterRecord>;
  findById(id: string): Promise<ClusterRecord | null>;
  /** `status = 'new'`, oldest first — what the classification stage pulls from. */
  findPendingClassification(limit: number): Promise<ClusterRecord[]>;
  /**
   * Writes the classifier's output and every `cluster_tags` row it implies in
   * one transaction — a cluster marked `classified` with no tags, or tags with
   * no classification, is a state nothing should ever observe.
   */
  recordClassification(clusterId: string, result: ClusterClassificationResult): Promise<void>;
  /** `tickers: []` came back — cluster is kept, not deleted, so re-arrival from a second outlet doesn't re-hit the classifier. */
  markDropped(clusterId: string, reason: string): Promise<void>;
  tagsForCluster(clusterId: string): Promise<ClusterTag[]>;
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
