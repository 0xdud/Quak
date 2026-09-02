import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBvbDate } from './parse-ro-date';

test('parseBvbDate: zero-padded hour, summer (EEST, +3)', () => {
  assert.equal(parseBvbDate('02.09.2026 18:25')?.toISOString(), '2026-09-02T15:25:00.000Z');
});

test('parseBvbDate: single-digit hour, not zero-padded — a real BVB formatting quirk (confirmed 2026-09-02, 137/413 rows)', () => {
  assert.equal(parseBvbDate('02.09.2026 9:39')?.toISOString(), '2026-09-02T06:39:00.000Z');
});

test('parseBvbDate: winter (EET, +2)', () => {
  assert.equal(parseBvbDate('02.01.2026 18:25')?.toISOString(), '2026-01-02T16:25:00.000Z');
});

test('parseBvbDate: unparseable input returns null rather than throwing', () => {
  assert.equal(parseBvbDate('not a date'), null);
  assert.equal(parseBvbDate(''), null);
});
