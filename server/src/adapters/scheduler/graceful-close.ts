import type { Queue, Worker } from 'bullmq';
import type { Logger } from '../../core/ports';

/**
 * How long shutdown waits for one scheduler's worker+queue to close before
 * giving up on it and moving on. Found empirically against a real hang: a
 * source-fetch job whose `PdfEnrichingAdapter` has many attachments shares
 * one per-domain token bucket (`RateLimitedFetcher`, ~1 request/2s) across
 * all of them, so a large BVB batch can take minutes — and in the observed
 * case, `worker.close()` never resolved even once the job queue was empty.
 * `worker.close(true)` (force) was tried as a fallback and *also* never
 * resolved, so this doesn't bother calling it: past the budget, it just
 * gives up on this scheduler's own cleanup and returns. The process-level
 * watchdog in `index.ts` is what actually guarantees termination either way
 * — 2s here leaves three schedulers' worst case (6s) safely under the ~10s
 * grace period Docker/Kubernetes give a container before SIGKILL.
 */
const CLOSE_BUDGET_MS = 2_000;

export async function closeSchedulerGracefully(
  worker: Pick<Worker, 'close'>,
  queue: Pick<Queue, 'close'>,
  logger: Logger,
  name: string,
  budgetMs = CLOSE_BUDGET_MS,
): Promise<void> {
  let timeoutHandle: ReturnType<typeof setTimeout>;
  const attempt = worker.close().then(() => queue.close());

  const timedOut = await Promise.race([
    attempt.then(() => {
      clearTimeout(timeoutHandle);
      return false;
    }),
    new Promise<boolean>((resolve) => {
      timeoutHandle = setTimeout(() => resolve(true), budgetMs);
    }),
  ]);

  if (timedOut) {
    logger.warn(`${name} did not close within ${budgetMs}ms — abandoning its cleanup; the process exiting will reclaim the connection regardless`);
  }
}
