import {reviewHeader} from './review-header.mjs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createApp} from '../src/app.ts';
import {buildHandoverDraft} from '../src/handover-draft.ts';
import {PdfConversionError} from '../src/pdf-converter.ts';

const facts=JSON.parse(readFileSync(new URL('../examples/handover.valid.json',import.meta.url)));
const draft=buildHandoverDraft(facts).draft;
const envelope={facts,facts_digest:draft.facts_digest,template_version:draft.template_version,draft_digest:draft.draft_digest};
const fixture=Buffer.from('%PDF-1.7\nTEST ONLY\n%%EOF');
async function serve(convertPdf,run) {
  const server=createApp({convertPdf}).listen(0,'127.0.0.1');
  await once(server,'listening'); const base='http://127.0.0.1:'+server.address().port;
  try {
    const review=await reviewHeader(base,envelope);
    const post=(body,headers={})=>fetch(base+'/api/handovers/pdf',{method:'POST',headers:{'Content-Type':'application/json',...review,...headers},body:JSON.stringify(body)});
    await run(post,base,review);
  } finally {await new Promise(r=>server.close(r));}
}
test('PDF route converts only a server-built matching Word snapshot with safe download headers',async()=>{
  await serve(async docx=>{assert.equal(docx.subarray(0,2).toString(),'PK');return fixture;},async post=>{
    const res=await post(envelope); assert.equal(res.status,200);
    assert.equal(res.headers.get('content-type'),'application/pdf');
    assert.match(res.headers.get('content-disposition'),/attachment; filename="VanBanAI-Handover-Demo.pdf"/);
    assert.equal(res.headers.get('x-facts-digest'),draft.facts_digest);
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),fixture);
  });
});
test('PDF never reaches the converter for mismatched/invalid facts or boundary violations',async()=>{
  let calls=0;
  await serve(async()=>{calls++;return fixture;},async(post,base)=>{
    for(const [body,status,code] of [[{},400,'invalid_export_request'],
      [{...envelope,outputPath:'../other.pdf'},400,'invalid_export_request'],
      [{...envelope,facts:{}},422,'required'],[{...envelope,facts_digest:'0'.repeat(64)},409,'draft_mismatch'],
      [{...envelope,template_version:'old'},409,'draft_mismatch'],[{...envelope,approved:true},400,'invalid_export_request']]) {
      const res=await post(body); assert.equal(res.status,status); assert.equal((await res.json()).errors[0].code,code);
    }
    assert.equal((await post(envelope,{Origin:'https://foreign.invalid'})).status,403);
    assert.equal((await post(envelope,{'Content-Type':'text/plain'})).status,415);
    assert.equal((await post({big:'x'.repeat(103000)})).status,413);
    assert.equal((await fetch(base+'/api/handovers/pdf',{method:'POST',headers:{'Content-Type':'application/json'},body:'{'})).status,400);
    assert.equal(calls,0);
  });
});
test('renderer failures expose stable errors while Word remains available',async()=>{
  for(const [code,status] of [['pdf_unavailable',503],['pdf_busy',503],['pdf_timeout',504],['pdf_failed',500],['pdf_invalid',500]]) {
    await serve(async()=>{throw new PdfConversionError(code);},async(post,base,review)=>{
      const res=await post(envelope); assert.equal(res.status,status);
      assert.equal((await res.json()).errors[0].code,code);
      const word=await fetch(base+'/api/handovers/docx',{method:'POST',headers:{...review,'Content-Type':'application/json'},body:JSON.stringify(envelope)});
      assert.equal(word.status,200); assert.equal(Buffer.from(await word.arrayBuffer()).subarray(0,2).toString(),'PK');
    });
  }
});
test('closing a PDF request cancels its in-flight conversion',async()=>{
  let started; const ready=new Promise(r=>{started=r;});
  let cancelled; const stopped=new Promise(r=>{cancelled=r;});
  await serve(async(_docx,signal)=>{
    started(); await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
    cancelled(); throw new PdfConversionError('pdf_cancelled');
  },async(_post,base,review)=>{
    const controller=new AbortController();
    const response=fetch(base+'/api/handovers/pdf',{method:'POST',headers:{...review,'Content-Type':'application/json'},body:JSON.stringify(envelope),signal:controller.signal});
    const rejected=assert.rejects(response,{name:'AbortError'});
    await ready; controller.abort(); await rejected;
    await Promise.race([stopped,new Promise((_,reject)=>{const t=setTimeout(()=>reject(new Error('converter was not cancelled')),2000);t.unref();})]);
  });
});
