import test from 'node:test';
import assert from 'node:assert/strict';
import {intake} from '../src/ai/intake.ts';

const prompt='Nhờ viết hợp đồng thuê nhà, mười hai triệu là khoản thuê, chưa bàn cọc.';
const message='Đó là số trả trọn mỗi quý nhé.';
const first={type:'document',title:'Hợp đồng thuê nhà',quotes:['mười hai triệu'],
  facts:[{key:'price',quote:'mười hai triệu'}]};
const follow={type:'update',facts:[{key:'period',quote:'mỗi quý'}]};
const stub=value=>({generate:async()=>JSON.stringify(value)});

test('a vague opening can become a new genre without treating the assistant question as evidence',async()=>{
  const prompt='Bên mình vừa gom sách cho góc đọc, giờ muốn viết gì đó.';
  const question='Bạn muốn nhắn tới ai và muốn họ biết điều gì?';
  const a=await intake({prompt},stub({type:'clarify',question}));
  assert.equal(a.status,'unknown');
  assert.equal(a.question,question);
  assert.deepEqual(a.context,{opening:[prompt]});
  assert.equal((await intake({context:a.context,confirm:true})).status,'invalid_input');
  const message='Nhắn các bạn trong xóm ghé đổi sách vào chiều thứ bảy.';
  const b=await intake({context:a.context,message},{generate:async({input})=>{
    assert.equal(JSON.parse(input).prompt,prompt+'\n'+message);
    return JSON.stringify({type:'document',title:'Lời rủ đổi sách',quotes:['góc đọc','chiều thứ bảy'],
      plan:{outline:['Lời mời','Cách tham gia'],missing:[],optional:['Địa chỉ'],sourceRequired:false}});
  }});
  assert.equal(b.next,'confirm');
  assert.equal(b.request_digest,undefined);
  assert.ok((await intake({context:b.context,confirm:true})).request_digest);
  assert.equal((await intake({context:a.context,message:'x'.repeat(8000)})).status,'invalid_input');
  await assert.rejects(intake({prompt},stub({type:'clarify',question,approved:true})),{code:'invalid_response'});
});

test('a mention of a meeting is not a scheduled meeting and an incidental leave request needs no dates',async()=>{
  const plan={outline:['Chủ đề','Câu hỏi'],optional:[],missing:[],sourceRequired:false};
  for(const prompt of ['Mời mọi người góp ý về cách họp của nhóm.', 'Khảo sát trải nghiệm xin nghỉ phép tại công ty.']){
    const a=await intake({prompt},stub({type:'document',title:'Phiếu lấy ý kiến',quotes:[],plan}));
    assert.equal(a.next,'confirm',prompt);
    assert.deepEqual(a.plan.missing,[]);
  }
});

test('ask in context once, dropping stale questions when only part of a proposed gap remains',async()=>{
  const question='Bạn muốn những người tham gia mang theo gì?';
  const plan={outline:['Nội dung','Chuẩn bị'],missing:['Vật cần mang'],question,optional:[],sourceRequired:false};
  const request={type:'document',title:'Lời nhắn',quotes:[],facts:[{key:'Nơi gặp',quote:'bờ hồ'}],plan};
  const prompt='Nhắn cả đội ghé bờ hồ, nhắc mang đồ nữa.';
  const a=await intake({prompt},stub(request));
  assert.equal(a.question,question);
  const b=await intake({context:a.context,message:'Mỗi người một bình nước.'},stub({
    type:'update',facts:[{key:'Vật cần mang',quote:'một bình nước'}],plan}));
  assert.equal(b.next,'confirm');
  assert.equal(b.question,undefined);
  const c=await intake({prompt},stub({...request,plan:{...plan,missing:['Nơi gặp','Vật cần mang'],
    question:'Bạn gặp ở đâu và muốn mọi người mang theo gì?'}}));
  assert.doesNotMatch(c.question,/ở đâu/);
  assert.match(c.question,/Vật cần mang/);
});

test('Vietnamese field labels and stable keys describe one fact, even across turns',async()=>{
  const a=await intake({prompt:'Hợp đồng thuê nhà một năm, giá năm triệu, cọc bằng hai tháng.'},
    stub({...first,quotes:[],facts:[{key:'Thời hạn thuê',quote:'một năm'},
      {key:'giá thuê',quote:'năm triệu'},{key:'tiền đặt cọc',quote:'hai tháng'}]}));
  assert.deepEqual(a.details,{duration:'một năm',price:'năm triệu',deposit:'cọc bằng hai tháng'});
  const b=await intake({context:a.context,message:'Bảy triệu mới đúng.'},
    stub({type:'update',facts:[{key:'Giá thuê',quote:'Bảy triệu'}]}));
  assert.deepEqual(b.options,['năm triệu','Bảy triệu']);
});

test('an unfamiliar genre gets its own plan, one material question and a verifiable follow-up',async()=>{
  const prompt='Tôi muốn nhắn để tìm lại chiếc ô xanh bị bỏ quên.';
  const plan={outline:['Vật thất lạc','Nơi thất lạc','Cách liên hệ'],optional:['Cách liên hệ'],
    missing:['Nơi thất lạc','Cách liên hệ','Vật thất lạc'],sourceRequired:false};
  const a=await intake({prompt},stub({type:'document',title:'Tin tìm đồ',quotes:[],
    facts:[{key:'Vật thất lạc',quote:'chiếc ô xanh'}],plan}));
  assert.equal(a.next,'clarify');
  assert.deepEqual(a.plan.outline,plan.outline);
  assert.match(a.question,/Nơi thất lạc/);
  assert.doesNotMatch(a.question,/Cách liên hệ/);
  const b=await intake({context:a.context,message:'Tại sân ga Mộc.'},stub({type:'update',plan,
    facts:[{key:'Nơi thất lạc',quote:'sân ga Mộc'}]}));
  assert.equal(b.next,'confirm');
  assert.deepEqual(b.plan.missing,[]);
  assert.equal(b.plan.origin,'model');
  assert.ok((await intake({context:b.context,confirm:true})).request_digest);
  b.context.annotations[0].plan.outline=['Một mục giả'];
  assert.equal((await intake({context:b.context,confirm:true})).status,'invalid_input');
});

test('a model cannot disable controlled checks or grant export permissions',async()=>{
  const plan={outline:['Bố cục tùy ý'],optional:[],missing:[],sourceRequired:false};
  const a=await intake({prompt},stub({...first,plan}));
  assert.equal(a.plan.mode,'controlled');
  assert.equal(a.next,'clarify');
  assert.notDeepEqual(a.plan.outline,plan.outline);
  await assert.rejects(intake({prompt},stub({...first,plan:{...plan,export:true}})),{code:'invalid_response'});
});

test('an answer to a pending question has context even when no named facts were extracted',async()=>{
  const plan={outline:['Đồ vật','Địa điểm'],optional:[],missing:['Nơi mất'],sourceRequired:false};
  const a=await intake({prompt:'Tìm thẻ xe giúp mình.'},stub({type:'document',title:'Tin tìm thẻ',quotes:[],plan}));
  const b=await intake({context:a.context,message:'Tại sân C.'},{generate:async({input})=>{
    assert.deepEqual(JSON.parse(input).missing,['Nơi mất']);
    assert.equal(JSON.parse(input).initial,'Tìm thẻ xe giúp mình.');
    return JSON.stringify({type:'update',facts:[{key:'Nơi mất',quote:'sân C'}],plan});
  }});
  assert.equal(b.next,'confirm');
});

test('a contextual turn uses only the current request and relevant facts; confirmation does not call AI',async()=>{
  const a=await intake({prompt},stub(first));
  assert.equal(a.details.price,'mười hai triệu');
  assert.equal(a.next,'clarify');
  let calls=0;
  const ai={generate:async({input})=>{
    calls++;
    assert.equal(JSON.parse(input).message,message);
    assert.ok(input.includes('mười hai triệu'));
    assert.ok(!input.includes('chưa bàn cọc'));
    return JSON.stringify(follow);
  }};
  const b=await intake({context:a.context,message},ai);
  assert.equal(b.details.period,'mỗi quý');
  assert.equal(b.next,'confirm');
  assert.equal((await intake({context:b.context,confirm:true},ai)).next,'confirmed');
  assert.equal(calls,1);
  const forged=structuredClone(b.context);
  forged.turns[0]='Hợp đồng thuê nhà giá hai triệu.';
  assert.equal((await intake({context:forged,confirm:true})).status,'invalid_input');
});

test('invalid extractions cannot overwrite facts; a different document is isolated',async()=>{
  const a=await intake({prompt},stub(first));
  for(const facts of [[{key:'price',quote:'90 triệu'}],[{key:'__proto__',quote:'mỗi quý'}]]){
    await assert.rejects(intake({context:a.context,message},stub({type:'update',facts})),{code:'invalid_response'});
  }
  assert.deepEqual(a.context.turns,[prompt]);
  const changed=await intake({context:a.context,message:'Bây giờ tôi cần một bài phát biểu.'},stub({type:'new_request'}));
  assert.equal(changed.status,'new_request');
  assert.ok(!JSON.stringify(changed).includes('triệu'));
});
