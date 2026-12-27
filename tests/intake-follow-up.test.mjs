import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { intake } from '../src/ai/intake.ts';
import { buildHandoverDraft } from '../src/handover-draft.ts';
import { readFileSync } from 'node:fs';

test('retain a quoted loan duration, ask only about its start and include both in the draft',async()=>{
  const prompt='Soạn biên bản cho Công ty B mượn 1 chiếc Canon R8 trong 7 ngày.';
  const turn=await intake({prompt},{generate:async()=>JSON.stringify({type:'device_handover',
    answers:{'items.0.name':'Canon R8','items.0.quantity':'1'}})});
  assert.equal(turn.answers.handover_intent,'temporary_loan');
  assert.equal(turn.field,'loan_start');
  assert.match(turn.question,/7 ngày/);
  const next=await intake({answers:turn.answers,field:turn.field,answer:'khi nhận máy'});
  assert.equal(next.answers.loan_duration,'7 ngày');
  assert.equal(next.answers.loan_start,'khi nhận máy');
  assert.equal(next.answers['items.0.name'],'Canon R8');
  const facts=JSON.parse(readFileSync(new URL('../examples/handover.valid.json',import.meta.url)));
  const terms={loan_start:next.answers.loan_start,loan_duration:next.answers.loan_duration};
  assert.equal(buildHandoverDraft({...facts,...terms}).success,false);
  const loan={...facts,handover_intent:'temporary_loan'};
  assert.equal(buildHandoverDraft({...loan,loan_duration:'7 ngày'}).success,false);
  assert.ok(buildHandoverDraft({...loan,...terms}).draft.blocks.some(b=>b.text?.includes('7 ngày kể từ khi nhận máy')));
  const changed=await intake({answers:next.answers,field:'handover_intent',answer:'ownership_transfer'});
  assert.equal(changed.answers.loan_duration,undefined);
  assert.equal(changed.answers.loan_start,undefined);
});

const field = 'delivering_party.organization';
const answers = { 'items.0.name': 'Laptop', 'items.0.serial': 'PRIVATE-DEMO' };
const message = 'Bên giao là Công ty Mẫu, người giao Minh A, Trưởng phòng IT, bàn giao ngày mai.';
const additions = { [field]: 'Công ty Mẫu', 'delivering_party.name': 'Minh A', 'delivering_party.role': 'Trưởng phòng IT' };
const fake = values => ({ generate: async () => JSON.stringify({ answers: values }) });

test('a reporting deadline is not a loan term, even when the provider mislabels a quote', async () => {
  const message = 'Bên nhận phải báo hỏng trong 2 ngày kể từ khi phát hiện lỗi.';
  const previous = { ...answers, handover_intent:'temporary_loan' };
  const quoted = { responsibilities:message, loan_duration:'2 ngày', loan_start:'khi phát hiện lỗi' };
  for (const values of [{responsibilities:message}, quoted]) {
    const turn = await intake({answers:previous, field:'responsibilities', message}, fake(values));
    assert.equal(turn.answers.responsibilities, message);
    assert.equal(turn.answers.loan_duration, undefined);
    assert.equal(turn.answers.loan_start, undefined);
  }
  const prompt = 'Lập biên bản cho Công ty B mượn máy. ' + message;
  const first = await intake({prompt}, {generate:async()=>JSON.stringify({type:'device_handover',answers:quoted})});
  assert.equal(first.answers.loan_duration, undefined);
  assert.equal(first.answers.loan_start, undefined);
  const waiting = await intake({answers:{...previous,loan_duration:'7 ngày'},field:'loan_start',message},fake(quoted));
  assert.equal(waiting.field,'loan_start');
  assert.equal(waiting.answers.loan_start,undefined);
  assert.equal(waiting.answers.loan_duration,'7 ngày');
  const mixed = await intake({answers:previous,field:'responsibilities',
    message:'Thời hạn mượn là 7 ngày. '+message},fake(quoted));
  assert.equal(mixed.answers.loan_duration,'7 ngày');
  assert.equal(mixed.field,'loan_start');
  const borrower = message.replace('Bên nhận','Bên mượn');
  const response = await intake({answers:previous,field:'responsibilities',message:borrower},
    fake({responsibilities:borrower}));
  assert.equal(response.answers.loan_duration,undefined);
  const conflicting = await intake({answers:previous,field:'responsibilities',
    message:'Thời hạn mượn là 3 ngày. Thời hạn mượn là 7 ngày.'},fake({}));
  assert.equal(conflicting.field,'loan_duration');
  assert.equal(conflicting.answers.loan_duration,undefined);
});

test('selling other equipment as a purpose does not transfer the laptop', async () => {
  const prompt = 'Bàn giao cho nhân viên An một chiếc laptop để bán máy in.';
  const turn = await intake({prompt});
  assert.equal(turn.answers.purpose,'bán máy in');
  assert.equal(turn.answers.handover_intent,undefined);
  const next = await intake({answers,field:'purpose',message:'Bán máy in'},fake({purpose:'Bán máy in'}));
  assert.equal(next.answers.handover_intent,undefined);
});

test('changing intent requires a new purpose before confirmation', async () => {
  const previous = {...answers,handover_intent:'temporary_loan',purpose:'Mượn máy và hoàn trả sau 7 ngày.'};
  const change = await intake({answers:previous, field:'handover_intent',answer:'ownership_transfer'});
  assert.equal(change.answers.purpose,undefined);
  assert.equal(change.answers['items.0.name'],'Laptop');
  const unchanged = await intake({answers:previous,field:'handover_intent',answer:'temporary_loan'});
  assert.equal(unchanged.answers.purpose,previous.purpose);
});

test('invalid loan durations cannot reach a draft or prompt for the start first',async()=>{
  const facts = JSON.parse(readFileSync(new URL('../examples/handover.valid.json',import.meta.url)));
  const handover_intent = 'temporary_loan';
  for (const loan_duration of ['0 ngày','-7 ngày','−3 tuần','00 giờ']) {
    const result = buildHandoverDraft({...facts,handover_intent,loan_duration,loan_start:'khi nhận máy'});
    assert.equal(result.success,false);
    assert.deepEqual(result.errors[0].path,['loan_duration']);
    const turn = await intake({answers:{handover_intent}, field:'loan_duration',answer:loan_duration});
    assert.equal(turn.field,'loan_duration');
    const first = await intake({prompt:'Soạn biên bản cho Công ty B mượn 1 chiếc Canon R8 trong '+loan_duration+'.'});
    assert.equal(first.field,'loan_duration');
    const fixed = await intake({answers:first.answers,field:first.field,message:'7 ngày'});
    assert.equal(fixed.field,'loan_start');
    assert.equal(fixed.answers.loan_duration,'7 ngày');
  }
});

test('ask about missing or inconsistent copies and keep the confirmed time',async()=>{
  const first=await intake({answers:{handover_time:'09:30'},field:'copies',answer:'3'});
  assert.equal(first.field,'copies_delivering');
  const second=await intake({answers:first.answers,field:first.field,answer:'1'});
  assert.equal(second.field,'copies_receiving');
  const mismatch=await intake({answers:second.answers,field:second.field,answer:'1'});
  assert.match(mismatch.question,/3.*1.*1/);
  const ok=await intake({answers:mismatch.answers,field:'copies_receiving',answer:'2'});
  assert.equal(ok.answers.handover_time,'09:30');
  assert.equal(ok.field,'delivering_party.organization');
});

test('replace invalid answers; equivalent facts neither overwrite original spelling nor conflict',async()=>{
  for (const [key,old,value,want] of [
    ['handover_date','2027-02-30','2027-02-28','2027-02-28'],
    ['items.0.quantity','0','2','2'],['items.0.quantity','1','một','1'],
    ['receiving_party.name','Hà','Hà'.normalize('NFD'),'Hà']
  ]) {
    const turn = await intake({answers:{...answers,[key]:old},field:key,message:value},fake({[key]:value}));
    assert.equal(turn.status,'needs_input');
    assert.equal(turn.answers[key],want);
  }
});

test('a bad new date never replaces an existing valid date',async()=>{
  const field='handover_date';
  const turn=await intake({answers:{[field]:'2027-02-28'},field,message:'2027-02-30'},fake({[field]:'2027-02-30'}));
  assert.equal(turn.status,'needs_input');
  assert.equal(turn.answers[field],'2027-02-28');
  assert.equal(turn.field,field);
});

test('explicit intent change requires confirmation and a fresh responsibility statement',async()=>{
  const field='handover_intent';
  const previous={...answers,[field]:'temporary_loan',responsibilities:'Trả máy sau 7 ngày.'};
  const turn=await intake({answers:previous,field,message:'À thực ra tôi bán luôn máy này cho họ.'});
  assert.equal(turn.status,'needs_clarification');
  assert.equal(turn.proposed[field],'ownership_transfer');
  assert.deepEqual(turn.answers,previous);
  const accepted=await intake({answers:turn.answers,field,answer:turn.proposed[field]});
  assert.equal(accepted.answers.responsibilities,undefined);
  assert.equal(accepted.answers['items.0.serial'],'PRIVATE-DEMO');
  const negated=await intake({answers:previous,field,message:'Không bán máy.'});
  assert.equal(negated.proposed,undefined);
  const purpose=await intake({answers:previous,field:'purpose',message:'để bán hàng'});
  assert.equal(purpose.proposed,undefined);
});

test('offline loan clarifies missing start and keeps a stated one',async()=>{
  const prompt = 'Soạn biên bản cho Công ty B mượn 1 chiếc Canon R8 trong 7 ngày';
  const turn = await intake({prompt});
  assert.equal(turn.field,'loan_start');
  assert.equal(turn.answers['items.0.name'],'Canon R8');
  assert.equal(turn.answers['receiving_party.organization'],'Công ty B');
  const next = await intake({prompt:prompt+' kể từ ngày giao máy.'});
  assert.equal(next.answers.loan_start,'ngày giao máy');
  assert.notEqual(next.field,'loan_start');
  const updated = await intake({answers:turn.answers,field:turn.field,message:'khi nhận máy'});
  assert.equal(updated.answers.loan_start,'khi nhận máy');
});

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
  const offline=await intake(body);
  assert.equal(offline.answers['delivering_party.name'],'Minh A');
  assert.equal(offline.answers.handover_date,undefined);
  assert.equal((await intake({...body,message:'Như đã nói ở trên'})).status,'provider_required');
  assert.equal((await intake({ ...body, field: 'items.1.serial' })).status, 'invalid_input');
  for (const provider of [fake({ place: 'Hà Nội' }), fake({ 'items.0.serial': 'Minh A' }),
    { generate: async () => '{"answers":{},"answers":{}}' }]) {
    await assert.rejects(intake(body, provider), { code: 'invalid_response' });
  }
});
