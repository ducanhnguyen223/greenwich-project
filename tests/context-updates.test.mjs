import test from 'node:test';
import assert from 'node:assert/strict';
import {intake} from '../src/ai/intake.ts';
import {flexibleDraft} from '../src/ai/flexible-draft.ts';

const ai=result=>({generate:async()=>JSON.stringify(result)});
const hour=(event,quote)=>({key:'time',quote,event});
const notice=facts=>ai({type:'document',title:'Thông báo',quotes:[],facts});
const update=facts=>ai({type:'update',facts});

test('one label can describe two contributions together without forcing a choice',async()=>{
  const parts=['tặng truyện cho lớp Nắng','chuẩn bị bút màu cho lớp Nắng'];
  const facts=parts.map(quote=>({key:'việc đã làm',quote}));
  const both=parts.join(' và ');
  const prompt='Viết lời cảm ơn cô Lý vì đã '+both+'.';
  const first=await intake({prompt},ai({type:'document',title:'Lời cảm ơn',quotes:[],facts:facts.toReversed()}));
  assert.equal(first.next,'confirm');
  assert.deepEqual(first.details,{'việc đã làm':both});
  const {request_digest}=await intake({context:first.context,confirm:true});
  const body='Cảm ơn cô Lý vì đã '+both+'.';
  const result=await flexibleDraft({context:first.context,request_digest},{generate:async({input})=>{
    const data=JSON.parse(input);
    if(data.sources)return JSON.stringify({equivalent:true,issues:[],evidence:[[0]]});
    assert.deepEqual(data.messages,[prompt]);
    return JSON.stringify({paragraphs:[body]});
  }});
  assert.equal(result.draft.blocks[0].text,body);
  const start=await intake({prompt:'Nhắn mọi người mang theo dụng cụ.'},notice([]));
  const message='Nhớ mang theo kéo nhỏ và băng giấy.';
  const next=await intake({context:start.context,message},update(['kéo nhỏ','băng giấy'].map(quote=>({key:'vật dụng',quote}))));
  assert.equal(next.next,'confirm');
  assert.equal(next.details['vật dụng'],'kéo nhỏ và băng giấy');
  assert.deepEqual(next.context.turns,[start.context.turns[0],message]);
  assert.equal((await intake({context:next.context,confirm:true})).next,'confirmed');
});

test('alternatives and scalar conflicts still require an explicit choice',async()=>{
  for(const [key,a,b,lead,join] of [
    ['vật dụng','kéo nhỏ','băng giấy','Mang theo','hoặc'],
    ['vật dụng','bút chì','bút mực','Chọn một trong hai loại','và'],
    ['room','sân Đá','sân Mây','Gặp tại','và'],
    ['địa điểm','quầy Trúc','quầy Sen','Hẹn ở','và'],
    ['số lượng','10 hộp','15 hộp','Số lượng ghi là','và'],
    ['tên cuối văn bản','Mai Ly','Mai Hương','Ký tên','và'],
    ['time','8 giờ sáng','9 giờ sáng','Tới lúc','và']
  ]){
    const prompt=[lead,a,join,b].join(' ')+'.';
    const r=await intake({prompt},notice([a,b].map(quote=>({key,quote}))));
    assert.equal(r.next,'choose',prompt);
    assert.deepEqual(r.options,[a,b]);
    assert.equal((await intake({context:r.context,confirm:true})).status,'invalid_input');
  }
});

test('an inferred heading alone cannot make a time choice into a meeting',async()=>{
  const provider=ai({type:'document',title:'Thông báo họp',quotes:[],facts:[]});
  const a=await intake({prompt:'Nhắn nhóm Cam tới nhà văn hóa lúc 14 giờ hoặc 15 giờ.'},provider);
  assert.equal(a.next,'choose');
  assert.doesNotMatch(a.question,/họp/iu);
  const b=await intake({context:a.context,pick:'15 giờ'});
  assert.equal(b.next,'confirm');
  assert.equal(b.details.time,'15 giờ');
  const meeting=await intake({prompt:'Mời nhóm Cam họp lúc 14 giờ hoặc 15 giờ.'},provider);
  assert.equal(meeting.next,'choose');
  assert.equal((await intake({context:meeting.context,pick:'14 giờ'})).next,'clarify');
});

test('a meeting room is a place, not a reason to collapse separate tasks into one meeting',async()=>{
  const prompt='Thông báo chuyển sách tới phòng họp A lúc 8 giờ và nhận lại sách tại phòng họp B lúc 16 giờ.';
  const facts=[hour('chuyển sách','8 giờ'),hour('nhận lại sách','16 giờ'),
    ...['phòng họp A','phòng họp B'].map(quote=>({key:'room',quote}))];
  const a=await intake({prompt},notice(facts));
  assert.equal(a.next,'confirm');
  assert.deepEqual(a.details,{'Giờ chuyển sách':'8 giờ','Giờ nhận lại sách':'16 giờ',
    'Địa điểm chuyển sách':'phòng họp A','Địa điểm nhận lại sách':'phòng họp B'});
  const {request_digest}=await intake({context:a.context,confirm:true});
  assert.ok(request_digest);
  const choice=await intake({prompt:'Nhắn mang sách tới phòng họp A lúc 8 giờ hoặc 9 giờ.'},notice([]));
  assert.equal(choice.next,'choose');
  assert.doesNotMatch(choice.question,/họp/u);
});

test('a notice about a room needs no meeting date, but a meeting in that room still does',async()=>{
  const notice=await intake({prompt:'Thông báo: Phòng họp A tạm đóng cửa.'.normalize('NFD')});
  assert.equal(notice.next,'confirm');
  assert.deepEqual(notice.plan.missing,[]);
  assert.equal((await intake({prompt:'Thông báo sửa đèn phòng họp A.'})).title,'Thông báo');
  const meeting=await intake({prompt:'Mời cả đội họp ở phòng họp B lúc 9 giờ.'});
  assert.equal(meeting.next,'clarify');
  assert.deepEqual(meeting.plan.missing,['ngày họp']);
  assert.equal(meeting.details.room,'phòng họp B');
});

test('a genre word inside a follow-up is not a topic switch; a real switch remains isolated',async()=>{
  const prompt='Nhắn tổ Đào mang mẫu tới xưởng lúc 8 giờ sáng thứ tư.';
  const message='Nhớ thông báo cả việc nhận lại mẫu lúc 4 giờ chiều cùng ngày.';
  const a=await intake({prompt},ai({type:'document',title:'Lời nhắn',quotes:[],
    facts:[hour('mang mẫu','8 giờ sáng thứ tư'),{key:'người nhận',quote:'tổ Đào'}]}));
  const old=await intake({context:a.context,confirm:true});
  let calls=0;
  const classify=response=>({generate:async({input})=>{
    calls++;
    assert.doesNotMatch(input,/tổ Đào|tới xưởng|8 giờ sáng/);
    return JSON.stringify(response);
  }});
  const b=await intake({context:a.context,message},classify({type:'update',facts:[
    hour('nhận lại mẫu','lúc 4 giờ chiều cùng ngày'),{key:'date',quote:'cùng ngày'}]}));
  assert.equal(b.next,'confirm');
  assert.equal(b.title,a.title);
  assert.deepEqual(b.details,{'Giờ mang mẫu':'8 giờ sáng',date:'thứ tư','người nhận':'tổ Đào','Giờ nhận lại mẫu':'4 giờ chiều'});
  const {context}=b;
  assert.deepEqual(context.turns,[prompt,message]);
  assert.equal((await flexibleDraft({context,request_digest:old.request_digest})).status,'needs_confirmation');
  const other='Còn thông báo tuyển người thì sao?';
  assert.deepEqual(await intake({context:a.context,message:other},classify({type:'new_request'})),
    {status:'new_request',request:other});
  assert.equal(calls,2);
  for(const next of ['Soạn thông báo mới cho lớp.', 'Đổi ý, viết thư khác.', 'Viết hợp đồng thuê nhà.']){
    assert.deepEqual(await intake({context:a.context,message:next},classify({type:'update',facts:[]})),
      {status:'new_request',request:next});
  }
  assert.equal(calls,2);
});

test('show literal clock mentions missing from the model summary without inventing events',async()=>{
  const prompt='Nhắn đội Trà đón khách lúc 7 giờ và khai mạc lúc 8 giờ. Hoạt động kéo dài 2 giờ.';
  for(const facts of [[],[hour('đón khách','7 giờ')]]){
    const a=await intake({prompt},notice(facts));
    assert.equal(a.next,'confirm');
    const summary=Object.values(a.details).join(' ');
    assert.match(summary,/7 giờ/);
    assert.match(summary,/8 giờ/);
    assert.doesNotMatch(summary,/2 giờ/);
    assert.equal(summary.match(/7 giờ/g).length,1);
    assert.equal(a.details['Giờ khai mạc'],undefined);
  }
  const choice=await intake({prompt:'Hẹn gặp lúc 7 giờ hoặc 8 giờ, chưa quyết định.'},notice([]));
  assert.equal(choice.next,'choose');
  assert.deepEqual(choice.options,['7 giờ','8 giờ']);
  assert.equal((await intake({context:choice.context,confirm:true})).status,'invalid_input');
});

test('choosing between literal clocks only changes the drafting copy, not other facts',async()=>{
  const prompt='Nhắn cả tổ ghé phòng tranh lúc 7 giờ hoặc lúc 10 giờ thứ ba. Không mang đồ ăn.';
  const a=await intake({prompt},notice([]));
  for(const pick of ['7 giờ','10 giờ']){
    const {context,details}=await intake({context:a.context,pick});
    assert.equal(details.time,pick);
    assert.deepEqual(context.turns,[prompt,{pick}]);
    const {request_digest}=await intake({context,confirm:true});
    const out=await flexibleDraft({context,request_digest});
    assert.equal(out.draft?.blocks[0].text,prompt.replace('7 giờ hoặc lúc 10 giờ',pick));
  }
});

test('literal summaries do not resurrect explicitly retracted times',async()=>{
  const a=await intake({prompt:'Nhắn An tới lúc 8 giờ.'},notice([{key:'time',quote:'8 giờ'}]));
  const b=await intake({context:a.context,message:'Không phải 8 giờ.'},update([]));
  assert.equal(b.next,'clarify');
  assert.doesNotMatch(JSON.stringify(b.details),/8 giờ/);
  const c=await intake({context:b.context,message:'10 giờ.'},update([{key:'time',quote:'10 giờ'}]));
  assert.deepEqual(c.details,{time:'10 giờ'});
});

test('a single explicit appointment answers a missing-time prompt but a duration does not',async()=>{
  const ask=ai({type:'document',title:'Lời nhắn',quotes:[],facts:[],plan:{
    outline:['Thời gian'],missing:['time'],optional:[],sourceRequired:false,question:'Hẹn lúc mấy giờ?'}});
  const appointment=await intake({prompt:'Nhắn cả đội tập trung lúc 8 giờ sáng.'},ask);
  assert.equal(appointment.next,'confirm');
  assert.deepEqual(appointment.details,{time:'8 giờ sáng'});
  for(const text of ['Tập trong 2 giờ.','Không tập trung lúc 8 giờ.','Tập trung lúc 26 giờ.']){
    const absent=await intake({prompt:'Nhắn cả đội: '+text},ask);
    assert.equal(absent.next,'clarify');
    assert.equal(absent.details.time,undefined);
  }
});

test('a later pair of alternatives cannot silently leave an earlier conflicting time in the draft',async()=>{
  const a=await intake({prompt:'Nhắn Mai tới lúc 8 giờ.'},notice([{key:'time',quote:'8 giờ'}]));
  const b=await intake({context:a.context,message:'Có thể tới lúc 8 giờ hoặc 9 giờ.'},update([]));
  const {context}=await intake({context:b.context,pick:'9 giờ'});
  const {request_digest}=await intake({context,confirm:true});
  assert.equal((await flexibleDraft({context,request_digest})).status,'reconcile_changes');
});

test('distinct actions retain their clocks across turns and reach the confirmed draft together',async()=>{
  const prompt='Nhắn nhóm: treo tranh lúc 8 giờ sáng thứ ba. Không treo bản gốc.';
  const message='Bổ sung: tháo tranh lúc 5 giờ chiều cùng ngày.';
  const a=await intake({prompt},notice([hour('treo tranh','8 giờ sáng thứ ba')]));
  const b=await intake({context:a.context,message},update([hour('tháo tranh','5 giờ chiều')]));
  assert.equal(b.next,'confirm');
  assert.deepEqual(b.details,{'Giờ treo tranh':'8 giờ sáng',date:'thứ ba','Giờ tháo tranh':'5 giờ chiều'});
  assert.equal(b.question,undefined);
  const {context}=b;
  const {request_digest}=await intake({context,confirm:true});
  const out=await flexibleDraft({context,request_digest});
  assert.deepEqual(out.draft.blocks.map(b=>b.text),[prompt,message]);
  context.annotations[1].facts[0].event='treo tranh';
  assert.equal((await intake({context,confirm:true})).status,'invalid_input');
});

test('a repeated clock without an action never competes with the same grounded clock in that turn',async()=>{
  const prompt='Nhờ tổ Muối gửi bản thảo lúc 9 giờ sáng thứ tư.';
  const message='Nhận góp ý lúc 3 giờ chiều cùng ngày.';
  const pairs=(action,clock,day)=>[
    [{key:'time',quote:clock},hour(action,clock+' '+day)],
    [hour(action,clock),{key:'giờ',quote:clock+' '+day}]
  ];
  for(const first of pairs('gửi bản thảo','9 giờ sáng','thứ tư')){
    const a=await intake({prompt},notice(first));
    for(const second of pairs('Nhận góp ý','3 giờ chiều','cùng ngày')){
      const b=await intake({context:a.context,message},update(second));
      assert.equal(b.next,'confirm');
      assert.deepEqual(b.details,{'Giờ gửi bản thảo':'9 giờ sáng',date:'thứ tư','Giờ Nhận góp ý':'3 giờ chiều'});
      assert.deepEqual(b.context.annotations.map(a=>a.facts),[first,second]);
      assert.equal((await intake({context:b.context,confirm:true})).next,'confirmed');
    }
    const c=await intake({context:a.context,message:'Gửi bản thảo lúc 10 giờ sáng.'},
      update([{key:'time',quote:'10 giờ sáng'},hour('Gửi bản thảo','10 giờ sáng')]));
    assert.equal(c.next,'choose');
  }
});

test('recover only a unique literal event when the model drops an aspect word',async()=>{
  const prompt='Nhắn nhóm Mai gửi mẫu lúc 8 giờ sáng.';
  const a=await intake({prompt},notice([hour('gửi mẫu','8 giờ sáng')]));
  const reply=update([hour('chị Hạ phản hồi','3 giờ chiều')]);
  const message='Bổ sung chị Hạ sẽ phản hồi lúc 3 giờ chiều.';
  const b=await intake({context:a.context,message},reply);
  assert.equal(b.next,'confirm');
  assert.deepEqual(b.details,{'Giờ gửi mẫu':'8 giờ sáng','Giờ chị Hạ sẽ phản hồi':'3 giờ chiều'});
  assert.equal(b.context.annotations[1].facts[0].event,'chị Hạ sẽ phản hồi');
  assert.deepEqual(b.context.turns,[prompt,message]);
  const first=await intake({prompt:message},notice([hour('chị Hạ phản hồi','3 giờ chiều')]));
  assert.equal(first.context.annotations[0].facts[0].event,'chị Hạ sẽ phản hồi');
  for(const text of ['chị Hạ chưa phản hồi','chị Hạ không phản hồi','chị Hạ sẽ không phản hồi',
    'chị Thu sẽ phản hồi','chị Hạ đã phản hồi, chị Hạ sẽ phản hồi','chị Hạ. Sẽ phản hồi']){
    await assert.rejects(intake({context:a.context,message:text+' lúc 3 giờ chiều.'},reply),{code:'invalid_response'});
  }
  await assert.rejects(intake({context:a.context,message},update([hour('chị Hạ phản hồi','4 giờ chiều')])),
    {code:'invalid_response'});
});

test('recover a missing first event from only its clock clause, never overwrite the old turn',async()=>{
  const prompt='Nhắn tổ Cam: gửi bài lúc 7 giờ sáng. Không đính kèm ảnh.';
  const message='Nhận kết quả lúc 5 giờ chiều.';
  const a=await intake({prompt},notice([{key:'time',quote:'7 giờ sáng'}]));
  const old=structuredClone(a.context.annotations[0]);
  const response={type:'update',facts:[hour('Nhận kết quả','5 giờ chiều')],previousEvent:'gửi bài'};
  let input;
  const b=await intake({context:a.context,message},{generate:async req=>{
    input=JSON.parse(req.input);
    return JSON.stringify(response);
  }});
  assert.equal(input.previousClock,'Nhắn tổ Cam: gửi bài lúc 7 giờ sáng');
  assert.ok(!JSON.stringify(input).includes('đính kèm'));
  assert.deepEqual(b.context.annotations[0],old);
  assert.deepEqual(b.details,{'Giờ gửi bài':'7 giờ sáng','Giờ Nhận kết quả':'5 giờ chiều'});
  assert.equal((await intake({context:b.context,confirm:true})).next,'confirmed');
  await assert.rejects(intake({context:a.context,message},ai({...response,previousEvent:'trao giải'})),{code:'invalid_response'});
  const c=await intake({context:a.context,message:'Hay là lúc 5 giờ chiều?'},update([{key:'time',quote:'5 giờ chiều'}]));
  assert.equal(c.next,'choose');
});

test('a Vietnamese event label only counts if the action occurs in that clock clause',async()=>{
  const prompt='Nhắn đội nộp bản vẽ lúc 8 giờ sáng.';
  const message='Nhớ đến nhận lại bản vẽ lúc 3 giờ chiều.';
  for(const key of ['giờ nộp bản vẽ','thời gian nộp','giờ hoạt động khác']){
    const a=await intake({prompt},notice([{key,quote:'8 giờ sáng'}]));
    const b=await intake({context:a.context,message},update([hour('nhận lại bản vẽ','3 giờ chiều')]));
    assert.equal(b.next,key.includes('nộp')?'confirm':'choose');
  }
});

test('keep separate places for separate timed events, not competing locations for one event',async()=>{
  const room=quote=>({key:'room',quote});
  const prompt='Nhắn tổ Sen mang tranh tới sân Trúc lúc 8 giờ sáng.';
  const message='Nhớ báo thêm việc lấy lại tranh ở quầy Đào lúc 4 giờ chiều.';
  const first=[room('sân Trúc'),hour('mang tranh','8 giờ sáng')];
  const second=[hour('lấy lại tranh','4 giờ chiều'),room('quầy Đào')];
  const a=await intake({prompt},notice(first));
  const b=await intake({context:a.context,message},update(second));
  const joined=await intake({prompt:prompt+' '+message},notice([...first,...second]));
  for(const result of [b,joined]){
    assert.equal(result.next,'confirm');
    assert.deepEqual(result.details,{'Giờ mang tranh':'8 giờ sáng','Giờ lấy lại tranh':'4 giờ chiều',
      'Địa điểm mang tranh':'sân Trúc','Địa điểm lấy lại tranh':'quầy Đào'});
    assert.equal((await intake({context:result.context,confirm:true})).next,'confirmed');
  }
  const later=await intake({context:b.context,message:'Đổi giờ lấy lại tranh sang 5 giờ chiều.'},update([]));
  assert.equal(later.details['Địa điểm lấy lại tranh'],'quầy Đào');
  assert.equal(later.details['Giờ lấy lại tranh'],'5 giờ chiều');
  const different=await intake({context:b.context,message:'Đổi sang sân Mây.'},update([room('sân Mây')]));
  assert.notEqual(different.next,'confirm');
  for(const text of ['Hoặc ở quầy Đào.', 'Lấy lại tranh lúc 4 giờ chiều. Địa điểm là quầy Đào.']){
    const result=await intake({context:a.context,message:text},update(text.startsWith('Hoặc')?
      [room('quầy Đào')]:[hour('Lấy lại tranh','4 giờ chiều'),room('quầy Đào')]));
    assert.equal(result.next,'choose');
  }
});

test('keep original event casing in summaries and questions while matching edits without case',async()=>{
  const prompt='Nhắn tổ Sen: gặp cô Vân lúc 8 giờ sáng, tới sân Đá lúc 2 giờ chiều.';
  const a=await intake({prompt},notice([hour('gặp cô Vân','8 giờ sáng'),hour('tới sân Đá','2 giờ chiều')]));
  assert.deepEqual(a.details,{'Giờ gặp cô Vân':'8 giờ sáng','Giờ tới sân Đá':'2 giờ chiều'});
  const b=await intake({context:a.context,message:'Đổi sang 9 giờ sáng.'},update([]));
  assert.match(b.question,/gặp cô Vân.*tới sân Đá/);
  const c=await intake({context:b.context,message:'Gặp cô vân.'},update([]));
  assert.deepEqual(c.details,{'Giờ gặp cô Vân':'9 giờ sáng','Giờ tới sân Đá':'2 giờ chiều'});
});

test('a targeted clock edit preserves the other event; an unscoped edit asks which event',async()=>{
  const prompt='Thông báo: mở cửa lúc 7 giờ, đóng cửa lúc 18 giờ.';
  const a=await intake({prompt},notice([hour('mở cửa','7 giờ'),hour('đóng cửa','18 giờ')]));
  const old=await intake({context:a.context,confirm:true});
  const unclear=await intake({context:a.context,message:'Đổi sang 19 giờ.'},update([{key:'time',quote:'19 giờ'}]));
  assert.equal(unclear.next,'clarify');
  assert.match(unclear.question,/mở cửa.*đóng cửa/);
  assert.equal((await intake({context:unclear.context,confirm:true})).status,'invalid_input');
  const short=await intake({context:unclear.context,message:'Đóng cửa.'},update([]));
  assert.equal(short.next,'confirm');
  assert.equal(short.details['Giờ đóng cửa'],'19 giờ');
  assert.deepEqual(Object.keys(short.details),['Giờ mở cửa','Giờ đóng cửa']);
  for(const base of [a,unclear]){
    const changed=await intake({context:base.context,message:'Đổi giờ đóng cửa sang 19 giờ.'},
      update([hour('đóng cửa','19 giờ')]));
    assert.equal(changed.next,'confirm');
    assert.deepEqual(changed.details,{'Giờ mở cửa':'7 giờ','Giờ đóng cửa':'19 giờ'});
    const {context}=changed;
    assert.equal((await flexibleDraft({context,request_digest:old.request_digest})).status,'needs_confirmation');
    const {request_digest}=await intake({context,confirm:true});
    const out=await flexibleDraft({context,request_digest});
    assert.deepEqual(out.draft.blocks.map(b=>b.text),['mở cửa lúc 7 giờ, đóng cửa lúc 19 giờ.']);
  }
});

test('a targeted change missing a daypart asks for that detail, not which action again',async()=>{
  const prompt='Thông báo: đón khách lúc 8 giờ sáng, kết thúc lúc 3 giờ chiều.';
  const a=await intake({prompt},notice([hour('đón khách','8 giờ sáng'),hour('kết thúc','3 giờ chiều')]));
  const unclear=await intake({context:a.context,message:'Đổi giờ kết thúc sang 4 giờ.'},update([]));
  assert.equal(unclear.next,'clarify');
  assert.match(unclear.question,/buổi/);
  const fixed=await intake({context:unclear.context,message:'4 giờ chiều.'},update([{key:'time',quote:'4 giờ chiều'}]));
  assert.equal(fixed.next,'confirm');
  assert.deepEqual(fixed.details,{'Giờ đón khách':'8 giờ sáng','Giờ kết thúc':'4 giờ chiều'});
  const short=await intake({context:unclear.context,message:'Chiều.'},update([]));
  assert.equal(short.next,'confirm');
  assert.deepEqual(short.details,fixed.details);
});

test('pair clocks inside one request but keep one-event alternatives and repairs distinct',async()=>{
  const first=hour('đón khách','7 giờ'),second=hour('khai mạc','8 giờ');
  const prompt='Thông báo: đón khách lúc 7 giờ, khai mạc lúc 8 giờ.';
  const a=await intake({prompt},notice([first,second]));
  assert.deepEqual(a.details,{'Giờ đón khách':'7 giờ','Giờ khai mạc':'8 giờ'});
  assert.equal(a.next,'confirm');
  const joined=await intake({prompt:prompt.replace(',',' và')},notice([first,second]));
  assert.deepEqual(joined.details,a.details);
  const swapped=await intake({prompt:prompt.replace(',',' và')},notice([
    {...first,event:'khai mạc'},{...second,event:'đón khách'}]));
  assert.equal(swapped.next,'choose');
  const duplicate=await intake({prompt:'Thông báo: đón khách lúc 7 giờ, đón khách lúc 8 giờ.'},
    notice([first,{...first,quote:'8 giờ'}]));
  assert.equal(duplicate.next,'choose');
  for(const facts of [[first,{...second,event:'đón khách'}],[{...first,event:'khai mạc'},second]]){
    const ambiguous=await intake({prompt},notice(facts));
    assert.equal(ambiguous.next,'choose');
  }
  const alternative=await intake({prompt:prompt.replace(',',' hoặc')},notice([first,second]));
  assert.equal(alternative.next,'choose');
  const b=await intake({prompt:'Thông báo: đón khách lúc 7 giờ.'},notice([first]));
  const change=await intake({context:b.context,message:'Đổi sang 8 giờ.'},update([{key:'time',quote:'8 giờ'}]));
  assert.deepEqual(change.details,{time:'8 giờ'});
  await assert.rejects(intake({context:b.context,message:'Lúc 8 giờ.'},update([second])),{code:'invalid_response'});
});

test('changing a time may repeat the unchanged day but cannot silently replace another fact',async()=>{
  const stub=value=>({generate:async()=>JSON.stringify(value)});
  const prompt='Tôi là Vân, nhắn cô Hà xin đổi lịch sang 4 giờ chiều thứ sáu tại phòng Lam.';
  const a=await intake({prompt},stub({type:'document',title:'Tin nhắn',quotes:[],
    facts:[{key:'giờ',quote:'4 giờ chiều'},{key:'ngày',quote:'thứ sáu'}]}));
  for(const day of ['thứ sáu','thứ bảy']){
    const b=await intake({context:a.context,message:'Đổi sang 5 giờ chiều '+day+'.'},
      stub({type:'update',facts:[{key:'giờ',quote:'5 giờ chiều'}]}));
    if(day==='thứ sáu')assert.equal(b.next,'confirm');
    else assert.deepEqual(b.options,['4 giờ chiều','5 giờ chiều']);
    const {context}=day==='thứ sáu'?b:await intake({context:b.context,pick:'5 giờ chiều'});
    const {request_digest}=await intake({context,confirm:true});
    const out=await flexibleDraft({context,request_digest});
    if(day==='thứ bảy')assert.equal(out.status,'reconcile_changes');
    else{
      assert.equal(out.status,'review_required');
      assert.equal(out.draft.blocks[0].text,prompt.replace('4 giờ','5 giờ'));
    }
  }
});

test('different quote boundaries for the same day do not duplicate it in a corrected draft',async()=>{
  const stub=value=>({generate:async()=>JSON.stringify(value)});
  const prompt='Hẹn ở xưởng lúc 3 giờ chiều thứ tư.';
  const a=await intake({prompt},stub({type:'document',title:'Tin nhắn',quotes:[],
    facts:[{key:'time',quote:'3 giờ chiều'},{key:'date',quote:'thứ tư'}]}));
  assert.equal(a.details.date,'thứ tư');
  const b=await intake({context:a.context,message:'Đổi sang 6 giờ chiều thứ tư.'},
    stub({type:'update',facts:[{key:'time',quote:'6 giờ chiều thứ tư'}]}));
  assert.equal(b.next,'confirm');
  const {context}=b;
  const {request_digest}=await intake({context,confirm:true});
  const out=await flexibleDraft({context,request_digest});
  assert.equal(out.draft.blocks[0].text,'Hẹn ở xưởng lúc 6 giờ chiều thứ tư.');
});

test('a clock under a Vietnamese time label is not a second schedule when the next turn uses time',async()=>{
  const stub=value=>({generate:async()=>JSON.stringify(value)});
  const prompt='Nhắn cả nhóm gặp lúc 4 giờ chiều thứ bảy.';
  const a=await intake({prompt},stub({type:'document',title:'Tin nhắn',quotes:[],
    facts:[{key:'thời gian',quote:'4 giờ chiều thứ bảy'}],
    plan:{outline:['Hẹn gặp'],optional:[],missing:['thời gian','ngày','giờ'],sourceRequired:false}}));
  assert.equal(a.next,'confirm');
  const b=await intake({context:a.context,message:'Đổi sang 6 giờ chiều thứ bảy.'},
    stub({type:'update',facts:[{key:'time',quote:'6 giờ chiều thứ bảy'}]}));
  assert.equal(b.next,'confirm');
  assert.deepEqual(b.details,{time:'6 giờ chiều',date:'thứ bảy'});
  const d=await intake({prompt:'Nhờ báo thời gian xử lý là hai ngày.'},stub({
    type:'document',title:'Tin nhắn',quotes:[],facts:[{key:'thời gian',quote:'hai ngày'}]}));
  assert.deepEqual(d.details,{'thời gian':'hai ngày'});
});

test('a labelled appointment clock and time refer to one choice, not simultaneous schedules',async()=>{
  const stub=value=>({generate:async()=>JSON.stringify(value)});
  const a=await intake({prompt:'Tập kịch lúc 4 giờ chiều thứ sáu.'},stub({
    type:'document',title:'Thông báo',quotes:[],facts:[{key:'giờ hẹn',quote:'4 giờ chiều'}]}));
  const b=await intake({context:a.context,message:'Đổi sang 6 giờ chiều thứ sáu.'},
    stub({type:'update',facts:[{key:'time',quote:'6 giờ chiều'}]}));
  assert.equal(b.next,'confirm');
  assert.equal(b.request_digest,undefined);
  const unclear=await intake({context:a.context,message:'Hay là 6 giờ chiều?'},
    stub({type:'update',facts:[{key:'time',quote:'6 giờ chiều'}]}));
  assert.deepEqual(unclear.options,['4 giờ chiều','6 giờ chiều']);
  assert.equal((await intake({context:unclear.context,confirm:true})).status,'invalid_input');
});

test('explicit clock edits keep the transcript but only the final clock reaches drafting',async()=>{
  const prompt='Nhắn chị An hẹn ở sân Sen lúc 4 giờ chiều thứ tư. Không đem đồ ăn.';
  const a=await intake({prompt},{generate:async()=>JSON.stringify({type:'document',title:'Tin nhắn',
    quotes:[],facts:[{key:'giờ hẹn',quote:'4 giờ chiều'},{key:'Người nhận',quote:'chị An'}]})});
  const old=await intake({context:a.context,confirm:true});
  assert.equal('messages' in old,false);
  let state=a;
  const turns=[prompt];
  for(const quote of ['5 giờ chiều','6 giờ chiều']){
    const message='Đổi sang '+quote+' thứ tư.';
    turns.push(message);
    state=await intake({context:state.context,message},{generate:async()=>JSON.stringify({
      type:'update',facts:[{key:'time',quote}]})});
    assert.equal(state.next,'confirm');
    assert.deepEqual(state.context.turns,turns);
    assert.equal(state.details.time,quote);
    assert.equal(state.details['Người nhận'],'chị An');
    assert.equal(state.request_digest,undefined);
  }
  const {context}=state;
  assert.equal((await intake({context,pick:'4 giờ chiều'})).status,'invalid_input');
  assert.equal((await flexibleDraft({context,request_digest:old.request_digest})).status,'needs_confirmation');
  const {request_digest}=await intake({context,confirm:true});
  assert.equal((await flexibleDraft({context,request_digest})).draft.blocks[0].text,prompt.replace('4 giờ','6 giờ'));
});

test('no automatic selection for questions, competing values, repeated clocks or extra clauses',async()=>{
  const base='Thông báo họp tại phòng D lúc 4 giờ ngày 12/03/2027.';
  for(const [prompt,message] of [[base,'Đổi sang 6 giờ?'],[base,'Đổi sang 6 giờ hoặc 7 giờ.'],
    [base+' Đón khách lúc 4 giờ.','Đổi sang 6 giờ.'],[base,'Đổi sang 6 giờ, mời thêm An.']]){
    const a=await intake({prompt});
    const b=await intake({context:a.context,message});
    assert.equal(b.next,'choose',message);
    assert.equal((await intake({context:b.context,confirm:true})).status,'invalid_input');
  }
});

test('the time span comes from the utterance even when the quote includes a prefix or omits the daypart',async()=>{
  const prompt='Nhắn cả lớp gặp lúc 3 giờ chiều thứ sáu.';
  const stub=(type,quote)=>({generate:async()=>JSON.stringify({
    type,...(type==='document'?{title:'Tin nhắn',quotes:[]}:{}),facts:[{key:'time',quote}]})});
  for(const quote of ['lúc 3 giờ chiều','3 giờ']){
    const first=await intake({prompt},stub('document',quote));
    assert.equal(first.details.time,'3 giờ chiều');
    const next=await intake({context:first.context,message:'Đổi sang 4 giờ chiều thứ sáu.'},stub('update','4 giờ'));
    assert.equal(next.next,'confirm');
    const {context}=next;
    const {request_digest}=await intake({context,confirm:true});
    assert.equal((await flexibleDraft({context,request_digest})).draft.blocks[0].text,prompt.replace('3 giờ','4 giờ'));
  }
});

test('a clock with a daypart retains its meaning across arbitrary model labels',async()=>{
  const stub=(type,key,quote)=>({generate:async()=>JSON.stringify({
    type,...(type==='document'?{title:'Thông báo',quotes:[]}:{}),facts:[{key,quote}]})});
  const a=await intake({prompt:'Buổi tập lúc 3 giờ chiều thứ bảy.'},
    stub('document','thời gian tập','3 giờ chiều thứ bảy'));
  const b=await intake({context:a.context,message:'Đổi sang 6 giờ chiều thứ bảy.'},
    stub('update','mốc mới','6 giờ chiều'));
  assert.equal(b.next,'confirm');
  assert.deepEqual(b.details,{time:'6 giờ chiều',date:'thứ bảy'});
});

test('an edit cannot remove the daypart by accident or turn a duration into an appointment',async()=>{
  for(const [key,quote] of [['time','4 giờ chiều'],['Thời lượng','4 giờ']]){
    const prompt=key==='time'?'Hẹn lúc 4 giờ chiều.':'Buổi thực hành kéo dài 4 giờ.';
    const a=await intake({prompt},{generate:async()=>JSON.stringify({type:'document',title:'Tin nhắn',
      quotes:[],facts:[{key,quote}]})});
    const b=await intake({context:a.context,message:'Đổi sang 6 giờ.'},{generate:async()=>JSON.stringify({
      type:'update',facts:[{key,quote:'6 giờ'}]})});
    assert.equal(b.next,'choose');
  }
});

test('one clock with a daypart does not conflict with its own annotation',async()=>{
  const prompt='Hẹn ở xưởng lúc 2 giờ chiều thứ ba.';
  for(const key of ['giờ hẹn','time']){
    const view=await intake({prompt},{generate:async()=>JSON.stringify({
      type:'document',title:'Thông báo họp',quotes:[],
      facts:[{key,quote:'2 giờ chiều thứ ba'}],
      plan:{outline:['Hẹn gặp'],optional:[],missing:[],sourceRequired:false}
    })});
    assert.equal(view.next,'confirm');
    assert.deepEqual(view.details,{time:'2 giờ chiều',date:'thứ ba'});
  }
});

test('retain literal durations and prices without converting units or asking twice',async()=>{
  for(const [duration,price,amount] of [['một năm','năm triệu','hai tháng'],['18 tháng','4 triệu','3 tháng']]){
    const prompt='Soạn hợp đồng thuê nhà trong '+duration+', giá là '+price+', đặt cọc bằng '+amount+' tiền nhà.';
    const first=await intake({prompt});
    assert.equal(first.next,'clarify');
    assert.equal(first.details.duration,duration);
    assert.equal(first.details.price,price);
    assert.ok(first.details.deposit.includes(amount));
    const next=await intake({context:first.context,message:'Số tiền trên tính cho từng tháng.'});
    assert.equal(next.next,'confirm');
    assert.equal(next.details.period,'từng tháng');
    assert.equal(next.details.price,price);
  }
});

test('resolve an abbreviated room change without losing the meeting time',async()=>{
  const first=await intake({prompt:'Thông báo họp nhóm lúc 9 giờ ngày 12/01/2027 tại phòng A.'});
  const change=await intake({context:first.context,message:'Chuyển địa điểm sang B nhé, giờ vẫn như cũ.'});
  assert.deepEqual(change.options,['phòng A','phòng B']);
  const picked=await intake({context:change.context,pick:'phòng B'});
  assert.deepEqual(picked.details,{time:'9 giờ',date:'12/01/2027',room:'phòng B'});
  const {request_digest}=await intake({context:picked.context,confirm:true});
  const output=await flexibleDraft({context:picked.context,request_digest});
  assert.match(output.draft.blocks[0].text,/9 giờ.*phòng B/);
  assert.doesNotMatch(JSON.stringify(output.draft),/phòng A|như cũ/);
  const unchanged=await intake({context:first.context,message:'Mời thêm tổ B.'});
  assert.equal(unchanged.details.room,'phòng A');
});
