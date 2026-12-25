import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handoverItemsSchema } from '../src/handover-items.ts';

const item = {
  asset_id: 'DEMO-001', name: 'Máy tính mẫu', serial: 'SERIAL-DEMO-001',
  quantity: 1, unit: 'Chiếc', condition: 'Hoạt động bình thường',
};
const entries = ids => ids.map(asset_id => ({ ...item, asset_id }));

for (const [label, ids] of [
  ['identical IDs', ['TB-001', 'TB-001']],
  ['invisible separators', ['TB-001', 'T\u200bB-001\u200d']],
  ['case variants', ['tb-001', 'TB-001']],
  ['padded IDs', ['  TB-001 ', '\tTB-001\n']],
  ['canonical Unicode variants', ['MÁY-01', 'MA\u0301Y-01']],
  ['combined Vietnamese case and Unicode variants', [' máy-01 ', ' MA\u0301Y-01 ']],
]) {
  test('rejects duplicate asset IDs: ' + label, () => {
    const result = handoverItemsSchema.safeParse(entries(ids));
    assert.equal(result.success, false);
    assert.deepEqual(result.error.issues.map(({ code, path }) => ({ code, path })),
      [{ code: 'custom', path: [1, 'asset_id'] }]);
  });
}

test('reports every later occurrence without flagging the first or unrelated entries', () => {
  const result = handoverItemsSchema.safeParse(entries(['TB-01', 'TB-02', 'tb-01', 'TB-02', 'TB-01']));
  assert.equal(result.success, false);
  assert.deepEqual(result.error.issues.map(issue => issue.path),
    [[2, 'asset_id'], [3, 'asset_id'], [4, 'asset_id']]);
});

test('keeps genuinely distinct IDs even when equipment descriptions match', () => {
  const input = entries(['MA-01', 'MÁ-01', 'TB 01', 'TB01', 'A-01', 'Ａ-01']);
  assert.deepEqual(handoverItemsSchema.parse(input), input);
});

test('only trims output IDs, preserving case, Unicode representation and frozen input', () => {
  const input = Object.freeze(entries(['  ma\u0301y-01  ', '  TB-02  ']).map(Object.freeze));
  const output = handoverItemsSchema.parse(input);
  assert.deepEqual(output.map(entry => entry.asset_id), ['ma\u0301y-01', 'TB-02']);
  assert.deepEqual(input.map(entry => entry.asset_id), ['  ma\u0301y-01  ', '  TB-02  ']);
});

test('does not share seen IDs between separate handovers', () => {
  for (let i = 0; i < 2; i++) {
    assert.equal(handoverItemsSchema.safeParse(entries(['TB-01'])).success, true);
  }
});

test('retains field validation alongside duplicate detection without throwing', () => {
  const input = entries(['TB-01', 'tb-01']);
  input[1].quantity = 0;
  const result = handoverItemsSchema.safeParse(input);
  assert.equal(result.success, false);
  assert(result.error.issues.some(issue => issue.path.join('.') === '1.quantity'));
  assert(result.error.issues.some(issue => issue.path.join('.') === '1.asset_id'));
  for (const asset_id of [undefined, null, 42, {}, []]) {
    assert.equal(handoverItemsSchema.safeParse([{ ...item, asset_id }]).success, false);
  }
});
