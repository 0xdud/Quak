import type { Fetcher, FetchRequest, FetchResult, Logger } from '../../core/ports';
import { TransientError } from '../../core/errors';
import { sleep } from './sleep';

/**
 * Retries only `TransientError` — a `PermanentError` (robots disallow, 404,
 * bad selector) propagates on the first attempt, since retrying it just
 * burns time on something that will never succeed. This is the outermost
 * decorator in the standard composition, so a retry re-enters rate limiting
 * too, not just the raw HTTP call.
 */
export class RetryingFetcher implements Fetcher {
  constructor(
    private readonly inner: Fetcher,
    private readonly logger: Logger,
    private readonly maxAttempts = 3,
    private readonly baseDelayMs = 500,
  ) {}

  async fetch(request: FetchRequest): Promise<FetchResult> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.inner.fetch(request);
      } catch (error) {
        if (!(error instanceof TransientError) || attempt >= this.maxAttempts) throw error;
        const delayMs = this.baseDelayMs * 2 ** (attempt - 1);
        this.logger.warn('retrying fetch after transient error', {
          url: request.url,
          attempt,
          delayMs,
          error: (error as Error).message,
        });
        await sleep(delayMs);
      }
    }
  }
}
