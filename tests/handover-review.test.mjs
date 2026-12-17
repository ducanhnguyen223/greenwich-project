import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import {createHandoverReviewStore} from '../src/handover-review.ts';
import {buildHandoverDraft} from '../src/handover-draft.ts';
import {createApp} from '../src/app.ts';

const facts=()=>JSON.parse(readFileSync(new URL('../examples/handover.valid.json',import.meta.url)));
const snapshot=(input=facts())=>{
  const d=buildHandoverDraft(input).draft;
  return {facts:input,facts_digest:d.facts_digest,template_version:d.template_version,draft_digest:d.draft_digest};
};
const check=(store,id,s=snapshot())=>store.check({review_id:id,snapshot:s});
function issue(store,s=snapshot()){const r=store.issue(s);assert.equal(r.success,true);return r.review;}

test('server receipt binds canonical content and returns copies without facts or approval claims',()=>{
  const store=createHandoverReviewStore({now:()=>1000});const s=snapshot();const receipt=issue(store,s);
  assert.match(receipt.id,/^[a-f0-9-]{36}$/);assert.equal(receipt.draft_digest,s.draft_digest);
  assert.equal(receipt.state,'self_acknowledged');assert.equal(receipt.expires_at,901000);
  assert.deepEqual(Object.keys(receipt).sort(),['draft_digest','expires_at','id','state']);
  const id=receipt.id;receipt.draft_digest='0'.repeat(64);receipt.expires_at=1;
  const result=check(store,id);assert.equal(result.success,true);assert.equal(result.review.expires_at,901000);
  result.review.draft_digest='0'.repeat(64);assert.equal(check(store,id).review.draft_digest,s.draft_digest);
  const changed=snapshot({...facts(),purpose:'Nội dung mới'});
  const stale=check(store,id,changed);assert.equal(stale.status,409);assert.equal(stale.errors[0].code,'review_mismatch');
  assert.equal(check(store,id).success,true,'old receipt still describes old content until expiry');
});
test('invalid snapshots do not allocate receipts or accept client approval fields',()=>{
  const store=createHandoverReviewStore({maxEntries:1});const s=snapshot();
  for(const [value,status] of [[{},400],[{...s,approved:true},400],[{...s,draft_digest:'0'.repeat(64)},409],[{...s,facts:{}},422]]){
    const result=store.issue(value);assert.equal(result.success,false);assert.equal(result.status,status);
  }
  const receipt=issue(store);assert.equal(check(store,receipt.id).success,true);
  assert.equal(store.check({review_id:'fake',snapshot:s}).status,400);
  assert.equal(store.check({review_id:receipt.id,snapshot:s,approved:true}).status,400);
});
test('store bounds live receipts, expires at the boundary, reclaims capacity and loses records on restart',()=>{
  let time=1000;const store=createHandoverReviewStore({now:()=>time,ttlMs:50,maxEntries:2});
  const first=issue(store),second=issue(store);assert.notEqual(first.id,second.id);
  assert.equal(store.issue(snapshot()).status,503);
  time=1049;assert.equal(check(store,first.id).success,true);
  time=1050;assert.equal(check(store,first.id).status,410);
  const replacement=issue(store);assert.equal(check(store,replacement.id).success,true);
  assert.equal(check(store,second.id).status,410);
  assert.equal(check(createHandoverReviewStore(),replacement.id).status,410);
});
test('invalid capacity or lifetime cannot disable resource bounds',()=>{
  for(const options of [{maxEntries:0},{maxEntries:Infinity},{ttlMs:0},{ttlMs:NaN}])assert.throws(()=>createHandoverReviewStore(options),RangeError);
});

test('both exports require a live review for this content before rendering',async()=>{
  let time=1000, conversions=0;
  const reviewStore=createHandoverReviewStore({now:()=>time});
  const original=snapshot(), changed=snapshot({...facts(),place:'Phòng B'});
  const headers={'X-Review-Id':issue(reviewStore,original).id};
  await serve(async post=>{
    for(const format of ['docx','pdf']){
      assert.equal((await post(format,original)).status,400);
      assert.equal((await post(format,original,{'X-Review-Id':'fake'})).status,400);
      assert.equal((await post(format,changed,headers)).status,409);
    }
    time+=900000;
    for(const format of ['docx','pdf']){
      const res=await post(format,original,headers);
      assert.equal(res.status,410);
      assert.equal(res.headers.has('content-disposition'),false);
    }
    assert.equal(conversions,0);
  },{reviewStore,convertPdf:async()=>{conversions++;return Buffer.from('%PDF');}});
});

async function serve(run,options){
  const server=createApp(options).listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  const post=(route,body,headers={})=>fetch(base+'/api/handovers/'+route,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  try{await run(post,base);}finally{await new Promise(r=>server.close(r));}
}
test('HTTP records and checks only a matching canonical review, not self-declared approval',async()=>{
  await serve(async(post)=>{
    const s=snapshot();const res=await post('reviews',s);assert.equal(res.status,201);
    assert.equal(res.headers.get('cache-control'),'no-store');const {review}=await res.json();
    assert.equal((await post('reviews/check',{review_id:review.id,snapshot:s})).status,200);
    assert.equal((await post('reviews/check',{review_id:review.id,snapshot:snapshot({...facts(),place:'Phòng mới'})})).status,409);
    assert.equal((await post('reviews/check',{review_id:'00000000-0000-4000-8000-000000000000',snapshot:s})).status,410);
    assert.equal((await post('reviews',{...s,approved:true})).status,400);
    assert.equal((await post('reviews',{...s,draft_digest:'0'.repeat(64)})).status,409);
  });
});
test('both review routes retain Origin, JSON media and body-size boundaries',async()=>{
  await serve(async(post,base)=>{
    for(const route of ['reviews','reviews/check']){
      assert.equal((await post(route,{}, {Origin:'https://foreign.invalid'})).status,403);
      assert.equal((await post(route,{}, {'Content-Type':'text/plain'})).status,415);
      assert.equal((await post(route,{big:'x'.repeat(103000)})).status,413);
      assert.equal((await fetch(base+'/api/handovers/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:'{'})).status,400);
    }
  });
});
