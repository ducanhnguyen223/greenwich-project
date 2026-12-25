import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateHandoverInput } from '../src/handover-input.ts';

const facts = () => ({
  document_number: 'DEMO-01', handover_date: '2026-12-06', place: 'Phòng mẫu',
  handover_intent: 'internal_use', purpose: 'Sử dụng thiết bị giả lập',
  responsibilities: 'Nội dung trách nhiệm do người nhập cung cấp',
  delivering_party: { name: 'Người giao giả', role: 'Nhân viên', organization: 'Đơn vị mẫu' },
  receiving_party: { name: 'Người nhận giả', role: 'Nhân viên', organization: 'Đơn vị mẫu' },
  items: [{ asset_id: 'TB-01', name: 'Laptop mẫu', serial: 'DEMO', quantity: 1,
    unit: 'Chiếc', condition: 'Tốt' }],
});
const errors = input => {
  const result = validateHandoverInput(input);
  assert.equal(result.success, false);
  assert.equal(Object.hasOwn(result, 'data'), false);
  return result.errors;
};
const codes = input => errors(input).map(({ code, path }) => ({ code, path }));

test('a visually empty required field is not a fact', () => {
  assert.equal(codes({...facts(),place:'\u200b\u200d'})[0].path[0],'place');
});

test('accepts complete facts using existing schemas and trims without mutating input', () => {
  const input = facts();
  input.place = '  Phòng mẫu  ';
  input.items[0].name = ' Laptop mẫu ';
  const original = structuredClone(input);
  const result = validateHandoverInput(input);
  assert.equal(result.success, true);
  assert.equal(result.data.place, 'Phòng mẫu');
  assert.equal(result.data.items[0].name, 'Laptop mẫu');
  assert.deepEqual(input, original);
  assert.equal(Object.hasOwn(result, 'errors'), false);
});

test('reports all missing top-level fields without filling defaults', () => {
  assert.deepEqual(codes({}), [
    { code: 'required', path: ['document_number'] },
    { code: 'required', path: ['handover_date'] },
    { code: 'required', path: ['place'] },
    { code: 'required', path: ['handover_intent'] },
    { code: 'required', path: ['purpose'] },
    { code: 'required', path: ['responsibilities'] },
    { code: 'required', path: ['delivering_party'] },
    { code: 'required', path: ['receiving_party'] },
    { code: 'required', path: ['items'] },
  ]);
});

test('distinguishes missing and blank nested fields from incorrect types', () => {
  const input = facts();
  delete input.receiving_party.role;
  input.delivering_party.name = '   ';
  input.items[0].quantity = '1';
  assert.deepEqual(codes(input), [
    { code: 'required', path: ['delivering_party', 'name'] },
    { code: 'required', path: ['receiving_party', 'role'] },
    { code: 'invalid_type', path: ['items', 0, 'quantity'] },
  ]);
});

test('retains date, intent and duplicate feedback together with exact row paths', () => {
  const input = facts();
  input.handover_date = '2026-04-31';
  input.handover_intent = 'loan';
  input.items.push({ ...input.items[0], asset_id: ' tb-01 ' });
  assert.deepEqual(codes(input), [
    { code: 'invalid_date', path: ['handover_date'] },
    { code: 'invalid_value', path: ['handover_intent'] },
    { code: 'duplicate_asset_id', path: ['items', 1, 'asset_id'] },
  ]);
});

test('reports unknown fields at their own path, without exposing supplied values', () => {
  const input = facts();
  input.receiving_party.extra = 'PRIVATE-FIXTURE';
  input.extra = 'PRIVATE-FIXTURE';
  const issues = errors(input);
  assert.deepEqual(issues.map(({ code, path }) => ({ code, path })), [
    { code: 'unknown_field', path: ['receiving_party', 'extra'] },
    { code: 'unknown_field', path: ['extra'] },
  ]);
  assert.equal(JSON.stringify(issues).includes('PRIVATE-FIXTURE'), false);
  for (const issue of issues) assert.equal(typeof issue.message, 'string');
});

test('preserves limits and rejects malformed roots without throwing', () => {
  for (const input of [null, [], 'facts', 42]) {
    assert.deepEqual(codes(input), [{ code: 'invalid_type', path: [] }]);
  }
  assert.deepEqual(codes(undefined), [{ code: 'required', path: [] }]);
  const input = facts();
  input.items[0].quantity = 0;
  assert.deepEqual(codes(input), [{ code: 'too_small', path: ['items', 0, 'quantity'] }]);
  input.items[0].quantity = 1;
  input.purpose = 'x'.repeat(2001);
  assert.deepEqual(codes(input), [{ code: 'too_big', path: ['purpose'] }]);
  input.purpose = 'Mẫu';
  input.items = [];
  assert.deepEqual(codes(input), [{ code: 'too_small', path: ['items'] }]);
});

test('reports one actionable date error even when both format and calendar checks fail', () => {
  for (const [value, code] of [['06/12/2026', 'invalid_date'], ['', 'required'], ['  ', 'required']]) {
    const input = facts();
    input.handover_date = value;
    assert.deepEqual(codes(input), [{ code, path: ['handover_date'] }]);
  }
});

test('rejects XML-forbidden or ill-formed Unicode before review with exact field errors', () => {
  for (const invalid of ['\u0000','\u000B','\u001F','\uFFFE','\uFFFF','\uD800','\uDC00']) {
    const input = facts();
    input.purpose = 'Trước'+invalid+'sau';
    input.delivering_party.name = invalid+'Tên giả';
    input.items[0].serial = 'SERIAL'+invalid;
    assert.deepEqual(codes(input), [
      {code:'invalid_text',path:['purpose']},
      {code:'invalid_text',path:['delivering_party','name']},
      {code:'invalid_text',path:['items',0,'serial']},
    ]);
  }
  const input = facts(); input.place = '\u000B';
  assert.deepEqual(codes(input), [{code:'invalid_text',path:['place']}]);
});

test('preserves allowed XML Unicode, emoji, Vietnamese, tabs and newlines', () => {
  const input = facts();
  input.purpose = 'Tiếng Việt 😀 <A> & B\tC\r\nD';
  input.items[0].name = 'Máy giả 𠀀';
  const result = validateHandoverInput(input);
  assert.equal(result.success,true);
  assert.deepEqual(result.data,input);
});
