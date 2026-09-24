import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryLogger } from '../../core/test-support';
import { closeSchedulerGracefully } from './graceful-close';

/** Minimal shape `closeSchedulerGracefully` actually calls — avoids constructing a real BullMQ Worker/Queue (which needs a live Redis connection) just to test the timeout logic. */
function fakeWorker(behavior: () => Promise<void>) {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    close: () => {
      calls++;
      return behavior();
    },
  };
}

function fakeQueue(behavior: () => Promise<void> = async () => {}) {
  let closed = false;
  return {
    get closed() {
      return closed;
    },
    close: async () => {
      await behavior();
      closed = true;
    },
  };
}

test('closeSchedulerGracefully: a worker and queue that close promptly finish with no warning', async () => {
  const worker = fakeWorker(async () => {});
  const queue = fakeQueue();
  const logger = new MemoryLogger();

  await closeSchedulerGracefully(worker as never, queue as never, logger, 'test-scheduler');

  assert.equal(worker.calls, 1);
  assert.equal(queue.closed, true);
  assert.equal(logger.getEntries().some((e) => e.level === 'warn'), false, 'no warning when the close finishes within budget');
});

test('closeSchedulerGracefully: a worker whose close() never resolves times out with a warning instead of hanging', async () => {
  const worker = fakeWorker(() => new Promise(() => {}));
  const queue = fakeQueue();
  const logger = new MemoryLogger();

  const start = Date.now();
  await closeSchedulerGracefully(worker as never, queue as never, logger, 'test-scheduler', 20);
  const elapsed = Date.now() - start;

  assert.equal(queue.closed, false, 'the queue is never reached if worker.close() itself never resolves');
  assert.ok(logger.getEntries().some((e) => e.level === 'warn' && e.message.includes('did not close within 20ms')));
  assert.ok(elapsed < 1000, `must resolve close to the configured budget, not hang (took ${elapsed}ms)`);
});

test('closeSchedulerGracefully: worker.close() resolving but queue.close() hanging still times out cleanly, not left waiting forever', async () => {
  const worker = fakeWorker(async () => {});
  const queue = fakeQueue(() => new Promise(() => {}));
  const logger = new MemoryLogger();

  const start = Date.now();
  await closeSchedulerGracefully(worker as never, queue as never, logger, 'test-scheduler', 20);
  const elapsed = Date.now() - start;

  assert.ok(logger.getEntries().some((e) => e.level === 'warn' && e.message.includes('did not close within 20ms')));
  assert.ok(elapsed < 1000, `must not wait on a hanging queue.close() either (took ${elapsed}ms)`);
});
