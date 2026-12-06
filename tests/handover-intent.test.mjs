import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { handoverIntentSchema, handoverIntentLabels } from '../src/handover-intent.ts';

const choices = [
  ['internal_use', 'Giao để quản lý/sử dụng; không thể hiện chuyển quyền sở hữu'],
  ['temporary_loan', 'Giao tạm thời; có thỏa thuận về thời hạn hoặc việc hoàn trả'],
  ['ownership_transfer', 'Giao kèm thỏa thuận về chuyển quyền sở hữu'],
];

test('accepts each explicit handover intent without changing its value', () => {
  for (const [value] of choices) assert.equal(handoverIntentSchema.parse(value), value);
});

test('rejects missing, malformed and guessed intents rather than choosing a default', () => {
  for (const value of [
    undefined, null, '', ' ', 'loan', 'INTERNAL_USE', 'internal_use ', ' temporary_loan',
    'ownership_transfer\n', '__proto__', 0, true, {}, [], ...choices.map(([, label]) => label),
  ]) {
    assert.equal(handoverIntentSchema.safeParse(value).success, false, JSON.stringify(value));
  }
});

test('requires the handover_intent field in a containing payload and reports its path', () => {
  const payload = z.strictObject({ handover_intent: handoverIntentSchema });
  for (const [input, hasIntent] of [[{}, false], [{ handover_intent: 'loan' }, true]]) {
    const result = payload.safeParse(input);
    assert.equal(result.success, false);
    assert.deepEqual(result.error.issues.map(issue => issue.path), [['handover_intent']]);
    assert.equal(Object.hasOwn(input, 'handover_intent'), hasIntent);
  }
  assert.deepEqual(payload.parse({ handover_intent: 'temporary_loan' }),
    { handover_intent: 'temporary_loan' });
});

test('offers exactly the accepted intents with Vietnamese labels that distinguish ownership', () => {
  assert.deepEqual(Object.keys(handoverIntentLabels).sort(),
    ['internal_use', 'ownership_transfer', 'temporary_loan']);
  for (const [value, label] of choices) assert.equal(handoverIntentLabels[value], label);
});

test('prevents callers from changing labels or adding an unintended choice', () => {
  assert.throws(() => { handoverIntentLabels.internal_use = 'Chuyển quyền sở hữu'; }, TypeError);
  assert.throws(() => { handoverIntentLabels.other = 'Khác'; }, TypeError);
  assert.equal(handoverIntentLabels.internal_use, choices[0][1]);
  assert.equal(handoverIntentSchema.safeParse('other').success, false);
});
