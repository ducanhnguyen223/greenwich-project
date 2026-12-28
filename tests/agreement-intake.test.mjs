import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { intake } from '../src/ai/intake.ts';

const facts = JSON.parse(readFileSync(new URL('../examples/agreement.valid.json',import.meta.url)));
const document_type = 'software_services_agreement';
const prompt = 'Soạn hợp đồng dịch vụ phần mềm, phí 30 triệu đồng.';
const fake = answers => ({generate:async()=>JSON.stringify({answers})});

test('offline keeps labelled parties, dates and explicit VAT without inferring a rate',async()=>{
  const turn=await intake({prompt:'Hợp đồng dịch vụ phần mềm. Bên thuê: Mẫu Nam. Bên cung cấp: Mẫu Bắc. '+
    'Ngày hiệu lực: 2027-06-01. Ngày kết thúc: 2027-09-01. Phí 15 triệu đồng, chưa bao gồm thuế.'});
  assert.equal(turn.field,'provider.identifier');
  assert.deepEqual(turn.answers,{'provider.legal_name':'Mẫu Bắc','customer.legal_name':'Mẫu Nam',
    effective_date:'2027-06-01',end_date:'2027-09-01','fee.amount':'15000000','fee.currency':'VND','fee.vat_treatment':'excluded'});
  const uncertain=await intake({prompt:prompt+' Bên thuê: Mẫu A. Bên thuê: Mẫu B. Ngày hiệu lực: 2027-02-30. Có thể đã gồm VAT.'});
  assert.deepEqual(uncertain.answers,{'fee.amount':'30000000','fee.currency':'VND'});
  const dotted=await intake({prompt:prompt+' Bên thuê: Công ty Mẫu S.T.'});
  assert.equal(dotted.answers['customer.legal_name'],'Công ty Mẫu S.T');
});

test('route explicit requests, distinguish the fee from an advance and ask before changing it',async()=>{
  const first = await intake({prompt:prompt+' Ứng trước 10 triệu đồng.'});
  assert.equal(first.document_type,document_type);
  assert.equal(first.status,'needs_input');
  assert.equal(first.field,'provider.legal_name');
  assert.deepEqual(first.answers,{'fee.amount':'30000000','fee.currency':'VND'});
  const turn = await intake({document_type,answers:first.answers,field:first.field,message:'Phí 40 triệu đồng.'});
  assert.equal(turn.status,'needs_clarification');
  assert.equal(turn.field,'fee.amount');
  assert.deepEqual(turn.answers,first.answers);
  assert.equal(turn.proposed['fee.amount'],'40000000');
  const accepted = await intake({document_type,answers:turn.answers,field:turn.field,answer:'40 triệu'});
  assert.equal(accepted.answers['fee.amount'],'40000000');
  const other=await intake({prompt:'Soạn hợp đồng thuê nhà.'});
  assert.equal(other.title,'Hợp đồng thuê nhà');
  assert.equal(other.document_type,undefined);
});

test('reject invented, duplicated, mis-sized or out-of-range model fields',async()=>{
  for (const answers of [{'customer.legal_name':'Công ty bịa'}, {'fee.amount':'3'},
    {'milestones.30.title':'phí'}, {'fee.vat_treatment':'included'}]) {
    await assert.rejects(intake({prompt},fake(answers)),{code:'invalid_response'});
  }
  await assert.rejects(intake({prompt},{generate:async()=>'{"answers":{"scope":"phí","scope":"phí"}}'}),
    {code:'invalid_response'});
});

test('only the missing VAT treatment is requested; a change invalidates confirmation',async()=>{
  const answers = {};
  function flatten(obj,path='') {
    for (const [key,value] of Object.entries(obj)) {
      if (typeof value==='object') flatten(value,path+key+'.');
      else answers[path+key]=String(value);
    }
  }
  flatten(facts);
  delete answers['fee.vat_treatment'];
  const source = prompt+' '+Object.values(answers).join('; ');
  const first = await intake({prompt:source},fake(answers));
  assert.equal(first.field,'fee.vat_treatment');
  assert.match(first.question,/thuế/);
  const reply = {document_type,answers:first.answers,field:first.field,message:'Đã gồm thuế'};
  const complete = await intake(reply,{async generate({input}) {
    assert.deepEqual(JSON.parse(input),{field:first.field,message:reply.message});
    return JSON.stringify({answers:{[first.field]:reply.message}});
  }});
  assert.equal(complete.status,'confirm_facts');
  assert.deepEqual(complete.facts,facts);
  const edit = await intake({document_type,answers:complete.answers,field:'payment_schedule.1.amount',answer:'19 triệu'});
  assert.equal(edit.status,'needs_input');
  assert.equal(edit.errors[0].code,'payment_total');
  assert.equal(edit.facts_digest,undefined);
  const changed = await intake({document_type,answers:complete.answers,field:'scope',answer:'Bổ sung bộ lọc.'});
  assert.notEqual(changed.facts_digest,complete.facts_digest);
});

test('avoid routing ambiguous requests or silently truncating schedules',async()=>{
  assert.equal((await intake({prompt:prompt+' Hay biên bản bàn giao?'})).status,'unknown');
  const fee = await intake({prompt:prompt+' Phí 40 triệu đồng.'});
  assert.equal(fee.answers['fee.amount'],undefined);
  const bad = await intake({document_type,answers:{},field:'__proto__.value',answer:'x'});
  assert.equal(bad.status,'invalid_input');
  const next = await intake({document_type,answers:{'milestones.2.id':'M3'},field:'scope',answer:'Tạo ứng dụng'});
  assert.ok(next.errors.some(e=>e.path.join('.')==='milestones.1.id'));
});

test('never silently reverse explicitly labelled parties',async()=>{
  const prompt='Hợp đồng dịch vụ phần mềm. Bên cung cấp: Mẫu Sao. Bên thuê: Mẫu Mây.';
  const swapped = {'customer.legal_name':'Mẫu Sao','provider.legal_name':'Mẫu Mây'};
  await assert.rejects(intake({prompt},fake(swapped)),{code:'invalid_response'});
});
