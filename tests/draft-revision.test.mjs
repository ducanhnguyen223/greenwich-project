import {reviewHeader} from './review-header.mjs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import * as drafts from '../src/handover-draft.ts';
import {createApp} from '../src/app.ts';

const facts=()=>JSON.parse(readFileSync(new URL('../examples/handover.valid.json',import.meta.url)));
test('a style edit and grounded inspection each need their own review and verified content',async t=>{
  let calls=0;
  const intakeProvider={async generate({input}) {
    calls++;
    assert.equal(JSON.parse(input).evidence.id,'inspection:1');
    assert.ok(!input.includes('Laptop mẫu'));
    const text='Tại thời điểm kiểm tra, tình trạng của {device} được ghi nhận là {condition}. Ghi nhận này không phải là cam kết bảo hành.';
    return JSON.stringify({clauses:[{text:calls===1?text:text.replace('không ',''),fact:'handover_intent',evidence:'inspection:1'}],
      questions:[],suggestions:[]});
  }};
  const server=createApp({intakeProvider}).listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  const post=(path,body,headers={})=>fetch(base+'/api/handovers/'+path,{
    method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const snapshot=input=>{
    const {facts_digest,template_version,draft_digest}=drafts.buildHandoverDraft(input,true).draft;
    return {facts:input,facts_digest,template_version,draft_digest};
  };
  const initial=snapshot(facts());
  const old=await reviewHeader(base,initial);
  const edit=(snapshot,message)=>post('revisions',{snapshot,message});
  const style=await edit(initial,'Viết lại cho lịch sự hơn.');
  assert.equal(style.status,200);
  const first=await style.json();
  assert.match(first.draft.blocks[0].text,/lập biên bản/);
  assert.equal(first.draft.facts_digest,initial.facts_digest);
  assert.equal((await post('docx',first.snapshot,old)).status,409);
  const inspect='Bổ sung ghi nhận tình trạng thiết bị.';
  assert.equal((await edit({...initial,facts:{...facts(),place:'Khác'}},inspect)).status,409);
  assert.equal((await edit(snapshot({...facts(),handover_intent:'temporary_loan'}),inspect)).status,422);
  assert.equal((await edit(initial,'Viết lại và thêm nghĩa vụ bồi thường.')).status,422);
  assert.equal(calls,0);
  const ai=await (await edit(first.snapshot,inspect)).json();
  assert.equal(ai.evidence.kind,'fixture');
  assert.equal(ai.draft.blocks[0].text,first.draft.blocks[0].text);
  assert.ok(ai.draft.blocks.some(b=>b.text?.includes('không phải là cam kết bảo hành')));
  assert.notEqual(ai.draft.draft_digest,first.draft.draft_digest);
  const reviewed=await reviewHeader(base,ai.snapshot);
  const tampered={...ai.snapshot,edit:{...ai.snapshot.edit,inspection:ai.snapshot.edit.inspection.replace('không ','')}};
  assert.equal((await post('reviews',tampered)).status,422);
  assert.equal((await post('docx',tampered,reviewed)).status,422);
  const docx=await post('docx',ai.snapshot,reviewed);
  assert.equal(docx.status,200);
  assert.equal(docx.headers.get('x-draft-digest'),ai.draft.draft_digest);
  assert.equal(calls,1);
  assert.equal((await edit(initial,inspect)).status,422);
  const short=await (await edit(ai.snapshot,'Rút gọn phần mở đầu.')).json();
  assert.equal(short.evidence.id,ai.evidence.id);
  assert.equal((await post('docx',short.snapshot,reviewed)).status,409);
  const restored=await (await edit(short.snapshot,'Viết lại cho lịch sự hơn.')).json();
  assert.deepEqual(restored.draft.blocks,ai.draft.blocks);
  assert.equal((await post('docx',restored.snapshot,reviewed)).status,409);
  assert.equal(calls,2);
});
test('draft revision is stable for normalized facts, not a self-declared approval',()=>{
  const first=drafts.buildHandoverDraft(facts()).draft;
  assert.equal(typeof first.draft_digest,'string'); assert.match(first.draft_digest,/^[a-f0-9]{64}$/);
  assert.notEqual(first.draft_digest,first.facts_digest);
  const reordered=Object.fromEntries(Object.entries({...facts(),place:'  Phòng mẫu  '}).reverse());
  assert.equal(drafts.buildHandoverDraft(reordered).draft.draft_digest,first.draft_digest);
  assert.equal(first.status,'review_required');
  for(const changed of [{...facts(),purpose:'Nội dung mới'},
    {...facts(),items:[{...facts().items[0],quantity:2}]}]) {
    assert.notEqual(drafts.buildHandoverDraft(changed).draft.draft_digest,first.draft_digest);
  }
});

test('content changes invalidate revision even when facts and template stay the same',()=>{
  assert.equal(typeof drafts.draftContentDigest,'function');
  const first=drafts.buildHandoverDraft(facts()).draft, before=structuredClone(first);
  for(const change of [
    d=>{d.title+=' mới';},d=>{d.notice+=' giới hạn mới';},d=>{d.document_type='other';},
    d=>{d.mode='fixture';},d=>{d.generation_kind='other';},d=>{d.template_version='v2';},
    d=>{d.facts_digest='0'.repeat(64);},d=>{d.blocks[0].text+=' mới';},
    d=>{d.blocks[3].kind='paragraph';},d=>{d.blocks[7].headers[0]='Cột mới';},
    d=>{d.blocks[7].rows[0][0]='TB-02';},d=>{d.blocks[7].rows[0].reverse();},
    d=>{d.blocks[7].rows.push([...d.blocks[7].rows[0]]);},d=>{d.blocks.reverse();},
  ]) {
    const changed=structuredClone(first);change(changed);
    assert.notEqual(drafts.draftContentDigest(changed),first.draft_digest);
  }
  // Object-key insertion order and review metadata are not document content.
  const reordered=Object.fromEntries(Object.entries(first).reverse());
  reordered.blocks=reordered.blocks.map(b=>Object.fromEntries(Object.entries(b).reverse()));
  assert.equal(drafts.draftContentDigest({...reordered,status:'reviewed',draft_digest:'ignored'}),first.draft_digest);
  assert.deepEqual(first,before);
});

test('both exports require the exact content revision before generating any file',async()=>{
  let converted=0;
  const server=createApp({convertPdf:async()=>{converted++;return Buffer.from('%PDF-1.7\nFIXTURE ONLY\n%%EOF');}}).listen(0,'127.0.0.1');
  await once(server,'listening'); const base='http://127.0.0.1:'+server.address().port;
  const input=facts();const draft=drafts.buildHandoverDraft(input).draft;
  const body={facts:input,facts_digest:draft.facts_digest,template_version:draft.template_version,draft_digest:draft.draft_digest||'f'.repeat(64)};
  try {
    const review=await reviewHeader(base,body);
    for(const format of ['docx','pdf']) {
      const send=data=>fetch(base+'/api/handovers/'+format,{method:'POST',headers:{...review,'Content-Type':'application/json'},body:JSON.stringify(data)});
      const res=await send(body);assert.equal(res.status,200);
      assert.equal(res.headers.get('x-draft-digest'),draft.draft_digest);
      assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0,2).toString(),format==='docx'?'PK':'%P');
      const {draft_digest,...legacy}=body;
      for(const [data,status,code] of [[legacy,400,'invalid_export_request'],
        [{...body,draft_digest:'bad'},400,'invalid_export_request'],
        [{...body,draft_digest:'0'.repeat(64)},409,'draft_mismatch'],
        [{...body,approved:true},400,'invalid_export_request']]) {
        const bad=await send(data);assert.equal(bad.status,status);assert.equal((await bad.json()).errors[0].code,code);
      }
    }
    assert.equal(converted,1,'only matching PDF reaches the native converter boundary');
  } finally {await new Promise(r=>server.close(r));}
});
