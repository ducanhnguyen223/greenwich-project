import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { intake } from '../src/ai/intake.ts';

const field = 'delivering_party.organization';
const answers = { 'items.0.name': 'Laptop', 'items.0.serial': 'PRIVATE-DEMO' };
const message = 'Bên giao là Công ty Mẫu, người giao Minh A, Trưởng phòng IT, bàn giao ngày mai.';
const additions = { [field]: 'Công ty Mẫu', 'delivering_party.name': 'Minh A', 'delivering_party.role': 'Trưởng phòng IT' };
const fake = values => ({ generate: async () => JSON.stringify({ answers: values }) });

test('HTTP follow-up collects several fields without sharing history or guessing a date', async t => {
  const requests = [];
  const intakeProvider = { async generate({ input }) {
    requests.push(JSON.parse(input));
    return JSON.stringify({ answers: requests.length === 1 ? { ...additions, handover_date: 'ngày mai' }
      : { handover_date: '2027-01-02' } });
  } };
  const server = createApp({ intakeProvider }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  async function post(body) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/intake', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const first = await post({ answers, field, message });
  assert.equal(first.field, 'handover_date');
  assert.deepEqual(first.answers, { ...answers, ...additions });
  const second = await post({ answers: first.answers, field: first.field, message: 'Ngày 2027-01-02' });
  assert.equal(second.field, 'receiving_party.name');
  assert.deepEqual(second.answers, { ...first.answers, handover_date: '2027-01-02' });
  assert.deepEqual(requests, [{ field, message }, { field: first.field, message: 'Ngày 2027-01-02' }]);
});

test('conflicting suggestions are not applied until a manual choice', async () => {
  const previous = { ...answers, [field]: 'Đơn vị cũ' };
  const result = await intake({ answers: previous, field, message }, fake(additions));
  assert.equal(result.status, 'needs_clarification');
  assert.deepEqual(result.answers, previous);
  assert.deepEqual(result.conflicts, [field]);
  assert.deepEqual(result.proposed, additions);
  const resolved = await intake({ answers: result.answers, field, answer: result.proposed[field] });
  assert.equal(resolved.answers[field], additions[field]);
});

test('rejects invented, cross-row, duplicate and invalid follow-ups', async () => {
  const body = { answers, field, message };
  assert.equal((await intake(body)).status, 'provider_required');
  assert.equal((await intake({ ...body, field: 'items.1.serial' })).status, 'invalid_input');
  for (const provider of [fake({ place: 'Hà Nội' }), fake({ 'items.0.serial': 'Minh A' }),
    { generate: async () => '{"answers":{},"answers":{}}' }]) {
    await assert.rejects(intake(body, provider), { code: 'invalid_response' });
  }
});
