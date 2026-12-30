import assert from 'node:assert/strict';
import {once} from 'node:events';
import test from 'node:test';
import {createApp} from '../src/app.ts';
import {documentArchive} from '../src/document-archive.ts';
import {PdfConversionError} from '../src/pdf-converter.ts';

const context={title:'Thông báo',turns:['Thông báo: Thư viện Mây mở lúc 8 giờ.','Đóng cửa lúc 17 giờ.']};
async function session(t,provider,archive,convertPdf){
  const server=createApp({intakeProvider:provider,archive,convertPdf}).listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  function send(path,data,key){
    return fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
      method:'POST',headers:{'Content-Type':'application/json',...(key?{'X-Document-Access':key}:{})},
      body:JSON.stringify(data)
    });
  }
  async function post(path,data,key){
    const response=await send(path,data,key);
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
  const download=(format,{ref,review_id},key=first.access,extra={})=>
    send('documents/'+format,{ref,review_id,...extra},key);
  return {first,act,post,write,download};
}

const simulated={generate:async({input})=>JSON.stringify(JSON.parse(input).sentences?{merge:null}:JSON.parse(input).paragraphs?
  {equivalent:true,issues:[],evidence:[[0],[1]]}:
  {paragraphs:['Thông báo: Thư viện Mây mở lúc 8 giờ.','Đóng cửa lúc 17 giờ.']})};

test('download only a reviewed AI snapshot; a restored copy needs its own review',async t=>{
  const {first,act,download,write}=await session(t,simulated,undefined,async docx=>{
    assert.equal(docx.subarray(0,2).toString(),'PK');
    return Buffer.from('%PDF-test');
  });
  assert.equal((await download('docx',first)).status,400);
  assert.equal(first.draft.blocks[0].text,'Thư viện Mây mở lúc 8 giờ.');
  const approved=await act(first,'review');
  assert.equal(first.canExport,false);
  assert.equal(approved.canExport,true);
  assert.equal((await download('docx',approved,(await write()).access)).status,403);
  assert.equal((await download('pdf',approved,'')).status,403);
  assert.equal((await download('pdf',{...approved,ref:{...approved.ref,digest:'0'.repeat(64)}})).status,409);
  assert.equal((await download('docx',approved,first.access,{blocks:[]})).status,400);
  for(const format of ['docx','pdf']){
    const file=await download(format,approved);
    assert.equal(file.status,200);
    assert.equal(file.headers.get('x-draft-digest'),first.ref.digest);
    assert.equal(file.headers.get('x-document-version'),'1');
    assert.match(file.headers.get('content-disposition'),/attachment/);
    assert.ok(Buffer.from(await file.arrayBuffer()).toString().startsWith(format==='pdf'?'%PDF':'PK'));
  }
  const edit=await act(approved,'edit',{context,index:1,text:'Đóng cửa lúc 17 giờ'});
  const restored=await act(edit,'restore',{version:1});
  assert.equal(restored.canExport,false);
  assert.equal(restored.ref.digest,first.ref.digest);
  for(const format of ['docx','pdf']){
    assert.equal((await download(format,approved)).status,409);
    assert.equal((await download(format,{...restored,review_id:approved.review_id})).status,409);
  }
  const local=await session(t);
  assert.equal((await local.download('docx',await local.act(local.first,'review'))).status,409);
});

test('PDF failure leaves Word available; changing facts cancels a pending export',async t=>{
  const started=Promise.withResolvers(),resume=Promise.withResolvers();
  let calls=0;
  const {first,act,download}=await session(t,simulated,undefined,async()=>{
    if(!calls++)throw new PdfConversionError('pdf_busy');
    started.resolve();
    return resume.promise;
  });
  const approved=await act(first,'review');
  const busy=await download('pdf',approved);
  assert.equal(busy.status,503);
  assert.equal((await busy.json()).errors[0].code,'pdf_busy');
  assert.equal((await download('docx',approved)).status,200);
  const late=download('pdf',approved);
  await started.promise;
  await act(approved,'change');
  resume.resolve(Buffer.from('%PDF-stale'));
  const stale=await late;
  assert.equal(stale.status,409);
  assert.equal(stale.headers.get('content-disposition'),null);
  assert.equal((await download('docx',approved)).status,409);
});

test('only explicit saves persist history, scoped by owner and workspace, never a review credential',async t=>{
  const rows=[];
  const collection={
    async findOne(query){return rows.findLast(row=>Object.entries(query).every(([k,v])=>row[k]===v))??null;},
    async insertOne(row){rows.push(row);return {acknowledged:true};}
  };
  const db={collection:()=>collection};
  const owner={workspaceId:'sample',ownerId:'one'};
  const archive=documentArchive(db,owner);
  const {first,act}=await session(t,undefined,archive);
  const reviewed=await act(first,'review');
  const id=first.ref.caseId;
  assert.equal(rows.length,0);
  assert.equal((await act(reviewed,'save')).saved,true);
  const second=await act(reviewed,'edit',{context,index:1,text:'Đóng cửa lúc 17 giờ'});
  assert.equal((await archive.open(id)).entries.length,1);
  for(const change of [{workspaceId:'other'},{ownerId:'other'}]){
    const other=documentArchive(db,{...owner,...change});
    assert.equal(await other.open(id),null);
    await assert.rejects(other.save(id,1,rows[0].entries),/stale_snapshot/);
  }
  assert.equal((await act(second,'save')).saved,true);
  const opened=await documentArchive(db,owner).open(id);
  assert.equal(opened.status,'confirm_facts');
  assert.equal(opened.entries.length,2);
  assert.ok(opened.entries[0].reviewedAt);
  for(const value of [first.access,reviewed.review_id,'turns','instruction',context.turns[0]])
    assert.ok(!JSON.stringify(rows).includes(value));
  collection.insertOne=async()=>({acknowledged:false});
  const restored=await act(second,'restore',{version:1});
  assert.equal((await act(restored,'save')).status,'save_unconfirmed');
  rows.at(-1).entries[0].draft.title='changed';
  await assert.rejects(archive.open(id),/invalid_snapshot/);
});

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
  const foreign={title:'Thông báo',turns:['Thông báo: Đội Vân nghỉ ngày mai.','Tổ chức họp lại.','Hẹn ở sân.']};
  const otherFacts=await post('intake',{context:foreign,confirm:true});
  assert.ok(otherFacts.request_digest);
  assert.equal((await act(changed,'regenerate',{context:foreign,request_digest:otherFacts.request_digest})).code,422);
  const next={...context,turns:[...context.turns,'Nghỉ ngày chủ nhật.']};
  const {request_digest}=await post('intake',{context:next,confirm:true});
  const updated=await act(changed,'regenerate',{context:next,request_digest});
  assert.equal(updated.ref.version,4);
  assert.equal((await act(updated,'restore',{version:1})).code,422);
  assert.equal((await act(other,'review',{},other.access)).code,200);
});

test('a rejected regeneration preserves the pending correction and returns only a safe hint',async t=>{
  const {first,act,post}=await session(t,{generate:async request=>{
    const data=JSON.parse(request.input);
    if(data.sources?.length===3)return JSON.stringify({equivalent:false,issues:['roles'],evidence:[]});
    return simulated.generate(request);
  }});
  const pending=await act(first,'change');
  const regenerate=async turns=>{
    const next={...context,turns};
    const {request_digest}=await post('intake',{context:next,confirm:true});
    return act(pending,'regenerate',{context:next,request_digest});
  };
  const turns=[...context.turns,'Nhắn bạn đọc.'];
  assert.deepEqual(await regenerate(turns),{code:422,status:'semantic_mismatch',reason:'roles'});
  assert.equal((await act(pending,'review')).code,409);
  const corrected=await regenerate([...turns,'Thông báo dành cho bạn đọc.']);
  assert.equal(corrected.ref.version,2);
  assert.equal(corrected.canExport,false);
});

test('an unsolicited merge cannot rewrite a manual edit or create a version',async t=>{
  let calls=0;
  const {first,act}=await session(t,{generate:async request=>++calls<=3?simulated.generate(request):
    JSON.stringify({equivalent:false,issues:['duplicate'],evidence:[],merge:[0,'Mở từ 8 giờ đến 17 giờ.']})});
  const fields={index:1,text:'Thư viện đóng cửa lúc 17 giờ.',context};
  assert.equal((await act(first,'edit',fields)).code,502);
  assert.equal(calls,4);
  assert.equal((await act(first,'change')).ref.version,1);
});

test('a reviewer cannot cut a sentence from an author edit',async t=>{
  let calls=0;
  const quote='Có quà mang về.';
  const {first,act}=await session(t,{generate:async request=>++calls<=3?simulated.generate(request):
    JSON.stringify({equivalent:false,issues:['unsupported'],evidence:[],quote,cut:true})});
  const result=await act(first,'edit',{index:1,text:'Đóng cửa lúc 17 giờ. '+quote,context});
  assert.equal(result.code,422);
  assert.doesNotMatch(JSON.stringify(result),/quà|quote/);
  assert.equal(calls,4);
  assert.equal((await act(first,'change')).ref.version,1);
});

test('rewrite a single paragraph, reject semantic drift and discard delayed AI replies',async t=>{
  let accept=true,slow=false;
  const waiting=Promise.withResolvers(),resume=Promise.withResolvers();
  const instruction='Viết trang trọng hơn';
  const provider={generate:async({input})=>{
    const data=JSON.parse(input);
    if(data.sentences)return '{"merge":null}';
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
