import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createApp } from '../src/app.ts';
import { intake } from '../src/ai/intake.ts';

const prompt = 'Công ty tôi vừa cấp cho nhân viên Nguyễn Văn A một chiếc MacBook Air M4 để làm việc, giúp tôi soạn giấy tờ bàn giao.';
const facts = JSON.parse(readFileSync(new URL('../examples/handover.valid.json', import.meta.url)));

test('local conversation asks only for gaps, corrects dates and reaches the draft API', async t => {
  const server = createApp().listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  async function post(body, route = 'intake', status = 200) {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + route, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    assert.equal(res.status, status);
    return res.json();
  }
  let turn = await post({ prompt });
  assert.equal(turn.field, 'delivering_party.organization');
  assert.equal(turn.answers['receiving_party.name'], 'Nguyễn Văn A');
  const asked = new Set();
  while (turn.status === 'needs_input') {
    const { field, answers } = turn;
    assert.ok(!asked.has(field) && !Object.hasOwn(answers, field));
    asked.add(field);
    if (field === 'handover_date') {
      turn = await post({ field, answers, answer: '2026-02-30' });
      assert.equal(turn.field, field);
      assert.ok(turn.error);
    }
    const answer = field.split('.').reduce((obj, key) => obj[key], facts);
    turn = await post({ field, answers: turn.answers, answer });
  }
  assert.equal(turn.status, 'confirm_facts');
  assert.equal(turn.facts.receiving_party.name, 'Nguyễn Văn A');
  assert.equal(turn.facts.items[0].name, 'MacBook Air M4');
  assert.equal(turn.facts.items[0].quantity, 1);
  assert.equal(turn.facts.purpose, 'làm việc');
  assert.equal((await post(turn.facts, 'handovers/drafts')).success, true);
  await post({ answers: {}, field: '__proto__', answer: 'x' }, 'intake', 422);
});

test('abstains instead of filling a different or ambiguous document', async () => {
  for (const [input, status] of [
    ['Hợp đồng thuê nhà', 'unsupported'], ['Giúp tôi làm giấy tờ', 'unknown'],
    [prompt.replace('vừa', 'không'), 'unknown'],
    [prompt.replace(' để', ' và một chiếc máy in để'), 'multiple_items'], [' ', 'invalid_input']
  ]) assert.equal((await intake({ prompt: input })).status, status);
});

test('does not collapse a second item into a single name or count units in the purpose', async () => {
  const list = prompt.replace(' để', ' và một máy quét để');
  assert.deepEqual(await intake({ prompt: list }), { status: 'multiple_items' });
  const single = await intake({ prompt: prompt.replace('làm việc', 'kiểm tra một chiếc xe') });
  assert.equal(single.answers['items.0.name'], 'MacBook Air M4');
});

test('provider routes a list without inventing a single row', async () => {
  const input = { prompt: 'Bàn giao một laptop và một máy quét.' };
  const provider = { async generate({ system }) {
    assert.ok(system.includes('{"type":"multiple_items","answers":{}}'));
    return '{"type":"multiple_items","answers":{}}';
  } };
  assert.deepEqual(await intake(input, provider), { status: 'multiple_items' });
  await assert.rejects(intake(input, { generate: async () =>
    '{"type":"device_handover","answers":{"items.1.name":"máy quét"}}' }), { code: 'invalid_response' });
});

test('provider extracts quoted spans only on the initial turn', async () => {
  let calls = 0;
  const provider = { async generate(request) {
    calls++;
    assert.deepEqual(JSON.parse(request.input), { prompt });
    return JSON.stringify({ type: 'device_handover', answers: { 'items.0.name': 'MacBook Air M4' } });
  } };
  const { field, answers } = await intake({ prompt }, provider);
  const next = await intake({ field, answers, answer: 'Đơn vị mẫu' }, provider);
  assert.equal(next.answers['items.0.name'], 'MacBook Air M4');
  assert.equal(calls, 1);
  for (const raw of ['{}', '{"type":"unknown","type":"device_handover","answers":{}}',
    '{"type":"device_handover","answers":{"place":"Hà Nội"}}',
    '{"type":"device_handover","answers":{"unexpected":"M4"}}'])
    await assert.rejects(intake({ prompt }, { generate: async () => raw }), { code: 'invalid_response' });
});
