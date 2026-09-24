import Anthropic from '@anthropic-ai/sdk';
import {
  AnthropicAnalyst,
  BudgetGuardedAnalyst,
  CachingAnalyst,
  ConditionalFetcher,
  HttpFetcher,
  PostgresClassificationCacheRepository,
  PostgresClusterRepository,
  PostgresIssuerRepository,
  PostgresItemRepository,
  PostgresReviewQueueRepository,
  PostgresUsageTracker,
  RateLimitedFetcher,
  RetryingAnalyst,
  RetryingFetcher,
  RobotsAwareFetcher,
  XenovaEmbedder,
  createClassificationScheduler,
  createLogger,
  createRetentionScheduler,
  createSourceScheduler,
  pool,
} from './adapters';
import { AliasMatchResolver, ClassificationService, ClusteringService, EntityTaggingService } from './core';
import { env } from './env';
import { getMarket } from './markets';
import express from 'express';

const logger = createLogger();
const app = express();

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', env: env.NODE_ENV });
});

const fetcher = new RetryingFetcher(
  new RateLimitedFetcher(
    new ConditionalFetcher(new RobotsAwareFetcher(new HttpFetcher(env.SCRAPER_USER_AGENT), env.SCRAPER_USER_AGENT, logger)),
  ),
  logger,
);
const itemRepository = new PostgresItemRepository(pool);
const issuerRepository = new PostgresIssuerRepository(pool);
const clusterRepository = new PostgresClusterRepository(pool);
const reviewQueueRepository = new PostgresReviewQueueRepository(pool);
const usageTracker = new PostgresUsageTracker(pool);
const classificationCacheRepository = new PostgresClassificationCacheRepository(pool);

const embedder = new XenovaEmbedder();
const clusteringService = new ClusteringService(embedder, clusterRepository);
const entityTaggingService = new EntityTaggingService(new AliasMatchResolver(), clusterRepository, reviewQueueRepository);

const roMarket = getMarket('RO');

// Outermost to innermost: a cache hit skips budget/retry entirely; the
// budget check happens before any retry attempt, so an exhausted budget
// never burns retry time; retries only ever wrap the real API call.
const analyst = new CachingAnalyst(
  new BudgetGuardedAnalyst(
    new RetryingAnalyst(new AnthropicAnalyst(new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }), usageTracker), logger),
    usageTracker,
    env.DAILY_TOKEN_BUDGET,
  ),
  classificationCacheRepository,
  logger,
);
const classificationService = new ClassificationService(analyst, clusterRepository, issuerRepository, roMarket, logger);

const scheduler = createSourceScheduler(roMarket, env.FETCH_INTERVAL_MINUTES * 60_000, {
  fetcher,
  logger,
  itemRepository,
  issuerRepository,
  clusteringService,
  entityTaggingService,
});

const retentionScheduler = createRetentionScheduler({
  itemRepository,
  logger,
  retentionHours: env.RETENTION_HOURS,
});

const classificationScheduler = createClassificationScheduler(env.CLASSIFICATION_INTERVAL_MINUTES * 60_000, {
  classificationService,
  logger,
});

const server = app.listen(env.PORT, () => {
  logger.info('server listening', { port: env.PORT, env: env.NODE_ENV });
});

scheduler.start().catch((error) => {
  logger.error('failed to start source scheduler', { error: (error as Error).message });
});

retentionScheduler.start().catch((error) => {
  logger.error('failed to start retention scheduler', { error: (error as Error).message });
});

classificationScheduler.start().catch((error) => {
  logger.error('failed to start classification scheduler', { error: (error as Error).message });
});

async function shutdown(signal: string): Promise<void> {
  logger.info('shutting down', { signal });

  // Last-resort watchdog: each scheduler already bounds itself via
  // `closeSchedulerGracefully` (2s each, ~6s worst case for all three), but
  // this is the actual guarantee that the process exits regardless — a
  // BullMQ worker's own force-close was observed to hang too in testing, so
  // nothing below this line can be trusted to always resolve. 10s leaves
  // margin over that ~6s worst case while staying under the ~10s grace
  // period Docker/Kubernetes give a container before sending SIGKILL —
  // past that point our own timeout is moot anyway. `unref()` so it never
  // delays the normal-path `process.exit(0)` below.
  const watchdog = setTimeout(() => {
    logger.error('shutdown did not complete in time — forcing exit');
    process.exit(1);
  }, 10_000);
  watchdog.unref();

  server.close();
  await scheduler.stop();
  await retentionScheduler.stop();
  await classificationScheduler.stop();
  await pool.end();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
