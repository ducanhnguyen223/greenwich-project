import assert from 'node:assert/strict';
import {once} from 'node:events';
import test from 'node:test';
import {createApp} from '../src/app.ts';

const context={title:'Thông báo',turns:['Thông báo: Thư viện Mây mở lúc 8 giờ.','Đóng cửa lúc 17 giờ.']};
async function session(t,provider){
  const server=createApp({intakeProvider:provider}).listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  async function post(path,data,key){
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
      method:'POST',headers:{'Content-Type':'application/json',...(key?{'X-Document-Access':key}:{})},
      body:JSON.stringify(data)
    });
    return {code:response.status,...await response.json()};
  }
  async function write(){
    const {request_digest}=await post('intake',{context,confirm:true});
    const first=await post('documents/drafts',{context,request_digest},'start');
    assert.equal(first.code,200);
    assert.ok(first.ref?.caseId && first.access);
    return first;
  }
  const first=await write();
  const act=(base,action,fields={},key=first.access)=>
    post('documents/revisions',{ref:base.ref,action,...fields},key);
  return {first,act,post,write};
}

test('review belongs to one exact version; restore cannot resurrect it, even for identical content',async t=>{
  const {first,act,write,post}=await session(t);
  const other=await write();
  for(const key of [undefined,other.access]){
    const response=await post('documents/revisions',{ref:first.ref,action:'review'},key);
    assert.equal(response.code,403);
    assert.equal(response.draft,undefined);
  }
  const approved=await act(first,'review');
  assert.ok(approved.review_id);
  const check={review_id:approved.review_id};
  assert.equal((await act(approved,'check',check)).code,200);
  const edit={context,index:1,text:'Đóng cửa lúc 17 giờ'};
  assert.equal((await act(approved,'edit',{...edit,text:'Đóng cửa lúc 18 giờ'})).code,422);
  assert.equal((await act(approved,'edit',{...edit,context:{...context,turns:['Khác']}})).code,422);
  const second=await act(approved,'edit',edit);
  assert.equal(second.ref.version,2);
  assert.deepEqual(second.draft.blocks[0],first.draft.blocks[0]);
  assert.equal(second.draft.blocks[1].text,edit.text);
  assert.equal((await act(approved,'check',check)).code,409);
  const restored=await act(second,'restore',{version:1});
  assert.equal(restored.ref.version,3);
  assert.deepEqual(restored.draft,first.draft);
  assert.equal((await act(restored,'check',check)).code,409);
  assert.deepEqual(restored.history.map(r=>r.reviewed),[true,false,false]);
  const reviewed=await act(restored,'review');
  assert.notEqual(reviewed.review_id,approved.review_id);
  assert.equal((await act(reviewed,'check',check)).code,409);
  const changed=await act(reviewed,'change');
  assert.equal(changed.status,'needs_confirmation');
  assert.equal((await act(reviewed,'check',{review_id:reviewed.review_id})).code,409);
  assert.equal((await act(changed,'review')).code,409);
  const next={...context,turns:[...context.turns,'Nghỉ ngày chủ nhật.']};
  const {request_digest}=await post('intake',{context:next,confirm:true});
  const updated=await act(changed,'regenerate',{context:next,request_digest});
  assert.equal(updated.ref.version,4);
  assert.equal((await act(updated,'restore',{version:1})).code,422);
  assert.equal((await act(other,'review',{},other.access)).code,200);
});

test('rewrite a single paragraph, reject semantic drift and discard delayed AI replies',async t=>{
  let accept=true,slow=false;
  const waiting=Promise.withResolvers(),resume=Promise.withResolvers();
  const instruction='Viết trang trọng hơn';
  const provider={generate:async({input})=>{
    const data=JSON.parse(input);
    if(data.paragraphs)return JSON.stringify({equivalent:accept,issues:[],evidence:[[0],[1]]});
    if(!data.instruction)return JSON.stringify({paragraphs:['Thư viện Mây mở lúc 8 giờ.','Đóng cửa lúc 17 giờ.']});
    assert.deepEqual(data,{text:'Đóng cửa lúc 17 giờ.',instruction});
    if(slow){waiting.resolve();await resume.promise;}
    return JSON.stringify({paragraphs:['Giờ đóng cửa là 17 giờ.']});
  }};
  const {first,act}=await session(t,provider);
  const edit={index:1,instruction,context};
  accept=false;
  assert.equal((await act(first,'rewrite',edit)).code,422);
  accept=true;
  slow=true;
  const late=act(first,'rewrite',edit);
  await waiting.promise;
  const reviewed=await act(first,'review');
  resume.resolve();
  assert.equal((await late).code,409);
  slow=false;
  const changed=await act(reviewed,'rewrite',edit);
  assert.equal(changed.code,200);
  assert.equal(changed.review_id,undefined);
  assert.deepEqual(changed.draft.blocks[0],first.draft.blocks[0]);
  assert.equal(changed.draft.blocks[1].text,'Giờ đóng cửa là 17 giờ.');
  assert.equal((await act(changed,'check',{review_id:reviewed.review_id})).code,409);
});
