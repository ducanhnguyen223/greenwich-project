import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createApp } from '../src/app.ts';
import { intake } from '../src/ai/intake.ts';

const prompt = 'Công ty tôi vừa cấp cho nhân viên Nguyễn Văn A một chiếc MacBook Air M4 để làm việc, giúp tôi soạn giấy tờ bàn giao.';
const facts = JSON.parse(readFileSync(new URL('../examples/handover.valid.json', import.meta.url)));

test('read an explicit list with a pending recipient without asking a provider to guess',async()=>{
  const prompt='Người nhận chưa xác định. Lập biên bản bàn giao 5 chiếc Máy đo L2, dùng để đo nhiệt độ.';
  for (const provider of [undefined,{generate:async()=>assert.fail('unnecessary provider request')}]) {
    const turn=await intake({prompt},provider);
    assert.equal(turn.status,'needs_input');
    assert.deepEqual(turn.answers,{'items.0.quantity':'5','items.0.name':'Máy đo L2','items.0.unit':'chiếc',purpose:'đo nhiệt độ'});
  }
});

test('offline separates counted rows and does not silently merge ambiguous equipment',async()=>{
  const turn=await intake({prompt:'Soạn giấy bàn giao: 2 chiếc Máy A serial S-8 và 1 chiếc Máy B.'});
  assert.deepEqual(turn.answers,{'items.0.name':'Máy A','items.0.serial':'S-8','items.0.quantity':'2','items.0.unit':'chiếc',
    'items.1.name':'Máy B','items.1.quantity':'1','items.1.unit':'chiếc'});
  for(const text of ['Không bàn giao 2 chiếc Máy A.', 'Bàn giao 2 chiếc Máy A và Máy B.',
    'Bàn giao 1 chiếc Máy A hoặc 2 chiếc Máy B.', 'Bàn giao 1 chiếc Máy A cho Nam.'])
    assert.equal((await intake({prompt:text})).answers,undefined);
});

test('offline organization correction requires confirmation and retains the other side',async()=>{
  const field='delivering_party.organization';
  const answers={[field]:'Đơn vị Mẫu M','receiving_party.organization':'Đơn vị Mẫu N'};
  const turn=await intake({field,answers,message:'Đổi đơn vị giao thành Đơn vị Mẫu P.'});
  assert.equal(turn.status,'needs_clarification');
  assert.deepEqual(turn.answers,answers);
  assert.deepEqual(turn.proposed,{[field]:'Đơn vị Mẫu P'});
  assert.equal((await intake({field,answers,message:'Không đổi đơn vị giao thành Đơn vị Mẫu P.'})).status,'provider_required');
  assert.equal((await intake({field,answers,message:'Đổi đơn vị nhận thành Đơn vị Mẫu P.'})).status,'provider_required');
});

test('do not treat the borrowing company as its representative', async()=>{
  const prompt='Soạn biên bản cho Công ty Mẫu Trúc mượn 1 chiếc Canon R8 trong 7 ngày.';
  for(const name of ['Công ty Mẫu Trúc','Mẫu Trúc']) {
    const answers={'receiving_party.name':name,'items.0.name':'Canon R8'};
    const turn=await intake({prompt},{generate:async()=>JSON.stringify({type:'device_handover',answers})});
    assert.equal(turn.answers['receiving_party.organization'],'Công ty Mẫu Trúc');
    assert.equal(turn.answers['receiving_party.name'],undefined);
    assert.equal(turn.field,'loan_start');
  }
  const org = 'receiving_party.organization';
  const uncertain = await intake({prompt},{generate:async()=>JSON.stringify({
    type:'device_handover',answers:{[org]:'Trúc'}
  })});
  assert.equal(uncertain.field,org);
  assert.equal(uncertain.answers.loan_duration,'7 ngày');
});

test('never count a model number, partial quantity or duration as equipment', async () => {
  for (const [description, count] of [['Canon R8','8'],['12 chiếc Canon R8','1'],['Canon R8 trong 7 ngày','7']]) {
    const turn = await intake({prompt:'Bàn giao '+description}, {generate:async()=>JSON.stringify({
      type:'device_handover', answers:{'items.0.name':'Canon R8','items.0.quantity':count}
    })});
    assert.equal(turn.answers['items.0.name'],'Canon R8');
    assert.equal(turn.answers['items.0.quantity'],undefined);
    assert.equal(turn.field,'items.0.quantity');
  }
});

test('ask again for swapped cells without losing names or valid cells', async () => {
  const prompt = 'Bàn giao 1 chiếc Máy A serial T1 và 2 chiếc Máy B serial T2';
  const answers = {'items.0.name':'Máy A','items.1.name':'Máy B',
    'items.0.serial':'T2','items.1.serial':'T1','items.0.quantity':'2','items.1.quantity':'1'};
  const result = await intake({prompt},{generate:async()=>JSON.stringify({type:'multiple_items',answers})});
  assert.deepEqual(result.answers,{'items.0.name':'Máy A','items.1.name':'Máy B'});
  assert.match(result.question,/dòng 1/);
  const correct = {...answers,'items.0.serial':'T1','items.1.serial':'T2','items.0.quantity':'1','items.1.quantity':'2'};
  const kept = await intake({prompt},{generate:async()=>JSON.stringify({type:'multiple_items',answers:correct})});
  assert.deepEqual(kept.answers,correct);
  const one = {type:'device_handover',answers:{'items.0.name':'Máy A'}};
  assert.equal((await intake({prompt},{generate:async()=>JSON.stringify(one)})).status,'multiple_items');
});

test('follow-up cannot turn a partial count into a quantity', async () => {
  const field = 'items.0.quantity';
  const turn = await intake({answers:{'items.0.name':'Canon R8'},field,message:'12 chiếc'},
    {generate:async()=>JSON.stringify({answers:{[field]:'1'}})});
  assert.equal(turn.answers[field],undefined);
  assert.equal(turn.field,field);
});

test('clarifies a second allocation instead of silently dropping a recipient', async () => {
  for (const join of [', ', ' và ']) {
    const prompt = 'Bàn giao cho nhân viên A một chiếc laptop để học'+join+'giao cho nhân viên B một chiếc máy in để in.';
    assert.equal((await intake({prompt})).status,'multiple_items');
  }
  assert.equal((await intake({prompt:prompt.normalize('NFD')})).answers['items.0.name'],'MacBook Air M4');
});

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
  const typed = {document_type:turn.document_type, answers:turn.answers, field:turn.field};
  const manual = await post({...typed, message:'Công ty Mẫu Việt'});
  assert.equal(manual.status,'provider_required');
  assert.equal(manual.document_type,'device_handover');
  assert.deepEqual(manual.answers,turn.answers);
  for (const document_type of ['unknown','software_services_agreement',null])
    await post({...typed,document_type,answer:'X'},'intake',422);
  await post({...typed,answer:'X',message:'Y'},'intake',422);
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
    assert.equal(turn.document_type,'device_handover');
    turn = await post({ document_type:turn.document_type, field, answers: turn.answers, answer });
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
