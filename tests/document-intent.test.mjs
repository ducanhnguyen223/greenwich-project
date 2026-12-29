import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {intake} from '../src/ai/intake.ts';
import {createApp} from '../src/app.ts';

const cases = [
  ['Thuê nhà 12 tháng, tiền thuê 5 triệu, cọc 2 tháng, làm hợp đồng giúp tôi','Hợp đồng thuê nhà',['12 tháng','5 triệu','2 tháng']],
  ['Tôi muốn nghỉ ngày 12/01/2027, viết giúp tôi gửi quản lý','Xin nghỉ phép',['12/01/2027']],
  ['Viết đơn xin nghỉ phép ngày 12/01/2027 gửi quản lý','Xin nghỉ phép',['12/01/2027']],
  ['Mời nhóm họp 9 giờ ngày 12/01/2027 tại phòng A','Thư mời họp',['9 giờ','12/01/2027','phòng A']],
  ['Ghi biên bản cuộc họp nhóm vừa xong','Biên bản họp',[]],
  ['Tôi cần bàn giao công việc, không phải thiết bị','Biên bản bàn giao công việc',[]],
];
test('a meeting can be the equipment purpose, not the requested minutes',async()=>{
  for(const purpose of ['họp trực tuyến','phục vụ cuộc họp']){
    const prompt='Bàn giao cho Lan 2 chiếc camera để '+purpose+'. Soạn biên bản nhé.';
    const provider={generate:async()=>JSON.stringify({type:'device_handover',answers:{
      'receiving_party.name':'Lan','items.0.name':'camera','items.0.quantity':'2',purpose
    }})};
    const result=await intake({prompt},provider);
    assert.equal(result.status,'needs_input');
    assert.equal(result.answers.purpose,purpose);
    assert.equal(result.answers['items.0.quantity'],'2');
  }
  const minutes=await intake({prompt:'Ghi biên bản cuộc họp về việc bàn giao camera cho Lan.'});
  assert.equal(minutes.title,'Biên bản họp');
});
test('explicit requested genre outranks an object mentioned in the body',async()=>{
  const prompt='Thông báo: Nhóm Tulip gửi báo cáo cho nhóm Hồng ngày 29/03/2027.';
  const provider={generate:async()=>JSON.stringify({type:'document',title:'Báo cáo',quotes:['Nhóm Tulip','nhóm Hồng']})};
  const result=await intake({prompt},provider);
  assert.equal(result.title,'Thông báo');
  assert.equal(result.context.title,result.title);
  assert.equal(result.context.turns[0],prompt);
});
test('recognition through HTTP does not require a registered template or trigger handover',async t=>{
  const app=createApp().listen(0,'127.0.0.1');
  t.after(()=>app.close());
  await once(app,'listening');
  for(const [prompt,title,spans] of cases){
    const res=await fetch('http://127.0.0.1:'+app.address().port+'/api/intake',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt})
    });
    const turn=await res.json();
    assert.deepEqual(turn,await intake({prompt}));
    assert.equal(turn.status,'recognized',prompt);
    assert.equal(turn.title,title);
    assert.equal(turn.request,prompt);
    for(const span of spans)assert.ok(turn.quotes.some(s=>s.includes(span)),span);
    assert.ok(turn.quotes.every(s=>prompt.includes(s)));
    assert.equal(turn.document_type,undefined);
    assert.equal(turn.facts_digest,undefined);
  }
});

test('software intent preserves the two roles and price with or without the catalog name',async()=>{
  for(const type of ['hợp đồng','hợp đồng dịch vụ phần mềm']){
    const prompt='Công ty A thuê B phát triển website quản lý nhân sự giá 30 triệu, soạn '+type+' giúp tôi';
    const turn=await intake({prompt});
    assert.equal(turn.document_type,'software_services_agreement');
    assert.equal(turn.answers['provider.legal_name'],'B');
    assert.equal(turn.answers['customer.legal_name'],'Công ty A');
    assert.equal(turn.answers['fee.amount'],'30000000');
    assert.equal(turn.answers['fee.currency'],undefined);
    assert.equal(turn.answers.scope,'phát triển website quản lý nhân sự');
  }
});

test('one provider call per initial request; the word in hợp đồng is not a currency',async()=>{
  for(const [prompt,output] of [
    [cases[0][0],{type:'document',title:'Hợp đồng thuê nhà',quotes:['5 triệu']}],
    ['Tôi cần giấy tờ',{type:'unknown',answers:{}}],
    ['Bàn giao một chiếc Orion',{type:'device_handover',answers:{'items.0.name':'Orion'}}],
    ['Công ty Mẫu thuê Sao phát triển website giá 18 triệu, soạn hợp đồng.',
      {answers:{'fee.amount':'18 triệu','fee.currency':'đồng'}}]
  ]){
    let calls=0;
    const result=await intake({prompt},{generate:async()=>{calls++;return JSON.stringify(output)}});
    assert.equal(calls,1);
    assert.equal(result.answers?.['fee.currency'],undefined);
  }
});

test('a meeting about a contract is not a request to prepare that contract',async()=>{
  const meeting=await intake({prompt:'Ghi biên bản cuộc họp về hợp đồng dịch vụ phần mềm.'});
  assert.equal(meeting.title,'Biên bản họp');
  assert.equal(meeting.document_type,undefined);
});

test('ambiguity asks for purpose, not a template or an arbitrary device',async()=>{
  const unclear=await intake({prompt:'Tôi cần giấy tờ'});
  assert.equal(unclear.status,'unknown');
  assert.match(unclear.question,/việc|mục đích/);
  const answers={'items.0.name':'Orion','items.1.name':'Orion','items.0.asset_id':'X1','items.1.asset_id':'X2'};
  const edit=await intake({answers,message:'Serial Q3 của Orion.'});
  assert.deepEqual(edit.answers,answers);
  assert.match(edit.error??edit.question,/thiết bị/);
});

test('never transfer an unrelated price, swap supplier or trust a handover guess against explicit intent',async()=>{
  const prompt='Công ty Mẫu thuê Sao phát triển ứng dụng giá 18 triệu, soạn hợp đồng.';
  const swapped={answers:{'provider.legal_name':'Công ty Mẫu','customer.legal_name':'Sao','fee.amount':'18 triệu'}};
  await assert.rejects(intake({prompt},{generate:async()=>JSON.stringify(swapped)}),{code:'invalid_response'});
  const noFee=await intake({prompt:'Soạn hợp đồng dịch vụ phần mềm. Công ty Mẫu thuê Sao thiết kế website. Giá dự kiến chưa thống nhất.'});
  assert.equal(noFee.answers['fee.amount'],undefined);
  assert.equal(noFee.answers['customer.legal_name'],'Công ty Mẫu');
  assert.equal(noFee.answers['provider.legal_name'],'Sao');
  const work=await intake({prompt:'Bàn giao công việc, không phải thiết bị.'},
    {generate:async()=>JSON.stringify({type:'device_handover',answers:{}})});
  assert.notEqual(work.document_type,'device_handover');
  for(const input of ['Đơn xin nghỉ việc','Không phải hợp đồng thuê nhà, tôi muốn hỏi thêm.','Xin nghỉ phép hay viết biên bản cuộc họp?']){
    const turn=await intake({prompt:input});
    assert.notEqual(turn.title,'Xin nghỉ phép');
    assert.notEqual(turn.title,'Hợp đồng thuê nhà');
  }
});

test('unlisted titles from the provider are suggestions with bounded verbatim quotes only',async()=>{
  const prompt='Viết lời tri ân đội cứu hộ sau đợt bão ở Mẫu An.';
  const run=raw=>intake({prompt},{generate:async()=>raw});
  const data={type:'document',title:'Thư tri ân',quotes:['đội cứu hộ','Mẫu An']};
  const turn=await run(JSON.stringify(data));
  assert.equal(turn.title,data.title);
  assert.deepEqual(turn.quotes,data.quotes);
  for(const change of [{quotes:['Hà Nội']},{title:''},{review:true},{title:'x'.repeat(121)}])
    await assert.rejects(run(JSON.stringify({...data,...change})),{code:'invalid_response'});
  await assert.rejects(run('{"type":"document","title":"A","title":"B","quotes":[]}'),{code:'invalid_response'});
});
