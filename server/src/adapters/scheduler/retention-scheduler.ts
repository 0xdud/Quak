import { Queue, Worker } from 'bullmq';
import type { ItemRepository, Logger } from '../../core/ports';
import { closeSchedulerGracefully } from './graceful-close';
import { redisConnection } from './redis-connection';

const QUEUE_NAME = 'retention-purge';
const JOB_ID = 'nightly-purge';
/** 03:00 every day — late enough that it never competes with the source-fetch burst around market open. */
const CRON_PATTERN = '0 3 * * *';

export interface RetentionSchedulerDeps {
  itemRepository: Pick<ItemRepository, 'purgeStaleBodies'>;
  logger: Logger;
  retentionHours: number;
}

export interface RetentionScheduler {
  start(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * T1.7's retention rule as a standing job: nightly, blank `raw_items.body`
 * for anything older than the clustering window. `body` is processing
 * input, not stored content — see `ItemRepository.purgeStaleBodies`'s port
 * doc for why it's safe to blank once an item has aged past the window.
 */
export function createRetentionScheduler(deps: RetentionSchedulerDeps): RetentionScheduler {
  const logger = deps.logger.child({ task: 'retention-purge' });
  const queue = new Queue(QUEUE_NAME, { connection: redisConnection });

  const worker = new Worker(
    QUEUE_NAME,
    async () => {
      const purged = await deps.itemRepository.purgeStaleBodies(deps.retentionHours);
      logger.info('purged stale item bodies', { purged, retentionHours: deps.retentionHours });
    },
    { connection: redisConnection },
  );

  worker.on('failed', (_job, error) => {
    logger.error('retention purge job failed', { error: error.message });
  });

  return {
    async start() {
      await queue.upsertJobScheduler(JOB_ID, { pattern: CRON_PATTERN }, { name: JOB_ID });
      logger.info('retention scheduler started', { pattern: CRON_PATTERN, retentionHours: deps.retentionHours });
    },

    async stop() {
      await closeSchedulerGracefully(worker, queue, logger, 'retention-purge');
    },
  };
}
