import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { handoverDateSchema } from '../src/handover-date.ts';

test('accepts valid date-only values without changing the supplied string', () => {
  for (const value of ['0001-01-01', '0099-12-31', '2026-12-06', '2027-01-01', '9999-12-31']) {
    assert.equal(handoverDateSchema.parse(value), value);
  }
});

test('accepts leap days only in Gregorian leap years', () => {
  for (const value of ['2000-02-29', '2024-02-29', '2028-02-29']) {
    assert.equal(handoverDateSchema.parse(value), value);
  }
  for (const value of ['1900-02-29', '2026-02-29', '2100-02-29']) {
    assert.equal(handoverDateSchema.safeParse(value).success, false, value);
  }
});

test('rejects impossible days instead of rolling them into the following month', () => {
  for (const value of ['2026-02-30', '2026-04-31', '2026-06-31', '2026-09-31', '2026-11-31']) {
    assert.equal(handoverDateSchema.safeParse(value).success, false, value);
  }
});

test('enforces month and day boundaries', () => {
  for (const value of ['2026-01-00', '2026-01-32', '2026-00-01', '2026-13-01']) {
    assert.equal(handoverDateSchema.safeParse(value).success, false, value);
  }
  for (const value of ['2026-01-31', '2026-04-30', '2026-02-28']) {
    assert.equal(handoverDateSchema.parse(value), value);
  }
});

test('requires exact YYYY-MM-DD without trimming, guessing or accepting timestamps', () => {
  for (const value of [
    '', '2026-2-01', '2026-02-1', '26-02-01', '10000-01-01', '06/12/2026',
    '2026/12/06', ' 2026-12-06', '2026-12-06 ', '2026-12-06\n',
    '2026-12-06T00:00:00Z', '2026-12-06T23:00:00-07:00',
  ]) {
    assert.equal(handoverDateSchema.safeParse(value).success, false, JSON.stringify(value));
  }
});

test('rejects non-string dates rather than coercing them', () => {
  for (const value of [undefined, null, 20261206, true, {}, [], new Date('2026-12-06')]) {
    assert.equal(handoverDateSchema.safeParse(value).success, false);
  }
});

test('can report the handover_date field when used in a containing payload', () => {
  const payload = z.strictObject({ handover_date: handoverDateSchema });
  const result = payload.safeParse({ handover_date: '2026-04-31' });
  assert.equal(result.success, false);
  assert.deepEqual(result.error.issues.map(issue => issue.path), [['handover_date']]);
});
