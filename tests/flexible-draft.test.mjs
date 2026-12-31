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
test('a grounded sending instruction is not a greeting; invented readers remain blocked',async t=>{
  const context={title:'Lời nhắc',turns:['Nhắc đội Mầm gửi bản thu cho cô Hoa vào 8 giờ sáng.']};
  let line='Gửi bản thu cho cô Hoa lúc 8 giờ sáng.',reviews=0;
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs:[line]}),()=>{reviews++;return true;}));
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  assert.equal((await write()).draft?.blocks[0].text,line);
  line='Gửi bản thu cho cô Hoa. Thời gian: 8 giờ sáng.';
  assert.equal((await write()).draft?.blocks[0].text,line);
  for(line of ['Gửi đội Khác,','Gửi đội Khác lúc 8 giờ sáng.','Gửi bản thu cho cô Lan lúc 8 giờ sáng.',
    'Kính gửi đội Khác,','Gửi đội Khác, gửi bản thu cho cô Hoa lúc 8 giờ sáng.']){
    assert.equal((await write()).errors?.[0].code,'draft_recipient',line);
  }
  assert.equal(reviews,2);
});

test('repair one grounded omission without accepting invented or already present reviewer text',async t=>{
  const context={title:'Thông báo',turns:['Nhắc mang tranh tới sân Mai lúc 8 giờ.','Nhận lại tranh ở quầy Lá lúc 16 giờ.']};
  const short=['Mang tranh tới sân Mai lúc 8 giờ.','Nhận lại tranh lúc 16 giờ.'];
  const complete=[short[0],context.turns[1]];
  const refusal={equivalent:false,issues:['omission'],evidence:[],quote:'ở quầy Lá'};
  const calls=[];
  let issue=refusal,replacement=complete,last={equivalent:true,issues:[],evidence:[[0],[1]]};
  const post=await client(t,{generate:async({input})=>{
    calls.push(JSON.parse(input));
    return JSON.stringify([{paragraphs:short},{merge:null},issue,{paragraphs:replacement},last][calls.length-1]);
  }});
  const {request_digest}=await post({context,confirm:true});
  const write=()=>{calls.length=0;return post({context,request_digest},path);};
  assert.deepEqual((await write()).draft?.blocks.map(b=>b.text),complete);
  assert.equal(calls[3].missing,refusal.quote);
  assert.deepEqual(calls[4],{sources:context.turns,paragraphs:complete});
  last={equivalent:true,issues:[],evidence:[[0],[0,1]]};
  replacement=['Mang tranh tới sân Mai ở quầy Lá lúc 8 giờ.',short[1]];
  assert.equal((await write()).reason,'evidence');
  replacement=complete;
  last={equivalent:false,issues:['roles'],evidence:[]};
  assert.equal((await write()).reason,'roles');
  assert.equal(calls.length,5);
  for(replacement of [short,[short[0],'Nhận lại tranh ở quầy Lá lúc 17 giờ.'],[short[0],'Nhận lại tranh ở quầy Lạ lúc 16 giờ.']]){
    assert.equal((await write()).status,'semantic_mismatch');
    assert.equal(calls.length,4);
  }
  for(issue of [{...refusal,quote:'người ký mới'},{...refusal,quote:'sân Mai'},{...refusal,issues:['omission','roles']}]){
    const result=await write();
    assert.equal(result.status,'semantic_mismatch');
    assert.doesNotMatch(JSON.stringify(result),/người ký|quầy|sân Mai/);
    assert.equal(calls.length,3);
  }
});

test('repair instructions echoed to the reader once and review the new draft against the original turns',async t=>{
  const turns=['Nhắn tổ Tràm nộp ảnh lúc 8 giờ.','Nhớ thông báo cả việc lấy ảnh lúc 16 giờ. Không mang khung.'];
  const context={title:'Lời nhắn',turns};
  const direct=['Tổ Tràm nộp ảnh lúc 8 giờ và lấy ảnh lúc 16 giờ. Không mang khung.'];
  const refused={equivalent:false,issues:['voice'],evidence:[]};
  let replacement=direct,first=refused,review={equivalent:true,issues:[],evidence:[[0,1],[2]]};
  const calls=[];
  const post=await client(t,{generate:async({input})=>{
    calls.push(JSON.parse(input));
    return JSON.stringify([{paragraphs:turns},{merge:null},first,{paragraphs:replacement},review][calls.length-1]);
  }});
  const {request_digest}=await post({context,confirm:true});
  const write=()=>{calls.length=0;return post({context,request_digest},path);};
  const result=await write();
  assert.equal(result.draft?.blocks[0].text,direct[0]);
  assert.equal(result.status,'review_required');
  assert.deepEqual(calls[3].messages,turns);
  assert.deepEqual(calls[4].sources,calls[2].sources);
  assert.equal(calls.length,5);
  replacement=['Lời nhắn: '+direct[0]];
  assert.equal((await write()).draft?.blocks[0].text,direct[0]);
  replacement=direct;
  review=refused;
  assert.deepEqual(await write(),{code:422,status:'semantic_mismatch',reason:'voice'});
  assert.equal(calls.length,5);
  for(const bad of [turns,[direct[0].replace('16','18')],[direct[0].replace('Không ','')],[direct[0].replace('Tràm','Sen')]]){
    replacement=bad;
    assert.equal((await write()).status,'semantic_mismatch');
    assert.equal(calls.length,4);
  }
  for(const issue of [{issues:['voice','roles']},{equivalent:true},{evidence:[[0]]}]){
    first={...refused,...issue};
    assert.deepEqual(await write(),{code:422,status:'semantic_mismatch'});
    assert.equal(calls.length,3);
  }
});

test('a request for the reader to relay news is real content',async t=>{
  const context={title:'Lời nhắn',turns:['Nhắn chị Hà báo cho đội Đá biết sân đã khô.']};
  const text='Chị Hà ơi, nhớ thông báo cho đội Đá biết sân đã khô.';
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs:[text]}),()=>true));
  const {request_digest}=await post({context,confirm:true});
  assert.equal((await post({context,request_digest},path)).draft?.blocks[0].text,text);
});

test('locate rejected words across turns without disclosing or trusting the review',async t=>{
  const context={title:'Thông báo',turns:['Thông báo tìm ví tại sảnh.','Ai thấy xin gửi ở quầy lễ tân.']};
  const line='Ai thấy ví tại sảnh xin gửi ở quầy lễ tân để nhận quà.';
  let quote,accept=false;
  const post=await client(t,{generate:async({input})=>JSON.stringify(JSON.parse(input).messages?
    {paragraphs:[line]}:{equivalent:accept,issues:accept?[]:['unsupported'],evidence:accept?[[0,1]]:[],quote})});
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  for(const [span,overlap] of [['nhận quà','draft_only'],['QUẦY LỄ TÂN'.normalize('NFD'),'source'],
    ['ý ngoài bản nháp','unlocated'],['thấy ví','draft_only'],['quầy lễ tâ','unlocated']]){
    quote=span;
    assert.deepEqual(await write(),{code:422,status:'semantic_mismatch',reason:'unsupported',overlap});
  }
  accept=true;
  assert.equal((await write()).code,502);
});

test('only cut an isolated unsupported addition once, then check the whole draft again',async t=>{
  const context={title:'Thông báo',turns:['Thông báo: Buổi đổi cây diễn ra ở sân An lúc 8 giờ.']};
  const body='Buổi đổi cây diễn ra ở sân An lúc 8 giờ.';
  const quote='Có quà mang về.';
  const rejection={equivalent:false,issues:['unsupported'],evidence:[],quote,cut:true};
  const calls=[];
  let first=rejection,second={equivalent:true,issues:[],evidence:[[0]]},extra=quote;
  const post=await client(t,{generate:async({input})=>{
    const data=JSON.parse(input);
    calls.push(data);
    return JSON.stringify(data.messages?{paragraphs:[body+' '+extra]}:calls.length===2?first:second);
  }});
  const {request_digest}=await post({context,confirm:true});
  const write=()=>{calls.length=0;return post({context,request_digest},path);};
  assert.equal((await write()).draft?.blocks[0].text,body);
  assert.equal(calls.length,3);
  assert.deepEqual(calls[2],{sources:context.turns,paragraphs:[body]});
  second={...rejection,quote:'sân An'};
  assert.deepEqual(await write(),{code:422,status:'semantic_mismatch',reason:'unsupported',overlap:'source'});
  assert.equal(calls.length,3);
  for(const span of ['Gặp nhau ở sân An.', 'Nếu có người đăng ký.', 'quà', 'sân An']){
    first={...rejection,quote:span};
    extra=span.endsWith('.')?span:quote;
    assert.equal((await write()).status,'semantic_mismatch',span);
    assert.equal(calls.length,2);
  }
});

test('a separate writing instruction does not force a negation into the letter or cancel a real one',async t=>{
  const context={title:'Thư mời',turns:['Soạn thư mời dự buổi hòa nhạc lúc 7 giờ. Không thu phí.',
    'Không cần xưng tên. Đi thẳng vào nội dung nhé.']};
  let body='Mời dự buổi hòa nhạc lúc 7 giờ. Không thu phí.';
  let reviews=0;
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs:[body,'Trân trọng.']}),()=>{
    reviews++;
    return true;
  }));
  const write=async()=>{
    const {request_digest}=await post({context,confirm:true});
    return post({context,request_digest},path);
  };
  assert.equal((await write()).status,'review_required');
  body='Mời dự buổi hòa nhạc lúc 7 giờ. Thu phí.';
  assert.equal((await write()).errors[0].code,'draft_markers');
  context.turns[1]='Không cần xưng tên khi vào cửa.';
  body='Mời dự buổi hòa nhạc lúc 7 giờ. Không thu phí.';
  assert.equal((await write()).errors[0].code,'draft_markers');
  assert.equal(reviews,1);
});

test('omit the writer line on request, not a negative fact or a required signature',async t=>{
  const opening='Viết thư mời cô Huệ tới đọc sách. Không thu phí. ';
  const context={title:'Thư mời',turns:[]};
  const body='Mời cô Huệ tới đọc sách. Không thu phí.';
  const lines=['Kính gửi cô Huệ,',body,'Trân trọng.'];
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs:lines}),()=>true));
  const write=async instruction=>{
    context.turns=[opening+instruction];
    const {request_digest}=await post({context,confirm:true});
    return post({context,request_digest},path);
  };
  for(const instruction of ['Không ghi tên người gửi.','Không cần ký tên cuối thư nhé.',
    'Ngắn thôi, không ký tên.','Viết gọn, để trống phần tên người viết.']){
    assert.deepEqual((await write(instruction)).draft?.blocks.map(b=>b.text),lines,instruction);
  }
  for(const fact of ['Không ghi tên người gửi lên bì thư.','Không ký tên thay người khác.']){
    assert.equal((await write(fact)).errors[0].code,'draft_markers');
  }
  lines[1]=body.replace('Không thu','Thu');
  assert.equal((await write('Không ghi tên người gửi.')).errors[0].code,'draft_markers');
  lines[1]=body;
  for(const extra of ['Mai Anh','[Họ tên]','…','___','Người gửi:']){
    lines[3]=extra;
    assert.equal((await write('Để trống phần tên người viết.')).draft,undefined,extra);
  }
  lines.pop();
  lines[2]='Trân trọng,\nHải Yến';
  assert.equal((await write('Không ghi tên người gửi.')).reason,'speaker');
  lines[2]='Trân trọng.';
  context.title='Nội quy';
  context.turns=['Nội quy: Ghi mã số vào phiếu. Không ký tên.'];
  const {request_digest}=await post({context,confirm:true});
  lines.splice(0,3,'Ghi mã số vào phiếu.');
  assert.equal((await post({context,request_digest},path)).errors?.[0].code,'draft_markers');
  lines.push('Không ký tên.');
  assert.equal((await post({context,request_digest},path)).status,'review_required');
  context.turns=['Nội quy: Ghi mã số vào phiếu. Không ghi tên người gửi.'];
  const confirmed=await post({context,confirm:true});
  lines.pop();
  assert.equal((await post({context,request_digest:confirmed.request_digest},path)).errors?.[0].code,'draft_markers');
});

test('a writerless draft can retry a mistaken beneficiary once, then needs fresh review',async t=>{
  const context={title:'Thư cảm ơn',turns:['Viết thư cảm ơn cô Đào vì đã tặng giấy cho tổ Sao. Không ghi tên người gửi.']};
  const wrong=['Kính gửi cô Đào,','Tổ Sao xin cảm ơn cô Đào vì đã tặng giấy cho tổ Sao.','Trân trọng.'];
  const neutral=[wrong[0],'Xin cảm ơn cô Đào vì đã tặng giấy cho tổ Sao.',wrong[2]];
  let revised=neutral,review={equivalent:true,issues:[],evidence:[[0],[0],[0]]};
  const calls=[];
  const post=await client(t,{generate:async({input})=>{
    const data=JSON.parse(input);
    calls.push(data);
    return JSON.stringify(data.sources?review:{paragraphs:data.previous?revised:wrong});
  }});
  const {request_digest}=await post({context,confirm:true});
  const write=()=>{calls.length=0;return post({context,request_digest},path);};
  assert.deepEqual((await write()).draft?.blocks.map(b=>b.text),neutral);
  assert.deepEqual(calls[2].paragraphs,neutral);
  assert.deepEqual(calls[2].sources,['Viết thư cảm ơn cô Đào vì đã tặng giấy cho tổ Sao.']);
  review={equivalent:false,issues:['omission'],evidence:[]};
  assert.equal((await write()).reason,'omission');
  assert.equal(calls.length,3);
  for(revised of [wrong,[wrong[0],'Xin cảm ơn cô Đào.',wrong[2]]]){
    assert.equal((await write()).reason,'roles');
    assert.equal(calls.length,2);
  }
});

test('receiving a gift does not authorize speaking on behalf of its recipient',async t=>{
  const context={title:'Thư cảm ơn',turns:[]};
  const request='Soạn thư cảm ơn chị Hạ đã tặng bút cho đội Lá.';
  const body='cảm ơn chị Hạ đã tặng bút cho đội Lá.';
  let line;
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs:[line,'Trân trọng.']}),()=>true));
  const write=async prompt=>{
    context.turns=[prompt];
    const {request_digest}=await post({context,confirm:true});
    return post({context,request_digest},path);
  };
  for(const claim of ['Thay mặt đội Lá','Nhân danh đội Lá','Tôi đại diện cho đội Lá']){
    line=claim+', '+body;
    assert.equal((await write(request)).reason,'roles');
    assert.equal((await write(claim+'. '+request)).status,'review_required');
    assert.equal((await write(claim.replace('Lá','Sen')+'. '+request)).reason,'roles');
  }
  line='Thay mặt đội Lá xin '+body;
  assert.equal((await write('Đừng thay mặt đội Lá. '+request)).reason,'roles');
  line='Xin '+body;
  assert.equal((await write(request)).status,'review_required');
});

test('a request cannot invent a self-reference from the reader’s title',async t=>{
  const context={title:'Tin nhắn',turns:['Nhắn chị Hòa chuyển bản tin cho tổ Lá.']};
  let line='Chị Hòa ơi, chị chuyển bản tin cho tổ Lá giúp em nhé.';
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs:[line]}),()=>true));
  const write=async()=>{
    const {request_digest}=await post({context,confirm:true});
    return post({context,request_digest},path);
  };
  assert.deepEqual(await write(),{code:422,status:'semantic_mismatch',reason:'speaker'});
  context.turns=['Em nhờ chị Hòa chuyển bản tin cho tổ Lá.'];
  assert.equal((await write()).status,'review_required');
  context.turns=['Tôi nhờ chị Hòa chuyển bản tin cho tổ Lá.'];
  assert.equal((await write()).reason,'speaker');
  line='Chị Hòa ơi, chị chuyển bản tin cho tổ Lá giúp tôi nhé.';
  assert.equal((await write()).status,'review_required');
  line='Chị Hòa ơi, chị chuyển bản tin cho tổ Lá nhé.';
  assert.equal((await write()).status,'review_required');
});

test('letter paragraphs separated by line breaks face the same validation as separate blocks',async t=>{
  const context={title:'Thư cảm ơn',turns:['Viết thư cảm ơn nhóm Cau đã trồng cây.']};
  const body='Cảm ơn nhóm Cau đã trồng cây.';
  let line='Kính gửi nhóm Cau,\r\n\r\n'+body+'\nTrân trọng.';
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs:[line]}),()=>true));
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  assert.deepEqual((await write()).draft?.blocks.map(b=>b.text),['Kính gửi nhóm Cau,',body,'Trân trọng.']);
  line='Kính gửi nhóm Cau,\n\nTrân trọng.';
  assert.equal((await write()).errors[0].code,'draft_structure');
  line='Kính gửi nhóm Khác,\n'+body+'\nTrân trọng.';
  assert.equal((await write()).errors[0].code,'draft_recipient');
  line=Array.from({length:13},(_,i)=>body+'x'.repeat(i)).join('\n');
  assert.equal((await write()).errors[0].code,'draft_format');
});

test('letter layout depends on a salutation, not incidental mentions of sending',async t=>{
  const context={title:'Thư mời',turns:['Soạn thư mời dự triển lãm tại sân Gốm.','Bỏ dòng kính gửi nhé.']};
  const body='Trân trọng mời dự triển lãm tại sân Gốm.';
  let paragraphs=[body,'Trân trọng.'];
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs}),()=>true));
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  assert.equal((await write()).status,'review_required');
  paragraphs=['Kính gửi quý vị,',body,'Trân trọng.'];
  assert.equal((await write()).errors[0].code,'draft_recipient');
  paragraphs=['Kính gửi sân Gốm,','Trân trọng.'];
  assert.equal((await write()).errors[0].code,'draft_structure');
});

test('an appointment may repeat the explicit actor and action, never substitute the reader',async t=>{
  const context={title:'Lời nhắn',turns:['Nhắn cô Ly hẹn lấy tập tranh tại sân.','Tôi đến lấy tập tranh từ cô Ly.']};
  let line='Cô Ly ơi, như đã hẹn tôi đến lấy tập tranh tại sân.';
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs:[line]}),()=>true));
  const {request_digest}=await post({context,confirm:true});
  const write=()=>post({context,request_digest},path);
  assert.equal((await write()).status,'review_required');
  line='Hẹn cô Ly đến lấy tập tranh tại sân.';
  assert.equal((await write()).reason,'roles');
});

test('repair only the ambiguous sentence from the conversation before a fresh full check',async t=>{
  const context={title:'Lời nhắn',turns:['Tôi là Bình. Nhắn anh Sơn hẹn lấy vé ở sảnh lúc 9 giờ.',
    'Tôi đến lấy vé từ anh Sơn.']};
  const intro='Tôi là Bình.',bad='Hẹn anh Sơn lấy vé ở sảnh lúc 9 giờ.';
  const good='Tôi đến lấy vé từ anh Sơn ở sảnh lúc 9 giờ.';
  let replacement=good;
  const calls=[];
  const post=await client(t,{generate:async({input})=>{
    const data=JSON.parse(input);
    calls.push(data);
    if(data.sentences)return '{"merge":null}';
    if(data.ambiguous)return JSON.stringify({paragraphs:[replacement]});
    if(data.messages)return JSON.stringify({paragraphs:[intro+' '+bad]});
    return JSON.stringify({equivalent:true,issues:[],evidence:[[0],[1,2]]});
  }});
  const {request_digest}=await post({context,confirm:true});
  const write=()=>{calls.length=0;return post({context,request_digest},path);};
  assert.equal((await write()).draft?.blocks[0].text,intro+' '+good);
  assert.deepEqual(calls[2],{messages:context.turns,ambiguous:bad});
  assert.deepEqual(calls[3].paragraphs,[intro,good]);
  for(replacement of [bad,'Anh Sơn lấy vé ở sảnh lúc 9 giờ.',good.replace('9','8'),good.replace('anh Sơn','anh')]){
    assert.equal((await write()).status,'semantic_mismatch');
    assert.equal(calls.length,3);
  }
});

test('a reviewer can isolate one inverted role, not supply a replacement or authorize it',async t=>{
  const context={title:'Bản ghi công việc',turns:['Ghi lại việc Minh gửi bản in cho cô An lúc 9 giờ. Cô An kiểm tra bản in lúc 9 giờ.']};
  const wrong='Cô An gửi bản in cho Minh lúc 9 giờ.',rest='Cô An kiểm tra bản in lúc 9 giờ.';
  const right='Minh gửi bản in cho cô An lúc 9 giờ.';
  const fault={equivalent:false,issues:['roles'],quote:wrong,evidence:[]};
  let verdict=fault,replacement=right,last={equivalent:true,issues:[],evidence:[[0],[1]]};
  const calls=[];
  const post=await client(t,{generate:async({input})=>{
    calls.push(JSON.parse(input));
    return JSON.stringify([{paragraphs:[wrong,rest]},verdict,{paragraphs:[replacement]},last][calls.length-1]);
  }});
  const {request_digest}=await post({context,confirm:true});
  const write=()=>{calls.length=0;return post({context,request_digest},path);};
  const result=await write();
  assert.equal(result.status,'review_required',JSON.stringify(result));
  assert.deepEqual(result.draft.blocks.map(b=>b.text),[right,rest]);
  assert.deepEqual(calls[2],{messages:context.turns,ambiguous:wrong});
  assert.deepEqual(calls[3].paragraphs,[right,rest]);
  const blocked={code:422,status:'semantic_mismatch',reason:'roles'};
  for(replacement of [wrong,wrong.replace('.', '!'),right.replace('Minh','Nam'),right.replace('9','10')]){
    assert.deepEqual(await write(),blocked);
    assert.equal(calls.length,3);
  }
  replacement=right;
  last={equivalent:true,issues:[],evidence:[[0],[0,1]]};
  replacement='Minh kiểm tra bản in lúc 9 giờ cho cô An.';
  assert.deepEqual(await write(),blocked);
  replacement=right;
  last={equivalent:true,issues:[],evidence:[[1],[1]]};
  assert.equal((await write()).reason,'evidence');
  last={...fault,quote:right};
  assert.deepEqual(await write(),blocked);
  assert.equal(calls.length,4);
  for(verdict of [{...fault,quote:'Cô An'},{...fault,quote:right},{...fault,cut:true},
    {...fault,issues:['roles','omission']},{...fault,equivalent:true},{...fault,evidence:[[0]]}]){
    assert.deepEqual(await write(),blocked);
    assert.equal(calls.length,2);
  }
});

test('a first-person writing request does not make the speaker a beneficiary',async t=>{
  const context={title:'Lời xin lỗi',turns:['Viết giúp tôi lời xin lỗi vì đã đến muộn.']};
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs:['Tôi xin lỗi vì đã đến muộn.']}),()=>true));
  const {request_digest}=await post({context,confirm:true});
  assert.equal((await post({context,request_digest},path)).status,'review_required');
});

test('a collective is not an individual addressee even when the reviewer agrees',async t=>{
  const context={title:'Lời nhắc',turns:['Nhắc nhóm Hoa Mai mang theo bìa cứng.']};
  let line='Hoa Mai ơi, nhớ mang bìa cứng nhé.',reviews=0;
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs:[line]}),()=>{reviews++;return true;}));
  const write=async()=>{
    const {request_digest}=await post({context,confirm:true});
    return post({context,request_digest},path);
  };
  for(line of ['Hoa Mai ơi, nhớ mang bìa cứng nhé.','Gửi Hoa Mai,','Nhớ mang bìa cứng. Hoa Mai ơi!',
    'Hoa Mai nhớ mang bìa cứng nhé.','Hoa Mai, mang theo bìa cứng.']){
    assert.deepEqual(await write(),{code:422,status:'semantic_mismatch',reason:'roles'});
  }
  context.turns=['Viết lời nhắn cho đội Đá chuyển tài liệu.'];
  line='Đá ơi, nhớ chuyển tài liệu.'.normalize('NFD');
  assert.equal((await write()).reason,'roles');
  assert.equal(reviews,0);
  for(line of ['Đội Đá ơi, nhớ chuyển tài liệu.','Nhớ chuyển tài liệu nhé.']){
    assert.equal((await write()).status,'review_required');
  }
  context.turns=['Nhắn chị Đá chuyển tài liệu cho đội Đá.'];
  line='Đá ơi, nhớ chuyển tài liệu cho đội Đá.';
  assert.equal((await write()).status,'review_required');
  context.turns=['Nhắn một người trong nhóm bạn chuyển tài liệu.'];
  line='Bạn chuyển tài liệu nhé.';
  assert.equal((await write()).status,'review_required');
});

test('a beneficiary mentioned twice is not a writer even outside a letter',async t=>{
  const context={title:'Lời cảm ơn',turns:['Cảm ơn chị Nga đã tặng sách cho tổ Mơ và gửi tranh cho tổ Mơ.']};
  const line='Tổ Mơ xin cảm ơn chị Nga đã tặng sách và gửi tranh cho tổ Mơ.';
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs:[line]}),()=>true));
  const write=async()=>{
    const {request_digest}=await post({context,confirm:true});
    return post({context,request_digest},path);
  };
  assert.deepEqual(await write(),{code:422,status:'semantic_mismatch',reason:'roles'});
  context.turns.push('Người gửi là tổ Mơ.');
  assert.equal((await write()).status,'review_required');
});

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
      {merge:null},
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
  assert.deepEqual(inputs[4].sources,[prompt,message]);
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
  recipient='đội M';
  assert.equal((await write()).errors[0].code,'draft_recipient');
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
    const {sources,paragraphs,sentences}=JSON.parse(input);
    if(sentences)return '{"merge":null}';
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
test('merge only a repeated event and review the new sentence against the original turns',async t=>{
  const context={title:'Lời nhắn',turns:['Tôi là Hoa. Nhắn chị Lan hẹn lấy sách ở sân lúc 9 giờ.',
    'Tôi đến nhận sách từ chị Lan. Không gửi qua bưu điện.']};
  const first='Tôi là Hoa.',last='Không gửi qua bưu điện.';
  const split=['Chị Lan ơi, hẹn lấy sách ở sân lúc 9 giờ.','Tôi đến nhận sách từ chị Lan.'];
  const combined='Chị Lan ơi, tôi đến nhận sách từ chị ở sân lúc 9 giờ.';
  const inputs=[];
  const post=await client(t,{generate:async({input})=>{
    inputs.push(JSON.parse(input));
    return JSON.stringify([
      {paragraphs:[[first,...split].join(' '),last]},
      {merge:[1,combined]},
      {equivalent:true,issues:[],evidence:[[0],[1,2],[3]]}
    ][inputs.length-1]);
  }});
  const {request_digest}=await post({context,confirm:true});
  const res=await post({context,request_digest},path);
  assert.equal(res.status,'review_required');
  assert.deepEqual(res.draft.blocks.map(b=>b.text),[first+' '+combined,last]);
  assert.equal(inputs.length,3);
  assert.deepEqual(inputs[1],{sentences:[first,...split,last]});
  assert.deepEqual(inputs[2].sources,context.turns.flatMap(t=>t.split(/(?<=\.) /)));
  assert.deepEqual(inputs[2].paragraphs,[first,combined,last]);
});

test('merge only repeated clauses inside a single sentence without changing the verified time',async t=>{
  const context={title:'Thông báo',turns:['Hẹn trồng cây tại sân lúc 7 giờ.','Đội Sao sẽ trực tiếp trồng cây.']};
  const repeated='Hẹn trồng cây tại sân lúc 7 giờ, Đội Sao sẽ trực tiếp trồng cây.';
  const compact='Đội Sao sẽ trực tiếp trồng cây tại sân lúc 7 giờ.';
  const post=await client(t,{generate:async({input})=>{
    const data=JSON.parse(input);
    if(data.messages)return JSON.stringify({paragraphs:[repeated]});
    if(data.sentences)return JSON.stringify({merge:[0,compact]});
    return JSON.stringify({equivalent:true,issues:[],evidence:[[0,1]]});
  }});
  const {request_digest}=await post({context,confirm:true});
  const res=await post({context,request_digest},path);
  assert.equal(res.draft.blocks[0].text,compact);
});

test('merge candidate must not drop a named party stated in both turns',async t=>{
  const context={title:'Lời nhắn',turns:['Nhắn cô Lệ hẹn lấy sổ tại sân.','Tôi sẽ tới nhận sổ từ cô Lệ.']};
  const post=await client(t,{generate:async({input})=>{
    const data=JSON.parse(input);
    if(data.messages)return JSON.stringify({paragraphs:['Cô Lệ ơi, hẹn lấy sổ tại sân. Tôi tới nhận sổ từ cô Lệ.']});
    if(data.sentences)return JSON.stringify({merge:[0,'Tôi sẽ tới nhận sổ tại sân.']});
    return JSON.stringify({equivalent:true,issues:[],evidence:[[0,1]]});
  }});
  const {request_digest}=await post({context,confirm:true});
  assert.deepEqual(await post({context,request_digest},path),{code:422,status:'semantic_mismatch',reason:'omission'});
});

test('a name repeated in a removal instruction is not required in the final prose',async t=>{
  const context={title:'Lời nhắn',turns:['Nhắn cô An hẹn nhận ảnh.','Bỏ tên cô An, người nhận là cô Bình.']};
  const line='Cô Bình ơi, hẹn nhận ảnh nhé.';
  const post=await client(t,simulatedReview(()=>JSON.stringify({paragraphs:[line]}),()=>true));
  const {request_digest}=await post({context,confirm:true});
  assert.equal((await post({context,request_digest},path)).status,'review_required');
});

test('merge candidate cannot bypass checks or start a loop',async t=>{
  const context={title:'Thông báo',turns:['Hẹn nộp kế hoạch lúc 8 giờ.','Gửi kế hoạch trừ phụ lục.']};
  const lines=['Nộp kế hoạch lúc 8 giờ.','Gửi kế hoạch trừ phụ lục.'];
  const combined='Nộp kế hoạch trừ phụ lục lúc 8 giờ.';
  for(const [merge,expected] of [
    [[0,combined],3],[[1,combined],2],[[0,lines.join(' ')],2],
    [[0,'Nộp kế hoạch lúc 7 giờ.'],2],[[0,'Nộp kế hoạch lúc 8 giờ.'],2]
  ]){
    let calls=0;
    const post=await client(t,{generate:async()=>JSON.stringify(++calls===1?{paragraphs:lines}:
      calls===2?{merge}:{equivalent:false,issues:['duplicate'],evidence:[]})});
    const {request_digest}=await post({context,confirm:true});
    const result=await post({context,request_digest},path);
    assert.equal(calls,expected);
    assert.equal(result.status,'semantic_mismatch');
    assert.doesNotMatch(JSON.stringify(result),/merge|kế hoạch|phụ lục/);
  }
});

test('distinct actions on the same object retain their own times, exception and negation',async t=>{
  const lines=['Gửi bản in lúc 8 giờ, trừ phụ lục.','Thu bản in lúc 10 giờ.','Không thu bản gốc.'];
  const context={title:'Thông báo',turns:lines};
  let calls=0;
  const post=await client(t,{generate:async()=>JSON.stringify(++calls===1?{paragraphs:lines}:
    calls===2?{merge:null}:{equivalent:true,issues:[],evidence:[[0],[1],[2]]})});
  const {request_digest}=await post({context,confirm:true});
  const result=await post({context,request_digest},path);
  assert.deepEqual(result.draft.blocks.map(b=>b.text),lines);
  assert.equal(calls,3);
});

test('a proposed merge never reaches the client after a failed second opinion',async t=>{
  const context={title:'Lời nhắn',turns:['Nhắn tổ Lam nhận tranh.','Tổ Lam là bên nhận.']};
  const proposal='Tổ Lam gửi tranh cho nhóm khác.';
  let calls=0;
  const post=await client(t,{generate:async()=>JSON.stringify([
    {paragraphs:['Tổ Lam nhận tranh.','Tổ Lam là bên nhận.']},
    {merge:[0,proposal]},
    {equivalent:false,issues:['roles'],evidence:[]}
  ][calls++])});
  const {request_digest}=await post({context,confirm:true});
  const result=await post({context,request_digest},path);
  assert.deepEqual(result,{code:422,status:'semantic_mismatch',reason:'roles'});
  assert.equal(calls,3);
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
