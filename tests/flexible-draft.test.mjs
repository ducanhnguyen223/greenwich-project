import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../src/app.ts';

async function client(t,provider){
  const server=createApp({intakeProvider:provider}).listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  return async(body,path='intake')=>{
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    return {code:res.status,...await res.json()};
  };
}
const path='documents/drafts';
test('preserve a meeting verb shared with the title and reject a missing action',async t=>{
  const source='Họp nhóm Mùa Thu lúc 14 giờ ngày 12/05/2027.';
  let paragraphs=[source];
  const post=await client(t,{generate:async()=>JSON.stringify({paragraphs})});
  const context={title:'Thông báo họp',turns:['Thông báo '+source]};
  const {request_digest}=await post({context,confirm:true});
  assert.equal((await post({context,request_digest},path)).code,200);
  const request={title:'Thông báo',turns:['Thông báo: Nhóm Trúc gửi hồ sơ.']};
  paragraphs=['Nhóm Trúc hồ sơ.'];
  const next=await post({context:request,confirm:true});
  assert.equal((await post({context:request,request_digest:next.request_digest},path)).code,502);
});
test('reject actor swaps, moved negation, new duties and repeated claims even when all words occur in the input',async t=>{
  let paragraphs=[];
  const post=await client(t,{generate:async()=>JSON.stringify({paragraphs})});
  for(const [source,changed] of [
    ['Nhóm Lam gửi hồ sơ cho nhóm Sen.',['Nhóm Sen gửi hồ sơ cho nhóm Lam.']],
    ['Nhóm Lam không gửi hồ sơ. Nhóm Sen gửi báo cáo.',['Nhóm Lam gửi hồ sơ. Nhóm Sen không gửi báo cáo.']],
    ['Nhóm Lam phải gửi hồ sơ. Nhóm Sen nghỉ.',['Nhóm Lam gửi hồ sơ. Nhóm Sen phải nghỉ.']],
    ['Nhóm Mây nghỉ làm.',['Nhóm Mây nghỉ làm.','Xin thông báo nhóm Mây nghỉ làm.']],
    ['Nhóm Mây nghỉ làm.',['Nhóm Mây nghỉ làm. Nhóm Mây được nghỉ làm.']]
  ]){
    const context={title:'Thông báo',turns:['Thông báo: '+source]};
    const {request_digest}=await post({context,confirm:true});
    paragraphs=[source];
    assert.equal((await post({context,request_digest},path)).code,200);
    paragraphs=changed;
    assert.equal((await post({context,request_digest},path)).code,502,source);
  }
});
test('a general title cannot route a device record into flexible generation',async t=>{
  const post=await client(t);
  const context={title:'Thư',turns:['Lập biên bản bàn giao thiết bị cho nhóm Mẫu.']};
  const view=await post({context,confirm:true});
  assert.equal(view.plan.mode,'controlled');
  assert.equal(view.request_digest,undefined);
});
test('model cannot discard the subject or return a one-line echo as a letter',async t=>{
  const context={title:'Thư cảm ơn',turns:['Soạn thư cảm ơn gửi nhóm Trúc đã hỗ trợ triển lãm.']};
  let paragraphs=['Cảm ơn nhóm Trúc đã hỗ trợ triển lãm.'];
  const post=await client(t,{generate:async()=>JSON.stringify({paragraphs})});
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  assert.equal((await write()).code,502);
  paragraphs=['Kính gửi nhóm Trúc,','Xin cảm ơn.','Trân trọng.'];
  assert.equal((await write()).code,502);
  paragraphs[1]='Xin cảm ơn nhóm Trúc đã hỗ trợ triển lãm.';
  assert.equal((await write()).code,200);
});
test('apply a resolved meeting correction without copying superseded evidence to the draft',async t=>{
  const post=await client(t);
  const first=await post({prompt:'Thông báo họp nhóm lúc 9 giờ ngày 01/12/2027 tại phòng E.'});
  const choice=await post({context:first.context,message:'Đổi sang phòng F, mời thêm nhóm Lá.'});
  const fixed=await post({context:choice.context,pick:'phòng F'});
  const {context,request_digest}=await post({context:fixed.context,confirm:true});
  const res=await post({context,request_digest},path);
  assert.equal(res.status,'review_required');
  const body=res.draft.blocks.map(b=>b.text).join(' ');
  assert.match(body,/9 giờ.*01\/12\/2027.*phòng F.*nhóm Lá/);
  assert.doesNotMatch(body,/phòng E|Đổi sang/);
  assert.match(context.turns[0],/phòng E/);
});
const notice='Thông báo: Thư viện Mộc đóng cửa ngày 18/01/2027 để kiểm kê.';
test('draft only confirmed flexible content, never a contract or a stale snapshot',async t=>{
  const post=await client(t);
  for(const prompt of [notice,'Soạn thư cảm ơn: Cảm ơn nhóm Mây đã hỗ trợ triển lãm.',
      'Viết lời chúc: Chúc câu lạc bộ Sương một mùa giải thành công.']){
    const {context}=await post({prompt});
    assert.ok(context);
    assert.notEqual((await post({context},path)).code,200);
    const {request_digest}=await post({context,confirm:true});
    const res=await post({context,request_digest},path);
    assert.equal(res.status,'review_required');
    assert.equal(res.draft.generation_kind,'deterministic');
    assert.ok(res.draft.blocks.some(b=>b.text.includes(prompt.split(': ')[1])));
    assert.equal(res.review_id,undefined);
    context.turns.push('Gửi thêm cho nhóm An.');
    assert.notEqual((await post({context,request_digest},path)).code,200);
  }
  const {context}=await post({prompt:'Soạn hợp đồng thuê nhà.'});
  const confirmed=await post({context,confirm:true});
  assert.notEqual((await post({context,request_digest:confirmed.request_digest},path)).code,200);
});

test('model prose must preserve evidence, including negation, without new parties, money, duties or bases',async t=>{
  const prompt='Thông báo: Nhóm Lam không họp ngày 10/02/2027.';
  let raw='';
  const post=await client(t,{generate:async()=>raw});
  const context={title:'Thông báo',turns:[prompt]};
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  const body='Nhóm Lam không họp ngày 10/02/2027.';
  raw=JSON.stringify({paragraphs:[body]});
  assert.equal((await write()).draft.generation_kind,'ai');
  for(const sentence of ['Nhóm Lam họp ngày 10/02/2027.',body+' Có An.',body+' Phải có mặt.',
    body+' Phí 5 triệu.',body+' Theo Điều 2.',body+' [người gửi]',body.replace('10/02','12/02')]){
    raw=JSON.stringify({paragraphs:[sentence]});
    assert.equal((await write()).code,502,sentence);
  }
  raw='{"paragraphs":[],"paragraphs":["'+body+'"]}';
  assert.equal((await write()).code,502);
});
