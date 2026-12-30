import test from 'node:test';
import assert from 'node:assert/strict';
import {intake} from '../src/ai/intake.ts';
import {continueConversation} from '../src/ai/document-conversation.ts';

const rent='Tôi cần hợp đồng thuê nhà 12 tháng, tiền thuê 5 triệu, đặt cọc 2 tháng.';
const meeting='Thông báo họp nhóm lúc 9 giờ ngày 12/01/2027 tại phòng A.';
const say=(state,message)=>intake({context:state.context,message});

test('an action by the same speaker is not a replacement name, even under a repeated label',async()=>{
  const prompt='Tôi là Hải Vân. Nhắn cô Trà về tập bản thảo.';
  const key='người gửi';
  const first=await intake({prompt},{generate:async()=>JSON.stringify({type:'document',title:'Lời nhắn',
    quotes:[],facts:[{key,quote:'Hải Vân'}]})});
  const reply=quote=>intake({context:first.context,message:quote+'.'},
    {generate:async()=>JSON.stringify({type:'update',facts:[{key,quote}]})});
  const role='Tôi là người tới lấy bản thảo';
  const state=await reply(role);
  assert.equal(state.next,'confirm');
  assert.equal(state.details[key],'Hải Vân');
  const confirmed=await continueConversation({context:state.context,confirm:true});
  assert.deepEqual(confirmed.messages,[prompt,role+'.']);
  for(const other of ['Bảo An','Tôi là người đại diện của Bảo An','Em là người lấy bản thảo'])
    assert.equal((await reply(other)).next,'choose');
});

test('provider title and quotes do not erase the rest of a long message on follow-up',async()=>{
  const prompt=meeting+' Nội dung: '+Array.from({length:70},(_,i)=>'Nhiệm vụ '+i).join(', ')+'. Không nêu tên chủ trì.';
  let calls=0;
  const provider={generate:async()=>{
    calls++;
    if(calls===2)return JSON.stringify({type:'update',facts:[{key:'Khách mời',quote:'nhóm thiết kế'}]});
    return JSON.stringify({type:'document',title:'Thông báo cuộc họp',quotes:['9 giờ']});
  }};
  const first=await intake({prompt},provider);
  const next=await intake({context:first.context,message:'Mời thêm nhóm thiết kế.'},provider);
  assert.equal(calls,2);
  assert.equal(next.details['Khách mời'],'nhóm thiết kế');
  assert.equal(next.next,'confirm');
  assert.equal(next.context.turns[0],prompt);
  assert.equal(next.details.room,'phòng A');
});

test('explaining the addressee’s role does not ask the user to choose between two mentions of them',async()=>{
  const prompt='Nhắn cô Hoa hẹn lấy đàn.';
  const key='người nhận';
  const first=await intake({prompt},{generate:async()=>JSON.stringify({type:'document',title:'Lời nhắn',
    quotes:[],facts:[{key,quote:'cô Hoa'}]})});
  const reply=quote=>intake({context:first.context,message:quote+'.'},
    {generate:async()=>JSON.stringify({type:'update',facts:[{key,quote}]})});
  const state=await reply('Cô Hoa là người giao');
  assert.equal(state.next,'confirm');
  assert.equal(state.details[key],'cô Hoa');
  assert.equal((await reply('Cô Hoa Mai là người giao')).next,'choose');
});

test('validate dates and time, ignore notice periods and keep explicit negation',async()=>{
  const invalid=await intake({prompt:meeting.replace('12/01','31/02').replace('9 giờ','28:40')});
  assert.equal(invalid.next,'clarify');
  assert.equal(invalid.details.date,undefined);
  assert.equal(invalid.details.time,undefined);
  const fixed=await say(invalid,'Ngày 02/03/2027 lúc 10:15.');
  assert.equal(fixed.next,'confirm');
  const negative=await intake({prompt:meeting.replace('tại phòng A','không phải phòng A mà là phòng B')});
  assert.equal(negative.details.room,'phòng B');
  const notice=await intake({prompt:rent+' Cần báo trước một tháng.'});
  assert.equal(notice.next,'clarify');
  assert.equal((await intake({context:notice.context,confirm:true})).status,'invalid_input');
  const review=await intake({context:fixed.context,confirm:true});
  assert.equal(review.next,'confirmed');
  assert.equal(review.facts_digest,undefined);
  assert.equal((await say(review,'Thêm nhóm thiết kế.')).next,'confirm');
});

test('rent asks only the missing period; a grouped reply keeps both old and new evidence',async()=>{
  const first=await intake({prompt:rent});
  assert.match(first.question,/kỳ|tháng hay/);
  const next=await say(first,'Mỗi tháng. Người thuê là An, nhận nhà ngày 05/02/2027.');
  assert.equal(next.next,'confirm');
  assert.equal(next.question,undefined);
  assert.deepEqual(next.context.turns,[rent,'Mỗi tháng. Người thuê là An, nhận nhà ngày 05/02/2027.']);
  assert.equal(next.details.period,'Mỗi tháng');
  assert.equal(next.details.deposit,'đặt cọc 2 tháng');
  assert.equal(next.details.price,'5 triệu');
  assert.equal(next.details.duration,'12 tháng');
  assert.equal(next.facts_digest,undefined);
  assert.equal((await intake({prompt:rent.replace('5 triệu','5 triệu/tháng')})).next,'confirm');
});

test('meeting changes preserve the other facts and require a choice, including after a prior choice',async()=>{
  const first=await intake({prompt:meeting});
  assert.equal(first.next,'confirm');
  const edit=await say(first,'Đổi sang phòng B. Không ghi tên người chủ trì.');
  assert.deepEqual(edit.options,['phòng A','phòng B']);
  assert.equal(edit.next,'choose');
  assert.equal((await intake({context:edit.context,pick:'phòng Z'})).status,'invalid_input');
  const fixed=await intake({context:edit.context,pick:'phòng B'});
  assert.equal(fixed.next,'confirm');
  assert.deepEqual(fixed.details,{time:'9 giờ',date:'12/01/2027',room:'phòng B'});
  assert.match(fixed.context.turns[1],/Không ghi/);
  assert.equal(first.details.room,'phòng A');
  const correction=await say(fixed,'Thực ra ở phòng C');
  assert.deepEqual(correction.options,['phòng B','phòng C']);
  assert.equal((await say(fixed,'Không họp tại phòng B nữa.')).next,'clarify');
});

test('a new purpose does not transfer facts or send the prior transcript to a provider',async()=>{
  const first=await intake({prompt:meeting});
  const change=await intake({context:first.context,message:rent},{generate:async()=>assert.fail('private context')});
  assert.equal(change.status,'new_request');
  assert.equal(change.request,rent);
  assert.doesNotMatch(JSON.stringify(change),/phòng A/);
  const prompt='Thông báo họp nhóm tại phòng A hoặc phòng B lúc 14 giờ ngày 02/03/2027.';
  assert.equal((await intake({prompt})).next,'choose');
  assert.equal((await intake({context:{...first.context,approved:true},message:'Xong'})).status,'invalid_input');
  assert.equal((await say(first,'a'.repeat(8000))).status,'invalid_input');
});
