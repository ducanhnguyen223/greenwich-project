import test from 'node:test';
import assert from 'node:assert/strict';
import { intake } from '../src/ai/intake.ts';

const prompt='Soạn biên bản bàn giao số 34/BB-M tại Phòng A ngày 2027-01-05. '+
  'Trường Mẫu Mây cấp cho nhân viên Lê Mẫu Hà một chiếc Orion E17 để dạy học. Hình thức cấp phát nội bộ. '+
  'Người giao Trần Mẫu Bình, trưởng phòng, thuộc Trường Mẫu Mây. Người nhận thuộc Trường Mẫu Mây. '+
  'Mã tài sản TB-99, sê-ri E42, tình trạng mới. Trách nhiệm: Giữ máy tại phòng học.';
const field='delivering_party.organization';
const answers={'items.0.name':'Orion E17'};
const device={'items.0.asset_id':'TB-99','items.0.serial':'E42','items.0.condition':'mới'};
const fake=values=>({generate:async()=>JSON.stringify({answers:values})});

test('Vietnamese dates in prose are normalized after grounding and checked as calendar dates',async()=>{
  const valid=await intake({prompt:prompt.replace('2027-01-05','5/1/2027')});
  assert.equal(valid.facts?.handover_date,'2027-01-05');
  const invalid=await intake({answers:{...answers,handover_date:'2027-02-14'},field:'handover_date',
    message:'Đổi thành 31/2/2027'},fake({handover_date:'31/2/2027'}));
  assert.equal(invalid.answers.handover_date,'2027-02-14');
  const contract=await intake({prompt:'Hợp đồng dịch vụ phần mềm. Ngày hiệu lực: 18/4/2027.'});
  assert.equal(contract.answers.effective_date,'2027-04-18');
});

test('start from a sparse request and never turn instructions into a recipient',async()=>{
  const t=await intake({prompt:'Soạn giúp tôi biên bản bàn giao thiết bị.'});
  assert.equal(t.status,'needs_input');
  assert.deepEqual(t.answers,{});
  const message='Người nhận phải giữ máy. Người giao sẽ kiểm tra sau.';
  const next=await intake({answers,field,message});
  assert.deepEqual(next.answers,answers);
});

test('a multi-fact reply to a quantity question keeps the rest of the row',async()=>{
  const facts={'items.0.quantity':'2','items.0.condition':'mới'};
  const t=await intake({answers,field:'items.0.quantity',message:'2 chiếc, tình trạng mới.'},fake(facts));
  assert.deepEqual(t.answers,{...answers,...facts});
  const two={...answers,'items.1.name':'Máy B'};
  const other=await intake({answers:two,field:'items.0.serial',message:'Máy B serial ZZ.'},fake({'items.1.serial':'ZZ'}));
  assert.equal(other.answers['items.1.serial'],'ZZ');
  assert.equal(other.answers['items.0.serial'],undefined);
});

test('preserve a role explicitly attached to the extracted recipient',async()=>{
  const provider={generate:async()=>JSON.stringify({type:'device_handover',answers:{'receiving_party.name':'Mẫu Vân'}})};
  const t=await intake({prompt:'Cấp phát nội bộ cho nhân viên Mẫu Vân một máy ảnh.'},provider);
  assert.equal(t.answers['receiving_party.role'],'nhân viên');
  const other=await intake({prompt:'Nhân viên Mẫu An giao máy cho Mẫu Vân.'},provider);
  assert.equal(other.answers['receiving_party.role'],undefined);
});

test('complete prose goes straight to confirmation without defaulting any party or item',async()=>{
  const t=await intake({prompt});
  assert.equal(t.status,'confirm_facts');
  assert.deepEqual(t.facts.delivering_party,{organization:'Trường Mẫu Mây',name:'Trần Mẫu Bình',role:'trưởng phòng'});
  assert.equal(t.facts.receiving_party.name,'Lê Mẫu Hà');
  assert.equal(t.facts.place,'Phòng A');
  assert.equal(t.facts.items[0].serial,'E42');
  assert.equal(t.facts.responsibilities,'Giữ máy tại phòng học');
  assert.notEqual((await intake({prompt:prompt+' Người giao: Mẫu Khác.'})).status,'confirm_facts');
});

test('a message can span thousands of characters but a single fact cannot',async()=>{
  const prefix='Ghi chú. '.repeat(530);
  const t=await intake({prompt:prefix+prompt});
  assert.equal(t.status,'confirm_facts');
  assert.equal((await intake({field,answers,answer:prefix})).status,'invalid_input');
  assert.equal((await intake({field,answers,message:'x'.repeat(8001)})).status,'invalid_input');
  assert.equal((await intake({prompt:'Soạn hợp đồng dịch vụ phần mềm. '+prefix})).status,'needs_input');
});

test('keep several facts per reply and ask for related missing details together',async()=>{
  const first=await intake({prompt:'Bàn giao 1 chiếc Orion E17 để dạy học.'});
  assert.match(first.question,/chức vụ/);
  const message='Trường Mẫu Mây, người giao là Trần Mẫu Bình, chức vụ trưởng phòng.';
  const t=await intake({field,answers:first.answers,message});
  assert.equal(t.answers[field],'Trường Mẫu Mây');
  assert.equal(t.answers['delivering_party.name'],'Trần Mẫu Bình');
  assert.equal(t.answers['delivering_party.role'],'trưởng phòng');
  assert.equal(t.field,'receiving_party.name');
  const next=await intake({answers:t.answers,field:t.field,message:'Bên nhận cùng đơn vị với bên giao. Người nhận: An.'});
  assert.equal(next.answers['receiving_party.organization'],'Trường Mẫu Mây');
  assert.equal(next.answers['receiving_party.name'],'An');
});

test('one item accepts several explicitly linked details; no cross-row guesses',async()=>{
  const message='Máy Orion E17 mã TB-99, sê-ri E42, tình trạng mới.';
  for(const provider of [undefined,fake(device)]) {
    const result=await intake({answers,field,message},provider);
    assert.deepEqual(result.answers,{...answers,...device});
  }
  const two={...answers,'items.1.name':'Máy B'};
  const labelled=await intake({answers,field,message:'Mã tài sản TB-99, sê-ri E42, tình trạng mới.'},fake(device));
  assert.deepEqual(labelled.answers,{...answers,...device});
  await assert.rejects(intake({answers:two,field,message:'Sê-ri E42'},fake({'items.0.serial':'E42'})),{code:'invalid_response'});
  await assert.rejects(intake({answers,field,message},fake({'items.0.serial':'E4'})),{code:'invalid_response'});
});

test('software contract reply must not become one long company name',async()=>{
  const first=await intake({prompt:'Soạn hợp đồng dịch vụ phần mềm, phí 90 triệu đồng.'});
  const t=await intake({document_type:first.document_type,field:first.field,answers:first.answers,
    message:'Bên cung cấp: Công ty Mẫu Mây. Bên thuê: Công ty Mẫu Sen.'});
  assert.equal(t.answers['provider.legal_name'],'Công ty Mẫu Mây');
  assert.equal(t.answers['customer.legal_name'],'Công ty Mẫu Sen');
  assert.equal(t.answers['fee.amount'],'90000000');
});
