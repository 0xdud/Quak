import type { ConnectionOptions } from 'bullmq';
import { env } from '../../env';

/**
 * `maxRetriesPerRequest: null` is required by BullMQ for any connection used
 * by a `Worker` — its blocking commands need unlimited retries, and omitting
 * this throws at construction time.
 */
export const redisConnection: ConnectionOptions = {
  host: env.REDIS_HOST,
  port: env.REDIS_PORT,
  maxRetriesPerRequest: null,
};
