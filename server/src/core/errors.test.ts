/**
 * The whole point of this taxonomy is that a retry queue can decide what to
 * do with `instanceof TransientError` alone — these tests are really just
 * pinning that hierarchy down so a future refactor can't quietly invert it.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FetchError, ParseError, PermanentError, TransientError } from './errors';

test('FetchError is transient (retry-worthy) by default', () => {
  const error = new FetchError('timed out', 'bursa');
  assert.ok(error instanceof TransientError);
  assert.ok(!(error instanceof PermanentError));
  assert.equal(error.sourceId, 'bursa');
  assert.equal(error.name, 'FetchError');
});

test('ParseError is permanent (never retried) by default', () => {
  const error = new ParseError('selector matched nothing', 'bvb-reports');
  assert.ok(error instanceof PermanentError);
  assert.ok(!(error instanceof TransientError));
  assert.equal(error.sourceId, 'bvb-reports');
});

test('a source can throw PermanentError directly for a definitively unretryable fetch (e.g. 404)', () => {
  const error = new (class extends PermanentError {})('404 not found');
  assert.ok(error instanceof PermanentError);
  assert.ok(!(error instanceof TransientError), 'a 404 must never be classified as retry-worthy');
});

test('cause is preserved for debugging without relying on the ES2022 Error.cause lib', () => {
  const underlying = new Error('ECONNRESET');
  const error = new FetchError('fetch failed', 'bursa', { cause: underlying });
  assert.equal(error.cause, underlying);
});
