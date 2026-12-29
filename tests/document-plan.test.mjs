import test from 'node:test';
import assert from 'node:assert/strict';
import {intake} from '../src/ai/intake.ts';

test('an explicit day of leave resolves redundant date questions but not an open range',async()=>{
  const view=(prompt,missing=['ngày bắt đầu','ngày kết thúc nghỉ'])=>intake({prompt},{
    generate:async()=>JSON.stringify({type:'document',title:'Đơn xin nghỉ phép',quotes:[],
      plan:{outline:['Thời gian nghỉ'],optional:[],missing,sourceRequired:false}})
  });
  const prompt='Viết đơn gửi quản lý. Tôi xin nghỉ ngày 18/06/2027 vì việc gia đình.';
  const ready=await view(prompt);
  assert.equal(ready.next,'confirm');
  assert.equal(ready.details['ngày nghỉ'],'18/06/2027');
  assert.ok((await intake({context:ready.context,confirm:true})).request_digest);
  assert.equal((await view(prompt,['ngày bắt đầu và ngày kết thúc nghỉ'])).next,'confirm');
  const other=await view(prompt,['Ngày bắt đầu nghỉ','người nhận']);
  assert.deepEqual(other.plan.missing,['người nhận']);
  for(const request of ['Xin nghỉ từ ngày 17/06/2027.', 'Đơn viết ngày 17/06/2027, tôi muốn xin nghỉ.',
    'Tôi không nghỉ ngày 17/06/2027.', 'Xin nghỉ ngày 31/02/2027.']){
    assert.equal((await view(request)).next,'clarify',request);
  }
});

test('leave: ask for dates, not a reason or employer; a valid reply unlocks only fact confirmation',async()=>{
  const start=await intake({prompt:'Soạn đơn xin nghỉ phép gửi quản lý.'});
  assert.equal(start.next,'clarify');
  assert.deepEqual(start.plan.missing,['thời gian nghỉ']);
  assert.ok(start.plan.optional.includes('lý do'));
  assert.match(start.plan.outline.join(' '),/nghỉ/);
  assert.equal((await intake({context:start.context,confirm:true})).status,'invalid_input');
  const invalid=await intake({context:start.context,message:'31/02/2027'});
  assert.equal(invalid.next,'clarify');
  const done=await intake({context:invalid.context,message:'Ngày 03/03/2027.'});
  assert.equal(done.next,'confirm');
  assert.equal(done.plan.mode,'flexible');
  assert.deepEqual(done.plan.missing,[]);
  assert.ok(done.plan.draftBlocks.length);
  const confirmed=await intake({context:done.context,confirm:true});
  assert.deepEqual(confirmed.plan.draftBlocks,[]);
  assert.ok(confirmed.plan.exportBlocks.length);
  assert.equal(confirmed.plan.sourceRequired,false);
});

test('controlled lease stays outline-only, including when the model suggests an ordinary letter',async()=>{
  const prompt='Hợp đồng thuê nhà 6 tháng, tiền thuê 5 triệu mỗi tháng, cọc 1 tháng.';
  for(const provider of [undefined,{generate:async()=>JSON.stringify({type:'document',title:'Thư',quotes:[]})}]){
    const view=await intake({prompt},provider);
    assert.equal(view.plan.mode,'controlled');
    assert.equal(view.plan.sourceRequired,true);
    assert.match(view.plan.outline.join(' '),/thuê/);
    assert.ok(view.plan.draftBlocks.length);
    assert.ok(view.plan.exportBlocks.length);
    assert.doesNotMatch(JSON.stringify(view.plan),/5[ .]?000[ .]?000/);
  }
});

test('general notices differ from scheduled meetings; unresolved choices and placeholders block drafting',async()=>{
  const empty=await intake({prompt:'Viết thông báo.'});
  assert.equal(empty.next,'clarify');
  const more=await intake({context:empty.context,message:'Nhắc nhóm thiết kế nộp báo cáo ngày 05/01/2027.'});
  assert.equal(more.next,'confirm');
  const notice=await intake({prompt:'Thông báo công ty nghỉ lễ ngày 01/01/2027.'});
  assert.equal(notice.plan.mode,'flexible');
  assert.equal(notice.next,'confirm');
  assert.equal(notice.plan.sourceRequired,false);
  const meeting=await intake({prompt:'Thông báo họp nhóm vào ngày 02/02/2027.'});
  assert.deepEqual(meeting.plan.missing,['giờ họp']);
  const both=await intake({context:meeting.context,message:'Lúc 10 giờ, phòng A hoặc phòng B.'});
  assert.equal(both.next,'choose');
  assert.ok(both.plan.draftBlocks.length);
  const blank=await intake({prompt:'Thông báo nghỉ lễ ngày [ngày nghỉ].'});
  assert.equal(blank.next,'clarify');
  assert.match(blank.question,/sửa.*gốc/i);
  assert.ok(blank.plan.exportBlocks.length);
  const binding=await intake({prompt:'Thông báo áp dụng nghĩa vụ bồi thường theo điều khoản đã ký.'});
  assert.equal(binding.plan.mode,'controlled');
});
