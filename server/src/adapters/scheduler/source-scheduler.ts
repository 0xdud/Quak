import { Queue, Worker, type Job } from 'bullmq';
import type { DiscoveredSourceConfig, MarketConfig } from '@bvb/shared';
import type { ClusteringService, EntityTaggingService } from '../../core';
import type { Fetcher, IssuerRepository, ItemRepository, Logger } from '../../core/ports';
import { createSourceAdapter } from '../sources/source-factory';
import { closeSchedulerGracefully } from './graceful-close';
import { redisConnection } from './redis-connection';

const QUEUE_NAME = 'source-fetch';

interface SchedulerJobData {
  marketId: string;
  sourceId: string;
}

export interface SourceSchedulerDeps {
  fetcher: Fetcher;
  logger: Logger;
  itemRepository: Pick<ItemRepository, 'insertNew' | 'filterUnseenUrls'>;
  issuerRepository: Pick<IssuerRepository, 'listByMarket'>;
  clusteringService: ClusteringService;
  entityTaggingService: EntityTaggingService;
  /**
   * Worker concurrency — how many sources can be actively fetching at once.
   * Independent domains run in parallel; the *shared* `fetcher`'s per-domain
   * token bucket (`RateLimitedFetcher`) still throttles requests within one
   * host regardless of how many jobs are concurrently in flight.
   */
  concurrency?: number;
}

export interface SourceScheduler {
  /**
   * Registers one repeatable job per discovered source in `market.sources`,
   * each with its own staggered start offset. Safe to call again (e.g. on
   * process restart) — BullMQ's job schedulers are upserted by id, never
   * duplicated.
   */
  start(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * One BullMQ repeatable job per discovered source. A source failing — for
 * any reason, from a dead robots.txt fetch to a malformed feed — only fails
 * its own job; BullMQ processes every other repeatable job independently, so
 * nothing here needs to catch-and-continue by hand for that guarantee to hold.
 *
 * Each source's first run is offset by a deterministic hash of its own id
 * modulo the interval, so the 8 RO sources don't all fire in the same
 * instant, and a restart staggers them the same way again rather than
 * re-bursting differently each time.
 */
export function createSourceScheduler(
  market: MarketConfig,
  intervalMs: number,
  deps: SourceSchedulerDeps,
): SourceScheduler {
  const logger = deps.logger.child({ market: market.id });
  const queue = new Queue<SchedulerJobData>(QUEUE_NAME, { connection: redisConnection });

  const sourcesById = new Map<string, DiscoveredSourceConfig>(
    market.sources.filter((source): source is DiscoveredSourceConfig => source.discovered).map((source) => [source.id, source]),
  );

  const worker = new Worker<SchedulerJobData>(
    QUEUE_NAME,
    async (job: Job<SchedulerJobData>) => {
      const source = sourcesById.get(job.data.sourceId);
      if (!source) {
        logger.warn('job for a source no longer in config, skipping', { sourceId: job.data.sourceId });
        return;
      }

      const jobLogger = logger.child({ source: source.id });
      const adapter = createSourceAdapter(source, {
        fetcher: deps.fetcher,
        logger: jobLogger,
        itemRepository: deps.itemRepository,
      });

      const items = await adapter.fetch();
      const inserted = await deps.itemRepository.insertNew(items, market.id);

      let newClusters = 0;
      let attachedToExisting = 0;
      if (inserted.length > 0) {
        // Fetched once per job run, not per item — the issuer list doesn't
        // change between items in the same batch, and `resolve()` is a pure
        // in-memory pass over it, so there's nothing to gain from re-fetching.
        const issuers = await deps.issuerRepository.listByMarket(market.id);

        // Embedded once, as a batch, ahead of the loop — see
        // `ClusteringService.embedItems`'s own comment for why. A failure
        // here fails the whole job run (nothing was embedded, so there's
        // nothing per-item left to salvage); once embeddings exist, each
        // item's clustering/tagging still gets its own try/catch below,
        // exactly as if `clusterItem` had been called one at a time.
        const embeddings = await deps.clusteringService.embedItems(inserted);

        for (let i = 0; i < inserted.length; i++) {
          const item = inserted[i];
          try {
            const { cluster, isNew } = await deps.clusteringService.clusterEmbeddedItem(
              item,
              embeddings[i],
              market.id,
              source.priority,
            );
            if (isNew) newClusters++;
            else attachedToExisting++;

            // Entity resolution runs once per cluster, off its current
            // representative — not once per item. A new cluster's
            // representative is always this item; an attached item only
            // becomes representative if it was just promoted (T3.3). Either
            // way, re-resolving off an item that *didn't* become
            // representative would just redo work the cluster's existing
            // representative already produced.
            if (isNew || cluster.representativeItemId === item.id) {
              await deps.entityTaggingService.tagCluster(cluster.id, item, market.id, issuers);
            }
          } catch (error) {
            jobLogger.error('clustering/entity-tagging failed for an item — the item is still stored, just unclustered', {
              itemId: item.id,
              error: (error as Error).message,
            });
          }
        }
      }

      jobLogger.info('source polled', {
        fetched: items.length,
        inserted: inserted.length,
        newClusters,
        attachedToExisting,
      });
    },
    { connection: redisConnection, concurrency: deps.concurrency ?? 4 },
  );

  worker.on('failed', (job, error) => {
    logger.error('source job failed', { sourceId: job?.data.sourceId, error: error.message });
  });

  return {
    async start() {
      // Sources no longer in config keep firing forever otherwise —
      // BullMQ job schedulers live in Redis, independent of the process
      // that created them, so removing a source from `market.sources`
      // does nothing on its own. Learned this the hard way: an earlier
      // throwaway test queue used the same queue name and its schedulers
      // kept firing against the real server for hours after the test
      // process exited, until removed explicitly.
      const existing = await queue.getJobSchedulers();
      for (const scheduler of existing) {
        if (scheduler.key && !sourcesById.has(scheduler.key)) {
          await queue.removeJobScheduler(scheduler.key);
          logger.info('removed scheduler for a source no longer in config', { sourceId: scheduler.key });
        }
      }

      for (const source of sourcesById.values()) {
        const offsetMs = staggerOffsetMs(source.id, intervalMs);
        await queue.upsertJobScheduler(
          source.id,
          { every: intervalMs, startDate: new Date(Date.now() + offsetMs) },
          { name: source.id, data: { marketId: market.id, sourceId: source.id } },
        );
      }
      logger.info('scheduler started', { sources: sourcesById.size, intervalMs });
    },

    async stop() {
      await closeSchedulerGracefully(worker, queue, logger, 'source-fetch');
    },
  };
}

/** Deterministic — a restart staggers sources the same way, not randomly differently each time. */
function staggerOffsetMs(sourceId: string, intervalMs: number): number {
  let hash = 0;
  for (let i = 0; i < sourceId.length; i++) hash = (hash * 31 + sourceId.charCodeAt(i)) >>> 0;
  return hash % intervalMs;
}
