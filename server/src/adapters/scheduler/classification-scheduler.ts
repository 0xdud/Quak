import { Queue, Worker } from 'bullmq';
import type { ClassificationService, Logger } from '../../core';
import { closeSchedulerGracefully } from './graceful-close';
import { redisConnection } from './redis-connection';

const QUEUE_NAME = 'classification-sweep';
const JOB_ID = 'classification-sweep';

export interface ClassificationSchedulerDeps {
  classificationService: Pick<ClassificationService, 'classifyPending'>;
  logger: Logger;
}

export interface ClassificationScheduler {
  start(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * A repeatable sweep, independent of the source-fetch schedulers: T4.1 runs
 * once per cluster, not per item, so it can't piggyback on the ingestion
 * job the way clustering/entity-tagging do — a cluster only becomes eligible
 * once `findPendingClassification`'s settle window has passed, which has
 * nothing to do with any single source's poll cycle.
 */
export function createClassificationScheduler(intervalMs: number, deps: ClassificationSchedulerDeps): ClassificationScheduler {
  const logger = deps.logger.child({ task: 'classification-sweep' });
  const queue = new Queue(QUEUE_NAME, { connection: redisConnection });

  const worker = new Worker(
    QUEUE_NAME,
    async () => {
      const result = await deps.classificationService.classifyPending();
      if (result.classified > 0 || result.dropped > 0 || result.failed > 0) {
        logger.info('classification sweep complete', { ...result });
      }
    },
    { connection: redisConnection },
  );

  worker.on('failed', (_job, error) => {
    logger.error('classification sweep job failed', { error: error.message });
  });

  return {
    async start() {
      await queue.upsertJobScheduler(JOB_ID, { every: intervalMs }, { name: JOB_ID });
      logger.info('classification scheduler started', { intervalMs });
    },

    async stop() {
      await closeSchedulerGracefully(worker, queue, logger, 'classification-sweep');
    },
  };
}
