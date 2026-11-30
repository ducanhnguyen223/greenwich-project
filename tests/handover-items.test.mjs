import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handoverItemsSchema } from '../src/handover-items.ts';

const item = {
  asset_id: 'DEMO-001', name: 'Máy tính mẫu', serial: 'SERIAL-DEMO-001',
  quantity: 1, unit: 'Chiếc', condition: 'Hoạt động bình thường',
};
const textFields = ['asset_id', 'name', 'serial', 'unit', 'condition'];

test('accepts one through thirty complete equipment entries', () => {
  assert.deepEqual(handoverItemsSchema.parse([item]), [item]);
  const items = Array.from({ length: 30 }, (_, i) => ({ ...item, asset_id: `DEMO-${i}` }));
  assert.deepEqual(handoverItemsSchema.parse(items), items);
});

test('rejects empty, oversized and malformed equipment lists', () => {
  for (const input of [[], Array(31).fill(item), null, undefined, {}, 'items', 1, [null], [undefined], [[]], Array(1)]) {
    assert.equal(handoverItemsSchema.safeParse(input).success, false);
  }
});

test('requires an integer quantity from one through one hundred thousand', () => {
  for (const quantity of [1, 100000]) {
    assert.equal(handoverItemsSchema.safeParse([{ ...item, quantity }]).success, true);
  }
  for (const quantity of [0, -1, 1.5, 100001, NaN, Infinity, -Infinity, '1', null, undefined, true]) {
    const result = handoverItemsSchema.safeParse([{ ...item, quantity }]);
    assert.equal(result.success, false, `Invalid quantity: ${String(quantity)}`);
    assert(result.error.issues.some(issue => issue.path.join('.') === '0.quantity'));
  }
  const { quantity, ...missingQuantity } = item;
  assert.equal(handoverItemsSchema.safeParse([missingQuantity]).success, false);
});

test('trims text field edges without changing Vietnamese content or input', () => {
  for (const field of textFields) {
    const input = [{ ...item, [field]: '  Thiết bị  mẫu  ' }];
    assert.equal(handoverItemsSchema.parse(input)[0][field], 'Thiết bị  mẫu');
    assert.equal(input[0][field], '  Thiết bị  mẫu  ');
  }
});

test('rejects missing, blank and non-string equipment details at the correct path', () => {
  for (const field of textFields) {
    for (const value of [undefined, null, '', ' \t\n ', 1, true, [], {}]) {
      const input = { ...item, [field]: value };
      if (value === undefined) delete input[field];
      const result = handoverItemsSchema.safeParse([item, input]);
      assert.equal(result.success, false, `${field}: ${String(value)}`);
      assert(result.error.issues.some(issue => issue.path.join('.') === `1.${field}`));
    }
  }
});

test('rejects unknown equipment fields instead of stripping them', () => {
  const result = handoverItemsSchema.safeParse([{ ...item, price: 5000000 }]);
  assert.equal(result.success, false);
  assert(result.error.issues.some(issue => issue.path.join('.') === '0'));
});

test('bounds each text field by Unicode code points after trimming', () => {
  for (const field of textFields) {
    for (const [value, accepted] of [
      [' ộ ', true], [' ' + 'ộ'.repeat(2000) + ' ', true], ['ộ'.repeat(2001), false],
      ['😀'.repeat(2000), true], ['😀'.repeat(2001), false],
    ]) {
      const result = handoverItemsSchema.safeParse([{ ...item, [field]: value }]);
      assert.equal(result.success, accepted, field);
      if (!accepted) assert(result.error.issues.some(issue => issue.path.join('.') === `0.${field}`));
    }
  }
});
