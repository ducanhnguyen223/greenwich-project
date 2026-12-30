import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../src/app.ts';
import {ProviderError} from '../src/ai/provider.ts';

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
test('an editorial clarification with no new scalar facts changes the confirmed draft input',async t=>{
  const prompt='Nhắn chị An hẹn lấy tranh lúc 9 giờ sáng.';
  const message='Viết rõ tôi tới lấy tranh từ chị ấy.';
  const inputs=[];
  const post=await client(t,{generate:async({input})=>{
    inputs.push(JSON.parse(input));
    return JSON.stringify([
      {type:'document',title:'Lời nhắn',quotes:[],facts:[{key:'người nhận',quote:'chị An'},{key:'time',quote:'9 giờ sáng'}]},
      {type:'update',facts:[]},
      {paragraphs:['Chị An ơi, tôi tới lấy tranh từ chị lúc 9 giờ sáng.']},
      {equivalent:true,issues:[],evidence:[[0,1]]}
    ][inputs.length-1]);
  }});
  const first=await post({prompt});
  const old=await post({context:first.context,confirm:true});
  const next=await post({context:first.context,message});
  assert.equal(next.next,'confirm');
  assert.deepEqual(next.details,first.details);
  const {context}=next;
  assert.equal((await post({context,request_digest:old.request_digest},path)).code,422);
  const {request_digest}=await post({context,confirm:true});
  assert.equal((await post({context,request_digest},path)).status,'review_required');
  assert.deepEqual(inputs[2].messages,[prompt,message]);
  assert.deepEqual(inputs[3].sources,[prompt,message]);
});

test('a reviewer cannot replace a stated writer with the addressee, or force an introduction',async t=>{
  const context={title:'Lời nhắn',turns:['Tôi là Mai Hà. Nhắn cô An tôi sẽ gửi bản in.']};
  let line='Cô An ơi, tôi là An. Tôi sẽ gửi bản in.';
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs:[line]}),()=>true));
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  assert.deepEqual(await write(),{code:422,status:'semantic_mismatch',reason:'speaker'});
  line='Em là Mai Hà. Tôi sẽ gửi bản in.';
  assert.deepEqual(await write(),{code:422,status:'semantic_mismatch',reason:'speaker'});
  line='Cô An ơi, tôi sẽ gửi bản in.';
  assert.equal((await write()).status,'review_required');
  line='Tôi tên là Mai Hà. Tôi sẽ gửi bản in cho cô An.'.normalize('NFD');
  assert.equal((await write()).status,'review_required');
});

test('a requested typed sign-off must be the final line, not just a name in the body',async t=>{
  const prompt='Tôi là Mai Hà. Viết thư cảm ơn gửi nhóm Sen vì đã góp sách. Ký tên Mai Hà.';
  const lines=['Kính gửi nhóm Sen,','Tôi là Mai Hà. Cảm ơn nhóm đã góp sách.','Trân trọng.'];
  const post=await client(t,{generate:async({input})=>{
    const data=JSON.parse(input);
    if(data.paragraphs)return JSON.stringify({equivalent:true,issues:[],evidence:data.paragraphs.map(()=>[0])});
    if(data.messages)return JSON.stringify({paragraphs:lines});
    return JSON.stringify({type:'document',title:'Thư cảm ơn',quotes:[],facts:[{key:'tên cuối văn bản',quote:'Mai Hà'}]});
  }});
  const {context}=await post({prompt});
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  assert.deepEqual(await write(),{code:422,status:'semantic_mismatch',reason:'signature'});
  lines.push('Nhóm Sen');
  assert.equal((await write()).reason,'signature');
  lines[3]='Mai Hà';
  assert.equal((await write()).status,'review_required');
});

test('provide a safe reason without echoing reviewer text or the rejected draft',async t=>{
  const context={title:'Thông báo',turns:['Thông báo: Đổi địa điểm sang sân Mai.']};
  const post=await client(t,{generate:async({input})=>JSON.stringify(JSON.parse(input).paragraphs?
    {equivalent:false,issues:['roles','untrusted feedback'],evidence:[]}:{paragraphs:['Nhóm Mây đến sân Mai.']})});
  const {request_digest}=await post({context,confirm:true});
  assert.deepEqual(await post({context,request_digest},path),{code:422,status:'semantic_mismatch',reason:'roles'});
});

test('a reviewer flag alone cannot ask for an unrequested sign-off',async t=>{
  const context={title:'Lời nhắn',turns:['Tôi là Xuân. Giới thiệu tôi ở đầu tin rồi nhắn cô Lan tôi sẽ tới.']};
  const post=await client(t,{generate:async({input})=>JSON.stringify(JSON.parse(input).paragraphs?
    {equivalent:false,issues:['signature'],evidence:[]}:{paragraphs:['Tôi là Xuân. Tôi sẽ tới.']})});
  const {request_digest}=await post({context,confirm:true});
  assert.deepEqual(await post({context,request_digest},path),{code:422,status:'semantic_mismatch',reason:'speaker'});
});

test('keep the stated self-introduction even if the reviewer accepts a different pronoun',async t=>{
  const context={title:'Đơn xin nghỉ phép',turns:['Tôi là Mai Hà, xin nghỉ ngày 23/06/2027.']};
  let pronoun='Em';
  const post=await client(t,simulatedReview(()=>JSON.stringify({
    paragraphs:[pronoun+' là Mai Hà, xin nghỉ phép ngày 23/06/2027.']
  }),()=>true));
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  assert.equal((await write()).status,'semantic_mismatch');
  pronoun='Tôi';
  assert.equal((await write()).status,'review_required');
});
test('an opening greeting cannot hide a change of speaker',async t=>{
  const context={title:'Tin nhắn',turns:['Tôi là Mai Hà. Tự giới thiệu rồi nhắn cô An tôi sẽ tới lấy tranh.']};
  let speaker='Em',greeting='Chào cô An';
  const post=await client(t,simulatedReview(()=>JSON.stringify({
    paragraphs:[greeting+', '+speaker+' là Mai Hà. Tôi sẽ tới lấy tranh.']
  }),()=>true));
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  assert.equal((await write()).status,'semantic_mismatch');
  greeting='Cô An ơi';
  assert.equal((await write()).status,'semantic_mismatch');
  speaker='tôi';
  assert.equal((await write()).status,'review_required');
});
test('addressing a message does not assign the action to its reader even if the model approves',async t=>{
  const context={title:'Lời nhắn',turns:['Nhắn đội Đồi hẹn nhận tập ảnh ở sân Mộc.']};
  let line='Đội Đồi nhận tập ảnh tại sân Mộc.';
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs:[line]}),()=>true));
  const write=async()=>{
    const {request_digest}=await post({context,confirm:true});
    return post({context,request_digest},path);
  };
  assert.equal((await write()).status,'semantic_mismatch');
  line='Hẹn đội Đồi nhận tập ảnh tại sân Mộc.';
  assert.equal((await write()).status,'semantic_mismatch');
  line='Đội Đồi hẹn nhận tập ảnh ở sân Mộc.';
  assert.equal((await write()).status,'semantic_mismatch');
  line='Đội Đồi ơi, hẹn đội nhận tập ảnh ở sân Mộc.';
  assert.equal((await write()).status,'semantic_mismatch');
  line='Đội Đồi ơi, hẹn nhận tập ảnh tại sân Mộc nhé.';
  assert.equal((await write()).status,'review_required');
  context.turns.push('Đội Đồi nhận tập ảnh từ tôi.');
  line='Đội Đồi nhận tập ảnh từ tôi tại sân Mộc.';
  assert.equal((await write()).status,'review_required');
});
test('a beneficiary cannot speak for the writer just because its name occurs in the source',async t=>{
  const context={title:'Thư cảm ơn',turns:['Viết thư cảm ơn gửi tổ Lụa Tím vì đã chuẩn bị bàn ghế cho lớp Măng.']};
  let body='Lớp Măng xin cảm ơn tổ Lụa Tím đã chuẩn bị bàn ghế cho lớp Măng.';
  const post=await client(t,simulatedReview(()=>JSON.stringify({
    paragraphs:['Kính gửi tổ Lụa Tím,',body,'Trân trọng.']
  }),()=>true));
  const write=async()=>{
    const {request_digest}=await post({context,confirm:true});
    return post({context,request_digest},path);
  };
  const rejected=await write();
  assert.equal(rejected.draft,undefined);
  assert.equal(rejected.status,'semantic_mismatch');
  body='Xin cảm ơn tổ Lụa Tím đã chuẩn bị bàn ghế cho lớp Măng.';
  assert.equal((await write()).status,'review_required');
  context.turns.push('Người gửi là lớp Măng.');
  body='Lớp Măng xin cảm ơn tổ Lụa Tím đã chuẩn bị bàn ghế cho lớp Măng.';
  assert.equal((await write()).status,'review_required');
});
test('a changed recipient is blocked before review and a reviewer timeout returns no draft',async t=>{
  const context={title:'Thư cảm ơn',turns:['Viết thư cảm ơn gửi đội Mơ đã trồng cây.']};
  let recipient='đội Khác',reviews=0;
  const post=await client(t,{generate:async({input})=>{
    if(JSON.parse(input).paragraphs){reviews++;throw new ProviderError('timeout');}
    return JSON.stringify({paragraphs:['Kính gửi '+recipient+',','Cảm ơn đội Mơ đã trồng cây.','Trân trọng.']});
  }});
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  assert.equal((await write()).code,502);
  assert.equal(reviews,0);
  recipient='đội Mơ';
  const result=await write();
  assert.equal(result.code,504);
  assert.equal(result.draft,undefined);
  assert.equal(reviews,1);
});
test('each sentence needs its own support without changing the displayed paragraph',async t=>{
  const context={title:'Thông báo',turns:['Thông báo: Hẹn ở sân Mây lúc 6 giờ. Không mang đồ ăn.']};
  const lines=['Hẹn ở sân Mây lúc 6 giờ.','Đề nghị không mang đồ ăn.'];
  let evidence=[[0],[1]],seen;
  const post=await client(t,{generate:async({input})=>{
    const data=JSON.parse(input);
    if(!data.sources)return JSON.stringify({paragraphs:[lines.join(' ')]});
    seen=data.paragraphs;
    return JSON.stringify({equivalent:true,issues:[],evidence});
  }});
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  const result=await write();
  assert.deepEqual(seen,lines);
  assert.equal(result.status,'review_required');
  assert.deepEqual(result.draft.blocks,[{kind:'paragraph',text:lines.join(' ')}]);
  evidence=[[0],[0]];
  assert.equal((await write()).status,'semantic_mismatch');
  evidence=[[0,1]];
  assert.equal((await write()).code,502);
});

test('a valid sentence index must support the numbers in its paragraph',async t=>{
  const context={title:'Thông báo',turns:['Thông báo: Mở cửa lúc 8 giờ. Đóng cửa lúc 17 giờ.']};
  let evidence=[[1],[0]];
  const post=await client(t,{generate:async({input})=>JSON.stringify(JSON.parse(input).paragraphs?
    {equivalent:true,issues:[],evidence}:{paragraphs:['Mở cửa lúc 8 giờ.','Đóng cửa lúc 17 giờ.']})});
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  assert.equal((await write()).status,'semantic_mismatch');
  evidence=[[0],[1]];
  assert.equal((await write()).status,'review_required');
});
function simulatedReview(generate,accept){
  return {generate:async({input})=>{
    const {sources,paragraphs}=JSON.parse(input);
    if(!paragraphs)return generate();
    return JSON.stringify({equivalent:accept(paragraphs,[sources.join(' ')]),issues:[],evidence:paragraphs.map(()=>sources.map((_,i)=>i))});
  }};
}
test('natural paraphrases need a second check grounded in each source paragraph',async t=>{
  const prompt='Thông báo: Thư viện Sen tạm ngừng phục vụ để sửa mái.';
  const context={title:'Thông báo',turns:[prompt]};
  const paragraphs=['Thư viện Sen tạm đóng cửa để sửa chữa phần mái.'];
  const good={equivalent:true,issues:[],evidence:[[0]]};
  let review=JSON.stringify(good),calls=0;
  const post=await client(t,{generate:async({input})=>{
    calls++;
    const data=JSON.parse(input);
    if(!data.paragraphs)return JSON.stringify({paragraphs});
    assert.deepEqual(data.paragraphs,paragraphs);
    assert.deepEqual(data.sources,[prompt]);
    return review;
  }});
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  const result=await write();
  assert.equal(result.draft?.blocks[0].text,paragraphs[0]);
  assert.equal(result.status,'review_required');
  assert.equal(calls,2);
  for(const bad of [{equivalent:false},{issues:['private reviewer text']},{issues:['duplicate']}]){
    review=JSON.stringify({...good,...bad});
    assert.deepEqual(await write(),{code:422,status:'semantic_mismatch',
      ...(bad.issues?.[0]==='duplicate'?{reason:'duplicate'}:{})});
  }
  for(const bad of [{evidence:['Bịa thông tin']},{evidence:[[1]]},{evidence:[[-1]]},{evidence:[[0,0]]},
    {evidence:[]},{evidence:[[0],[0]]},{approved:true}]){
    review=JSON.stringify({...good,...bad});
    assert.equal((await write()).code,502);
  }
  review='{"equivalent":false,'+JSON.stringify(good).slice(1);
  assert.equal((await write()).code,502);
});
test('preserve a meeting verb shared with the title and reject a missing action',async t=>{
  const source='Họp nhóm Mùa Thu lúc 14 giờ ngày 12/05/2027.';
  let paragraphs=[source];
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs}),p=>p[0]===source));
  const context={title:'Thông báo họp',turns:['Thông báo '+source]};
  const {request_digest}=await post({context,confirm:true});
  assert.equal((await post({context,request_digest},path)).code,200);
  const request={title:'Thông báo',turns:['Thông báo: Nhóm Trúc gửi hồ sơ.']};
  paragraphs=['Nhóm Trúc hồ sơ.'];
  const next=await post({context:request,confirm:true});
  assert.equal((await post({context:request,request_digest:next.request_digest},path)).status,'semantic_mismatch');
});
test('reject actor swaps, moved negation, new duties and repeated claims even when all words occur in the input',async t=>{
  let paragraphs=[];
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs}),(p,m)=>'Thông báo: '+p.join(' ')===m[0]));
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
    const result=await post({context,request_digest},path);
    assert.equal(result.code,changed.length>1||changed[0].includes('được nghỉ')?422:502,source);
    assert.equal(result.draft,undefined);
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
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs}),p=>p[1]?.includes('triển lãm')===true));
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  const invalid=await write();
  assert.equal(invalid.code,502);
  assert.equal(invalid.errors[0].code,'draft_structure');
  assert.doesNotMatch(JSON.stringify(invalid),/Trúc|triển lãm/);
  paragraphs=['Kính gửi nhóm Trúc,','Xin cảm ơn.','Trân trọng.'];
  assert.equal((await write()).status,'semantic_mismatch');
  paragraphs[1]='Xin cảm ơn nhóm Trúc đã hỗ trợ triển lãm.';
  assert.equal((await write()).code,200);
});

test('tell malformed prose from ungrounded numbers and an unreadable review without exposing content',async t=>{
  const context={title:'Lời mời',turns:['Mời nhóm Vải tới lúc 15 giờ.']};
  let reply;
  const post=await client(t,{generate:async({input})=>JSON.parse(input).sources?'private review':reply});
  const {request_digest}=await post({context,confirm:true});
  for(const [body,code] of [[null,'draft_format'],['Mời nhóm Vải tới lúc 12 giờ.','draft_markers'],
    ['Mời nhóm Vải tới lúc 15 giờ.','review_format']]){
    reply=body?JSON.stringify({paragraphs:[body]}):'private provider text';
    const result=await post({context,request_digest},path);
    assert.equal(result.code,502);
    assert.equal(result.errors[0].code,code);
    assert.doesNotMatch(JSON.stringify(result),/private|Vải/);
  }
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
  const post=await client(t,simulatedReview(()=>raw,p=>p.length===1 && p[0]===body));
  const context={title:'Thông báo',turns:[prompt]};
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  const body='Nhóm Lam không họp ngày 10/02/2027.';
  raw=JSON.stringify({paragraphs:[body]});
  assert.equal((await write()).draft.generation_kind,'ai');
  for(const sentence of ['Nhóm Lam họp ngày 10/02/2027.',body+' Có An.',body+' Phải có mặt.',
    body+' Phí 5 triệu.',body+' Theo Điều 2.',body+' [người gửi]',body.replace('10/02','12/02')]){
    raw=JSON.stringify({paragraphs:[sentence]});
    assert.equal((await write()).code,sentence===body+' Có An.'?422:502,sentence);
  }
  raw='{"paragraphs":[],"paragraphs":["'+body+'"]}';
  assert.equal((await write()).code,502);
});
