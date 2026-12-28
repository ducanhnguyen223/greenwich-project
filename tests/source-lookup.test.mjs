import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../src/app.ts';

const lease='Hợp đồng thuê nhà một năm, giá bảy triệu mỗi tháng. Bên thuê: Tổ Mẫu.';
const candidate={id:'example:1',revision_id:'rev:1',title:'Synthetic source',locator:'part:1',
  domains:['hop_dong'],jurisdiction:'VN',party_types:[],review_status:'verified',
  valid_from:'2020-01-01',valid_to:null,next_review_at:'2099-01-01T00:00:00Z',
  text_sha256:'a'.repeat(64),text:'private test payload'};
async function client(t,sourceLookup){
  const server=createApp({sourceLookup}).listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  return async body=>(await fetch('http://127.0.0.1:'+server.address().port+'/api/intake',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  })).json();
}

test('only confirmed, scoped plans ask the server for candidates, never for permission',async t=>{
  const calls=[];
  const post=await client(t,async request=>{
    calls.push(request);
    return {release_id:'test:release',chunks:[candidate]};
  });
  const {context}=await post({prompt:lease});
  const notice=await post({prompt:'Thông báo: Ngày hội đã kết thúc.'});
  assert.ok((await post({context:notice.context,confirm:true})).request_digest);
  const incomplete=await post({prompt:'Hợp đồng thuê nhà giá 7 triệu.'});
  assert.equal((await post({context:incomplete.context,confirm:true})).status,'invalid_input');
  assert.equal((await post({context,confirm:true,release_id:'forged'})).status,'invalid_input');
  assert.equal(calls.length,0);
  const result=await post({context,confirm:true});
  assert.equal(calls.length,1);
  assert.equal(calls[0].title,'Hợp đồng thuê nhà');
  assert.doesNotMatch(JSON.stringify(calls),/Tổ Mẫu|triệu/);
  assert.equal(result.plan.retrieval.status,'candidates');
  assert.equal(result.plan.retrieval.citations[0].revision_id,'rev:1');
  assert.doesNotMatch(JSON.stringify(result),/private test payload/);
  assert.equal(result.plan.template.source.kind,'fixture');
  assert.ok(result.plan.draftBlocks.length && result.plan.exportBlocks.length);
  assert.equal(result.request_digest,undefined);
});

test('bad scope, stale reviews, missing releases and lookup failures never become evidence',async t=>{
  let reply;
  const post=await client(t,async({asOf})=>reply(asOf));
  const {context}=await post({prompt:lease});
  async function expect(status){
    const result=await post({context,confirm:true});
    assert.equal(result.plan.retrieval.status,status);
    assert.equal(result.plan.retrieval.citations,undefined);
    assert.equal(result.request_digest,undefined);
    assert.equal(result.next,'confirmed');
  }
  reply=()=>null;
  await expect('no_release');
  for(const change of [{domains:['other']},{valid_from:'2099-01-01'},{jurisdiction:'other'},
    {party_types:['company']},{review_status:'pending'},{next_review_at:'2020-01-01T00:00:00Z'}]){
    reply=()=>({release_id:'test',chunks:[{...candidate,...change}]});
    await expect('no_match');
  }
  reply=asOf=>({release_id:'test',chunks:[{...candidate,valid_to:asOf}]});
  await expect('no_match');
  reply=()=>({release_id:'test',chunks:[candidate,candidate]});
  await expect('unavailable');
  reply=()=>{throw new Error('private error');};
  await expect('unavailable');
});
