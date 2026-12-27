import test from 'node:test';
import assert from 'node:assert/strict';
import { intake } from '../src/ai/intake.ts';
import { buildHandoverDraft } from '../src/handover-draft.ts';

const prompt='Soạn biên bản bàn giao số 34/BB-M tại Phòng A ngày 2027-01-05. '+
  'Trường Mẫu Mây cấp cho nhân viên Lê Mẫu Hà một chiếc Orion E17 để dạy học. Hình thức cấp phát nội bộ. '+
  'Người giao Trần Mẫu Bình, trưởng phòng, thuộc Trường Mẫu Mây. Người nhận thuộc Trường Mẫu Mây. '+
  'Mã tài sản TB-99, sê-ri E42, tình trạng mới. Trách nhiệm: Giữ máy tại phòng học.';
const field='delivering_party.organization';
const answers={'items.0.name':'Orion E17'};
const device={'items.0.asset_id':'TB-99','items.0.serial':'E42','items.0.condition':'mới'};
const fake=values=>({generate:async()=>JSON.stringify({answers:values})});

test('an explicit device overrides focus; serials must belong to their own clause',async()=>{
  const answers={'items.0.name':'Orion V2','items.1.name':'Echo V5','items.1.asset_id':'E-5'};
  const field='items.0.serial';
  const pair={'items.0.serial':'TX14','items.1.serial':'QA55'};
  for (const message of ['Máy thứ hai, serial QA55.','Thiết bị 2: serial QA55.','E-5, serial QA55.','Serial QA55 của máy thứ hai.']) {
    for (const provider of [undefined,fake({'items.1.serial':'QA55'})]) {
      const result=await intake({answers,field,message},provider);
      assert.deepEqual(result.answers,{...answers,'items.1.serial':'QA55'});
    }
  }
  const message='Orion V2 serial TX14, Echo V5 serial QA55.';
  for (const provider of [undefined,fake(pair)]) {
    const t=await intake({answers,field,message},provider);
    assert.deepEqual(t.answers,{...answers,...pair});
  }
  await assert.rejects(intake({answers,field,message},fake({'items.0.serial':'QA55'})),{code:'invalid_response'});
  for (const message of ['Máy thứ ba, serial QA55.','Máy thứ hai Orion V2 serial QA55.','Máy thứ hai hoặc thứ nhất, serial QA55.']) {
    const t=await intake({answers,field,message});
    assert.deepEqual(t.answers,answers);
    assert.match(t.question,/thiết bị/u);
  }
});

const twins={'items.0.name':'Echo X','items.0.asset_id':'E-1','items.1.name':'Echo X2','items.1.asset_id':'E-2'};
const localOnly={generate:async()=>assert.fail('unambiguous labelled facts need no model call')};

test('device descriptions bind the reference before or after the value, never the focused row',async()=>{
  for(const [message,column,value] of [
    ['Tình trạng mới của máy thứ hai.','condition','mới'],
    ['Tình trạng máy thứ hai còn mới.','condition','còn mới'],
    ['Máy thứ hai có phụ kiện là sạc và cáp.','accessories','sạc và cáp'],
    ['Phụ kiện của máy thứ hai: sạc.','accessories','sạc'],
    ['Ngoại quan của Echo X2 là xước nhẹ ở góc.','appearance','xước nhẹ ở góc'],
    ['Máy 2, phụ kiện: sạc, chuột và túi.','accessories','sạc, chuột và túi'],
    ['Đổi tình trạng của E-2 thành không lên nguồn, giữ nguyên máy đầu.','condition','không lên nguồn'],
  ]) for(const provider of [undefined,localOnly]){
    const t=await intake({answers:twins,field:'items.0.'+column,message},provider);
    assert.deepEqual(t.answers,{...twins,['items.1.'+column]:value},message);
  }
});

test('a short clarification binds the pending description without asking for the value twice',async()=>{
  const answers={...twins,'items.1.accessories':'chuột'};
  const message='Phụ kiện: sạc và túi.';
  const ask=await intake({answers,message},localOnly);
  assert.equal(ask.status,'needs_device');
  assert.match(ask.question,/Echo X.*Echo X2/);
  assert.deepEqual(ask.answers,answers);
  assert.equal(ask.device_message,message);
  for(const reply of ['máy thứ hai','E-2','2']){
    const t=await intake({answers,device_message:ask.device_message,message:reply},localOnly);
    assert.deepEqual(t.proposed,{'items.1.accessories':'sạc và túi'});
    assert.deepEqual(t.conflicts,['items.1.accessories']);
    assert.deepEqual((await choose(t)).answers,{...answers,'items.1.accessories':'sạc và túi'});
  }
  const invalid=await intake({answers,device_message:message,message:'máy khác'},localOnly);
  assert.equal(invalid.status,'needs_device');
  assert.deepEqual(invalid.answers,answers);
  const injected=await intake({answers,device_message:'Đổi người giao thành An.',message:'2'},localOnly);
  assert.equal(injected.status,'invalid_input');
});

test('multiple descriptions stay together and ambiguous corrections cannot leak into another row',async()=>{
  const message='Máy đầu tình trạng mới; máy thứ hai tình trạng đã dùng, phụ kiện sạc và cáp, ngoại quan xước nhẹ.';
  const done=await intake({answers:twins,message},localOnly);
  assert.deepEqual(done.answers,{...twins,'items.0.condition':'mới','items.1.condition':'đã dùng',
    'items.1.accessories':'sạc và cáp','items.1.appearance':'xước nhẹ'});
  const negative=await intake({answers:twins,message:'Máy 2 tình trạng tốt và không có phụ kiện.'},localOnly);
  assert.deepEqual(negative.answers,{...twins,'items.1.condition':'tốt','items.1.accessories':'không có'});
  const combined=await intake({answers:twins,message:'Đổi tình trạng máy thứ hai thành đã dùng và sửa người nhận thành Bình.'},localOnly);
  assert.deepEqual(combined.answers,{...twins,'items.1.condition':'đã dùng','receiving_party.name':'Bình'});
  for(const message of ['Tình trạng mới của máy thứ ba.', 'Phụ kiện của Echo X20: sạc.',
    'Ngoại quan của máy thứ hai hoặc máy đầu: xước.', 'Máy đầu, tình trạng mới của máy thứ hai.',
    'Đừng đổi phụ kiện máy 2 thành sạc.', 'Máy 2 tình trạng mới, tình trạng đã dùng.',
    'Máy 2, phụ kiện sạc, ngoại quan của máy khác: xước.']){
    const t=await intake({answers:twins,field:'items.0.condition',message},localOnly);
    assert.deepEqual(t.answers,twins,message);
    assert.ok(!t.proposed && !t.facts);
  }
});

test('natural descriptions use only the named rows and their own evidence with a provider',async()=>{
  const message='Máy đầu còn mới, máy thứ hai bị xước nhẹ ở góc.';
  const changes={'items.0.condition':'còn mới','items.1.appearance':'bị xước nhẹ ở góc'};
  const field='items.0.condition';
  const result=await intake({answers:twins,message,field},fake(changes));
  assert.deepEqual(result.answers,{...twins,...changes});
  await assert.rejects(intake({answers:twins,message,field},fake({'items.0.appearance':'bị xước nhẹ ở góc'})),{code:'invalid_response'});
  const second='Máy thứ hai còn hoạt động tốt, đi kèm sạc và túi.';
  const detail={'items.1.condition':'còn hoạt động tốt','items.1.accessories':'sạc và túi'};
  const t=await intake({answers:twins,message:second,field},fake({}));
  assert.deepEqual(t.answers,{...twins,...detail});
  const update='Máy thứ hai bị mất phím cách.';
  const scoped=await intake({answers:twins,message:update},{
    generate:async({input})=>{
      assert.deepEqual(JSON.parse(input).rows,{'items.1.':update.slice(0,-1)});
      assert.ok(!input.includes('EC01'));
      return JSON.stringify({answers:{'items.1.appearance':'bị mất phím cách'}});
    }
  });
  assert.equal(scoped.answers['items.1.appearance'],'bị mất phím cách');
  const tooLong=await intake({answers:twins,message:'Máy 2, mã tài sản E-2, phụ kiện '+ 'a'.repeat(2001)});
  assert.equal(tooLong.status,'invalid_input');
});

test('initial intake preserves the role before an organization and does not swap device descriptions',async()=>{
  const prompt='Cấp phát nội bộ cho nhân viên Mẫu Vân thuộc Trường Mẫu. Một chiếc Echo X tình trạng cũ, phụ kiện sạc và một chiếc Echo X2 tình trạng mới, ngoại quan xước.';
  const provider={generate:async()=>JSON.stringify({type:'multiple_items',answers:{
    'receiving_party.name':'Mẫu Vân','receiving_party.organization':'Trường Mẫu',
    'items.0.name':'Echo X','items.1.name':'Echo X2','items.0.condition':'mới','items.1.condition':'cũ',
    'items.1.accessories':'sạc','items.0.appearance':'xước'
  }})};
  const t=await intake({prompt},provider);
  assert.equal(t.answers['receiving_party.role'],'nhân viên');
  assert.notEqual(t.answers['items.0.condition'],'mới');
  assert.notEqual(t.answers['items.1.condition'],'cũ');
  assert.equal(t.answers['items.0.appearance'],undefined);
  assert.equal(t.answers['items.1.accessories'],undefined);
});

test('an unknown device cannot borrow the focused row or match a shorter name or ID',async()=>{
  const answers={'items.0.name':'Orion','items.1.name':'Echo X','items.1.asset_id':'TB-2'};
  for(const message of ['Serial QA55 của máy khác.', 'Serial QA55 của Echo X2.',
    'Serial QA55 của TB-20.', 'Serial QA55 của máy thứ tư.', 'Serial QA55 của Echo X hoặc Orion.',
    'Echo X2, serial QA55.', 'Máy thứ nhất, Echo X2, serial QA55.', 'Máy 1 serial QA55 của máy thứ hai.',
    'Máy 2, serial QA55 của máy đầu.', 'Serial QA55 của máy thứ hai và máy đầu.',
    'Serial QA55 của máy thứ hai, serial B của máy khác.']){
    for(const provider of [undefined,fake({'items.0.serial':'QA55'})]){
      const t=await intake({answers,field:'items.0.serial',message},provider);
      assert.deepEqual(t.answers,answers,message);
      assert.match(t.question,/thiết bị/u);
      assert.equal(t.proposed,undefined);
    }
  }
  const same={...answers,'items.0.name':'Echo X'};
  const ambiguous=await intake({answers:same,message:'Serial QA55 của Echo X.'});
  assert.deepEqual(ambiguous.answers,same);
  assert.notEqual(ambiguous.field,'items.0.name');
  const unbound=await intake({answers,message:'Serial QA55.'});
  assert.equal(unbound.status,'unchanged');
  assert.match(unbound.error,/thiết bị/);
  const collision=await intake({answers:{...answers,'items.0.asset_id':'Echo X'},message:'Serial QA55 của Echo X.'});
  assert.equal(collision.answers['items.0.serial'],undefined);
  assert.equal(collision.answers['items.1.serial'],undefined);
  const t=await intake({answers:same,message:'Serial QA55 của TB-2.'});
  assert.equal(t.answers['items.1.serial'],'QA55');
  const single={'items.0.name':'Echo X'};
  for(const message of ['Echo X2 serial QA55.', 'Máy in Echo Plus, serial QA55.', 'Máy 3, serial QA55.']){
    const result=await intake({answers:single,field:'items.0.serial',message});
    assert.deepEqual(result.answers,single,message);
  }
  const named=await intake({answers:single,message:'Máy Echo X serial QA55.'});
  assert.equal(named.answers['items.0.serial'],'QA55');
  const added=await intake({answers:named.answers,message:'Thêm một chiếc máy in Echo X2 serial Q2.'});
  assert.equal(added.answers['items.0.serial'],'QA55');
  assert.equal(added.answers['items.1.serial'],'Q2');
});

test('explicit device edits preserve protected rows and require a conflict choice',async()=>{
  const {answers}=await intake({prompt});
  const only=await intake({answers,message:'Đổi serial thành Q3.'});
  assert.deepEqual(only.proposed,{'items.0.serial':'Q3'});
  const outside=await intake({answers,message:'Máy 3, serial Q3.'});
  assert.equal(outside.proposed,undefined);
  const extra=await intake({answers,message:'Thêm một chiếc máy in Echo X.'});
  const done=await intake({answers:extra.answers,message:'Máy thứ hai, mã tài sản TB-2, serial Q1, tình trạng mới.'});
  const previous=done.answers;
  const never={generate:async()=>assert.fail('explicit edits stay local')};
  for(const message of ['Đổi serial của máy thứ hai thành QA55, giữ nguyên máy đầu.',
    'Đừng đổi serial máy đầu thành Q2, chỉ sửa số sê-ri của TB-2 thành QA55.',
    'Đổi serial máy in Echo X thành QA55.', 'Máy thứ hai, đổi serial thành QA55.']){
    const t=await intake({answers:previous,field:'items.0.serial',message},never);
    assert.deepEqual(t.proposed,{'items.1.serial':'QA55'},message);
    assert.deepEqual(t.conflicts,['items.1.serial']);
    assert.deepEqual((await choose(t,t.conflicts)).facts,done.facts);
    assert.deepEqual((await choose(t)).answers,{...previous,'items.1.serial':'QA55'});
  }
  for(const message of ['Đổi serial thành QA55.', 'Đổi serial máy thứ ba thành QA55.',
    'Giữ nguyên máy đầu, đổi serial máy thứ nhất thành QA55.', 'Đổi serial máy thứ hai.',
    'Đổi serial máy thứ hai thành QA55 hoặc QB66.', 'Đổi serial máy thứ hai thành QA55 và đổi serial máy khác thành Q5.']){
    const t=await intake({answers:previous,field:'items.0.serial',message},never);
    assert.deepEqual(t.answers,previous,message);
    assert.ok(!t.proposed && !t.facts);
  }
});

test('append a counted device without replacing the first device or the overall purpose',async()=>{
  const {answers}=await intake({prompt});
  const t=await intake({answers,message:'Thêm một chiếc máy in Echo W22 để in chứng từ.'});
  assert.equal(t.answers['items.1.name'],'máy in Echo W22');
  assert.equal(t.answers['items.0.name'],'Orion E17');
  assert.equal(t.answers.purpose,answers.purpose);
  assert.match(t.question,/dòng 2/);
  const done=await intake({field:t.field,answers:t.answers,message:'Máy thứ hai, mã tài sản MI2, serial Q1, tình trạng mới.'});
  assert.equal(done.status,'confirm_facts');
  assert.deepEqual(done.facts.items.map(i=>i.serial),['E42','Q1']);
  const request=await intake({answers:done.answers,message:'Bỏ máy thứ nhất.'});
  assert.equal(request.status,'confirm_removal');
  assert.deepEqual(request.answers,done.answers);
  const remove={answers:request.answers,remove:request.remove};
  assert.deepEqual((await intake({...remove,confirm:false})).facts,done.facts);
  assert.deepEqual((await intake({...remove,confirm:true})).facts.items,[done.facts.items[1]]);
});

function choose(t,keep=[]) {
  return intake({answers:t.answers,proposed:t.proposed,pending:t.pending,
    choices:Object.fromEntries(t.conflicts.map(k=>[k,keep.includes(k)?'keep':'change']))});
}

test('apply only affirmative corrections and separate writing instructions from facts',async()=>{
  const {answers}=await intake({prompt});
  const wrong=fake({'delivering_party.name':'Mai','receiving_party.name':'An'});
  const t=await intake({answers,message:'Đừng đổi người giao thành Mai, chỉ đổi người nhận thành An.'},wrong);
  assert.deepEqual(t.proposed,{'receiving_party.name':'An'});
  const next=await choose(t);
  assert.equal(next.facts.delivering_party.name,'Trần Mẫu Bình');
  assert.equal(next.facts.receiving_party.name,'An');
  for(const message of [
    'Đổi địa điểm thành Phòng C và viết lại phần mở đầu trang trọng hơn.',
    'Bạn viết lại phần mở đầu trang trọng hơn, giữ nguyên ngày và chuyển địa điểm sang Phòng C nhé.'
  ]){
    const r=await intake({answers:next.answers,message});
    assert.deepEqual(r.proposed,{place:'Phòng C'});
    assert.equal(r.revision_message,'Viết lại phần mở đầu trang trọng hơn');
    const resolved=await choose(r);
    assert.deepEqual(resolved.facts,{...next.facts,place:'Phòng C'});
  }
});

test('an explicit date correction cannot also answer the open loan-start question',async()=>{
  const loan={...answers,handover_intent:'temporary_loan',loan_duration:'3 tháng'};
  const t=await intake({answers:loan,field:'loan_start',message:'Ngày bàn giao thành 12/03/2027.'});
  assert.deepEqual(t.answers,{...loan,handover_date:'2027-03-12'});
  assert.equal(t.field,'loan_start');
});

test('a request to leave facts alone cannot be turned into changes or an obligation',async()=>{
  const {answers}=await intake({prompt});
  const never={generate:async()=>assert.fail('unnecessary model call')};
  for(const message of ['Không đổi địa điểm thành Phòng C.', 'Đừng đổi người nhận thành An.',
    'Tôi không cần sửa tên người nhận thành An.', 'Giữ nguyên địa điểm, đổi địa điểm thành Phòng C.', 'Đổi người giao thành An hoặc Bình.',
    'Đổi địa điểm thành Phòng C và bổ sung nghĩa vụ bồi thường.']){
    const result=await intake({answers,message},never);
    assert.deepEqual(result.answers,answers);
    assert.ok(!result.proposed && !result.facts && !result.revision_message);
  }
  const edit=await intake({answers,message:'Không đổi địa điểm, chỉ viết gọn hơn.'},never);
  assert.equal(edit.status,'revision_requested');
  assert.equal(edit.revision_message,'Rút gọn phần mở đầu');
  assert.equal(edit.facts,undefined);
});

test('an unfamiliar opening request can select a style but cannot overwrite facts',async()=>{
  const {answers}=await intake({prompt});
  const message='Câu mở đầu dài dòng quá, cô đọng lại giúp mình.';
  const classify=raw=>({generate:async({input})=>{
    assert.deepEqual(JSON.parse(input),{message});
    return raw;
  }});
  const edit=await intake({answers,message},classify('{"style":"short"}'));
  assert.equal(edit.revision_message,'Rút gọn phần mở đầu');
  assert.deepEqual(edit.answers,answers);
  const unclear=await intake({answers,message},classify('{"style":"unknown"}'));
  assert.equal(unclear.revision_message,undefined);
  assert.equal(unclear.facts,undefined);
  for(const raw of ['{"style":"short","style":"polite"}','{"style":"short","place":"Phòng B"}','{"style":"transfer"}'])
    await assert.rejects(intake({answers,message},classify(raw)),{code:'invalid_response'});
});

test('resolve a loan change once, retaining newly supplied terms through the formal draft',async()=>{
  const {answers}=await intake({prompt});
  const message='Đổi sang cho mượn trong 3 tháng kể từ ngày giao máy. Mục đích: quay phim. Trách nhiệm: Trả máy khi hết hạn.';
  const t=await intake({answers,field:'place',message});
  assert.equal(t.status,'needs_clarification');
  const result=await choose(t);
  assert.equal(result.status,'confirm_facts');
  assert.equal(result.facts.purpose,'quay phim');
  const blocks=buildHandoverDraft(result.facts,true).draft.blocks;
  assert.ok(blocks.some(b=>b.text?.includes('3 tháng kể từ ngày giao máy')));
  assert.ok(blocks.some(b=>b.text?.includes('Trả máy khi hết hạn')));
  assert.deepEqual((await choose(t,t.conflicts)).facts,(await intake({prompt})).facts);
  assert.equal((await intake({answers,proposed:t.proposed,choices:{}})).status,'invalid_input');
});

test('a mixed correction keeps the invalid date pending across unrelated answers',async()=>{
  const {answers}=await intake({prompt});
  const message='Sửa ngày bàn giao thành 31/2/2027 và địa điểm thành Phòng C.';
  for (const provider of [undefined,fake({place:'Phòng C',handover_date:'31/2/2027'})]) {
    const t=await intake({answers,field:'place',message},provider);
    assert.equal(t.status,'needs_clarification');
    const r=await choose(t);
    assert.equal(r.field,'handover_date');
    assert.equal(r.answers.place,'Phòng C');
    assert.equal(r.answers.handover_date,answers.handover_date);
    const later=await intake({answers:r.answers,pending:r.pending,field:r.field,message:'Người nhận: Lê Mẫu Hà.'});
    assert.equal(later.field,'handover_date');
    const fixed=await intake({answers:later.answers,pending:later.pending,field:later.field,message:'28/2/2027'});
    assert.equal((await choose(fixed)).facts.handover_date,'2027-02-28');
  }
});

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
