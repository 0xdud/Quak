import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLogger } from './logging';
import { MemoryLogger } from './memory';

test('MemoryLogger: child() binds context onto every subsequent entry', () => {
  const root = new MemoryLogger();
  const taskLog = root.child({ market: 'RO', source: 'bursa' });

  taskLog.info('fetch started');
  taskLog.error('fetch failed', { statusCode: 503 });

  const entries = root.getEntries();
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0], { level: 'info', message: 'fetch started', context: { market: 'RO', source: 'bursa' } });
  assert.deepEqual(entries[1], {
    level: 'error',
    message: 'fetch failed',
    context: { market: 'RO', source: 'bursa', statusCode: 503 },
  });
});

test('MemoryLogger: nested child() layers context, and a grandchild is visible from the root', () => {
  const root = new MemoryLogger();
  const marketLog = root.child({ market: 'RO' });
  const taskLog = marketLog.child({ taskId: 'task-1' });

  taskLog.warn('slow response');

  assert.deepEqual(root.getEntries()[0].context, { market: 'RO', taskId: 'task-1' });
});

test('MemoryLogger: a child does not mutate its parent\'s bound context', () => {
  const root = new MemoryLogger();
  root.child({ market: 'RO' });
  root.info('root-level entry');

  assert.deepEqual(root.getEntries()[0].context, {}, "the sibling child's context must not leak into the parent");
});

test('createLogger: the pino-backed Logger implements the full port without throwing', () => {
  const logger = createLogger({ level: 'silent' });
  const child = logger.child({ market: 'RO' });

  assert.doesNotThrow(() => {
    child.debug('debug line');
    child.info('info line', { extra: 1 });
    child.warn('warn line');
    child.error('error line', { error: new Error('boom') });
  });
});
