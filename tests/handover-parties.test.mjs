import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handoverPartiesSchema } from '../src/handover-parties.ts';

const party = { name: 'Nguyễn Văn Mẫu', role: 'Nhân viên', organization: 'Đơn vị Demo' };
const valid = {
  delivering_party: party,
  receiving_party: { ...party, name: 'Trần Thị Mẫu' },
};
const sides = ['delivering_party', 'receiving_party'];
const fields = ['name', 'role', 'organization'];

test('accepts complete handover parties without inventing extra requirements', () => {
  assert.deepEqual(handoverPartiesSchema.parse(valid), valid);
  assert.equal(handoverPartiesSchema.safeParse({ ...valid, receiving_party: party }).success, true);
});

test('trims field edges while preserving Vietnamese text and internal spaces', () => {
  for (const side of sides) {
    const input = structuredClone(valid);
    input[side] = { name: '  Nguyễn  Văn Mẫu  ', role: '\tNhân viên\n', organization: ' Đơn vị Demo ' };
    assert.deepEqual(handoverPartiesSchema.parse(input)[side], {
      name: 'Nguyễn  Văn Mẫu', role: 'Nhân viên', organization: 'Đơn vị Demo',
    });
    assert.equal(input[side].name, '  Nguyễn  Văn Mẫu  ', 'validation must not mutate input');
  }
});

test('rejects malformed payloads and missing or malformed parties', () => {
  for (const input of [null, undefined, [], 1, true, 'handover']) {
    assert.equal(handoverPartiesSchema.safeParse(input).success, false);
  }
  for (const side of sides) {
    for (const value of [undefined, null, [], 1, true, 'person']) {
      const result = handoverPartiesSchema.safeParse({ ...valid, [side]: value });
      assert.equal(result.success, false);
      assert(result.error.issues.some(issue => issue.path.join('.') === side));
    }
    const input = { ...valid };
    delete input[side];
    assert.equal(handoverPartiesSchema.safeParse(input).success, false);
  }
});

test('reports the exact path for every missing, blank or mistyped party field', () => {
  for (const side of sides) {
    for (const field of fields) {
      for (const value of [undefined, null, '', ' \t\n ', 1, true, [], {}]) {
        const input = structuredClone(valid);
        input[side][field] = value;
        if (value === undefined) delete input[side][field];
        const result = handoverPartiesSchema.safeParse(input);
        assert.equal(result.success, false, `${side}.${field} must reject ${String(value)}`);
        assert(result.error.issues.some(issue => issue.path.join('.') === `${side}.${field}`));
      }
    }
  }
});

test('rejects unknown fields instead of silently stripping them', () => {
  assert.equal(handoverPartiesSchema.safeParse({ ...valid, email: 'fixture@example.invalid' }).success, false);
  for (const side of sides) {
    const result = handoverPartiesSchema.safeParse({ ...valid, [side]: { ...party, email: 'fixture@example.invalid' } });
    assert.equal(result.success, false);
    assert(result.error.issues.some(issue => issue.path.join('.') === side));
  }
});

test('enforces each field length after trimming, including Unicode code points', () => {
  for (const side of sides) {
    for (const field of fields) {
      for (const [value, accepted] of [
        [' ộ ', true], [' ' + 'ộ'.repeat(2000) + ' ', true], ['ộ'.repeat(2001), false],
        ['😀'.repeat(1000) + 'a', true], ['😀'.repeat(2000), true], ['😀'.repeat(2001), false],
      ]) {
        const input = structuredClone(valid);
        input[side][field] = value;
        assert.equal(handoverPartiesSchema.safeParse(input).success, accepted, `${side}.${field}: length ${value.trim().length}`);
      }
    }
  }
});
