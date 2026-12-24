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

test('provider can abstain from splitting a list', async () => {
  const input = { prompt: 'Bàn giao một laptop và một máy quét.' };
  const provider = { async generate({ system }) {
    assert.ok(system.includes('{"type":"multiple_items","answers":{}}'));
    return '{"type":"multiple_items","answers":{}}';
  } };
  assert.deepEqual(await intake(input, provider), { status: 'multiple_items' });
  await assert.rejects(intake(input, { generate: async () =>
    '{"type":"device_handover","answers":{"items.1.name":"máy quét"}}' }), { code: 'invalid_response' });
});

test('keeps two rows through clarification, duplicate correction and confirmation', async () => {
  const input = { prompt: 'Bàn giao 1 chiếc Laptop mã A serial S1 tốt và 2 chiếc Webcam mã B mới.' };
  const rows = {
    'items.0.name': 'Laptop', 'items.0.quantity': '1', 'items.0.unit': 'chiếc',
    'items.0.asset_id': 'A', 'items.0.serial': 'S1', 'items.0.condition': 'tốt',
    'items.1.name': 'Webcam', 'items.1.quantity': '2', 'items.1.unit': 'chiếc',
    'items.1.asset_id': 'B', 'items.1.condition': 'mới'
  };
  let calls = 0;
  const provider = { async generate() {
    calls++;
    return JSON.stringify({ type: 'multiple_items', answers: rows });
  } };
  let turn = await intake(input, provider);
  assert.deepEqual(turn.answers, rows);
  const reply = answer => intake({ answers: turn.answers, field: turn.field, answer }, provider);
  for (let i = 0; i < 20 && turn.status === 'needs_input'; i++) {
    if (turn.field === 'items.1.serial') {
      assert.match(turn.question, /dòng 2/);
      turn = await reply('S2');
    } else {
      assert.ok(!turn.field.startsWith('items.'));
      turn = await reply(turn.field.split('.').reduce((obj, key) => obj[key], facts));
    }
  }
  assert.equal(turn.status, 'confirm_facts');
  assert.deepEqual(turn.facts.items.map(r => [r.name, r.quantity, r.serial]), [['Laptop', 1, 'S1'], ['Webcam', 2, 'S2']]);
  turn = await intake({ answers: turn.answers, field: 'items.1.asset_id', answer: 'a' }, provider);
  assert.equal(turn.field, 'items.1.asset_id');
  assert.ok(turn.error);
  turn = await reply('B');
  assert.equal(turn.status, 'confirm_facts');
  assert.equal(calls, 1);
});

test('rejects sparse, reversed, invented and out-of-bounds rows', async () => {
  const input = { prompt: 'Bàn giao Laptop và Webcam' };
  for (const answers of [
    { 'items.0.name': 'Laptop' }, { 'items.0.name': 'Laptop', 'items.2.name': 'Webcam' },
    { 'items.0.name': 'Webcam', 'items.1.name': 'Laptop' },
    { 'items.0.name': 'Laptop', 'items.1.name': 'Printer' },
    { 'items.0.name': 'Laptop', 'items.1.name': 'Webcam', 'items.30.name': 'Webcam' }
  ]) {
    const provider = { generate: async () => JSON.stringify({ type: 'multiple_items', answers }) };
    await assert.rejects(intake(input, provider), { code: 'invalid_response' });
  }
  for (const field of ['items.2.name', 'items.30.name', 'items.-1.name']) {
    assert.equal((await intake({ answers: { 'items.0.name': 'Laptop' }, field, answer: 'X' })).status, 'invalid_input');
  }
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
